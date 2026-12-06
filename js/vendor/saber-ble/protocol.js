/* ==========================================================================
   protocol.js - il protocollo BLE della spada, e nient'altro.

   Ogni costante qui dentro viene da docs/BLE_API.md, cioe' dalla lettura del
   firmware: ble.h (UUID e layout del pacchetto), ble.cpp (serializzazione),
   statemachine.cpp (chi trasmette e quando). Niente e' inventato.

   Questo modulo non parla con il browser: non conosce Web Bluetooth, non
   tiene stato, non fa I/O. Prende ArrayBuffer e restituisce oggetti, prende
   oggetti e restituisce stringhe. Cosi' si puo' provare da console senza
   avere una spada accesa.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};

/* --- UUID (ble.h:36-39) ---------------------------------------------------
   Web Bluetooth vuole gli UUID in minuscolo: con le maiuscole
   getPrimaryService() lancia un TypeError invece di non trovare il servizio,
   ed e' un errore che sembra un bug del browser. */
var SERVICE_UUID   = '12345678-1234-5678-1234-56789abcdef0';
var IMU_CHAR_UUID  = '12345678-1234-1234-1234-1234567890ac';  /* READ + NOTIFY  */
var CMD_CHAR_UUID  = '12345678-1234-1234-1234-1234567890ad';  /* WRITE + WRITE_NR */
var RESP_CHAR_UUID = '12345678-1234-1234-1234-1234567890ae';  /* READ + NOTIFY  */

/* --- pacchetto IMU (ble.h:52-70) ----------------------------------------- */
var PKT_LEN_V1 = 28;
var PKT_LEN_V2 = 52;
var FLAG_CLASH = 0x0001;

/* Stato della modalita' battaglia (ble.h, 2026-09). Viaggia nel pacchetto IMU
   perche' le righe di log della spada arrivano sulla RESP solo mentre esegue
   un NOSTRO comando: un roll rilevato dal loop non lo stamperebbe a nessuno.
   Il roll e' un contatore modulo 16, non un bit d'impulso: perdere il singolo
   pacchetto non fa perdere l'evento. */
var FLAG_BATTLE         = 0x0002;
var FLAG_BATTLE_ARMED   = 0x0004;
var FLAG_BATTLE_IGNITED = 0x0008;
var ROLL_COUNT_SHIFT    = 8;
var ROLL_COUNT_MASK     = 0x0F00;

/* Rate nominale dello stream: e' una #define nel firmware (BLE_IMU_STREAM_HZ),
   non un parametro. Serve solo per dire all'utente quanto e' lontano il rate
   reale da quello atteso. */
var STREAM_HZ_NOM = 100;

/* Una notify piu' lunga di (ATT MTU - 3) viene troncata in silenzio dallo
   stack: il firmware preferisce non trasmettere affatto e lo dice nel log.
   Se il pacchetto non arriva mai, e' la prima cosa da sospettare. */
var MTU_MIN_FOR_IMU = PKT_LEN_V2 + 3;

/* --- convenzione degli assi (confermata dall'utente 2026-09-22) -----------
   L'asse LUNGO della lama e' Y, non Z: e' il default EVA01 nel firmware
   (clashsensor.h, _bladeAxisIndex = 1) ed e' la stessa convenzione gia' usata
   da trainer.html e saber3d.html. Il segno e' +1, cioe' +Y va dall'elsa verso
   la punta (clash_blade_axis_sign=1).

   Il frame logico del firmware e' destrorso: il rimappaggio assi del
   config.txt reale (X<-raw1 segno -1, Y<-raw0, Z<-raw2) e' una permutazione
   dispari moltiplicata per un segno negativo, quindi il determinante resta
   +1. Le formule di fusione possono assumere la regola della mano destra. */
var BLADE_AXIS_NOMINAL = { x: 0, y: 1, z: 0 };

/* ==========================================================================
   PARSER DEL PACCHETTO IMU
   ========================================================================== */

/* Legge UN record da `off`. Non controlla la lunghezza: lo fa il chiamante. */
function leggiRecord(dv, off, completo) {
  var p = {
    gx: dv.getFloat32(off + 0, true),
    gy: dv.getFloat32(off + 4, true),
    gz: dv.getFloat32(off + 8, true),
    ax: dv.getFloat32(off + 12, true),
    ay: dv.getFloat32(off + 16, true),
    az: dv.getFloat32(off + 20, true),
    intensity: dv.getFloat32(off + 24, true),
    /* v1: la coda non c'e'. Si segnala invece di inventare valori. */
    v2: false, tUs: 0, seq: 0, flags: 0, clash: false, quat: null
  };

  if (completo) {
    p.v2   = true;
    p.tUs  = dv.getUint32(off + 28, true);
    p.seq  = dv.getUint16(off + 32, true);
    p.flags = dv.getUint16(off + 34, true);
    p.clash = (p.flags & FLAG_CLASH) !== 0;
    p.bt = {
      on:      (p.flags & FLAG_BATTLE) !== 0,
      armata:  (p.flags & FLAG_BATTLE_ARMED) !== 0,
      accesa:  (p.flags & FLAG_BATTLE_IGNITED) !== 0,
      roll:    (p.flags & ROLL_COUNT_MASK) >> ROLL_COUNT_SHIFT
    };
    /* Ordine nel pacchetto: w, x, y, z (ble.h offset 36..48). */
    p.quat = {
      w: dv.getFloat32(off + 36, true),
      x: dv.getFloat32(off + 40, true),
      y: dv.getFloat32(off + 44, true),
      z: dv.getFloat32(off + 48, true)
    };
  }

  /* intensity vale SOLO nel campione del clash. Negli altri il firmware la
     manda a zero, e uno zero letto come "colpo debole" sarebbe un errore
     silenzioso: qui si azzera in modo esplicito quando il bit non c'e', cosi'
     nessun consumatore puo' confondere le due cose. Non va mediata, filtrata
     ne' interpolata: sono impulsi discreti, non un livello. */
  if (!p.clash) p.intensity = 0;

  /* Un NaN qui dentro avvelena la fusione per sempre: il quaternione diventa
     NaN e non torna piu' indietro nemmeno normalizzando. Meglio scartare. */
  if (!isFinite(p.gx) || !isFinite(p.gy) || !isFinite(p.gz) ||
      !isFinite(p.ax) || !isFinite(p.ay) || !isFinite(p.az)) return null;

  return p;
}

/* Il firmware manda UN pacchetto per notifica, sempre 52 byte
   (ble::sendIMUData scrive pkt[IMU_PACKET_LEN_V2] e chiama notify con quella
   lunghezza esatta). Questa funzione e' comunque scritta per riconoscere tre
   casi, perche' distinguerli e' l'unico modo di dire all'utente COSA non va
   invece di mostrargli una schermata ferma:

     52 byte          -> il caso normale;
     multiplo di 52   -> raggruppamento, oggi non esiste ma non costa niente
                         tollerarlo e un giorno potrebbe comparire;
     28 byte          -> firmware VECCHIO, formato v1: niente timestamp,
                         niente seq, niente quaternione. Va detto, non
                         aggirato in silenzio;
     altro            -> si scarta e si conta. Leggere oltre il buffer
                         lancerebbe RangeError ad ogni notifica.

   Ritorna sempre un oggetto: { pacchetti: [...], scarto: null|motivo, len }. */
function parseIMUBatch(dataView) {
  var n = dataView.byteLength;
  var out = { pacchetti: [], scarto: null, len: n, v1: false };

  if (n === PKT_LEN_V1) {
    out.v1 = true;
    var v1 = leggiRecord(dataView, 0, false);
    if (v1) out.pacchetti.push(v1); else out.scarto = 'valori non finiti';
    return out;
  }

  if (n < PKT_LEN_V2 || (n % PKT_LEN_V2) !== 0) {
    out.scarto = 'lunghezza ' + n + ' B (attesi ' + PKT_LEN_V2 + ')';
    return out;
  }

  for (var off = 0; off + PKT_LEN_V2 <= n; off += PKT_LEN_V2) {
    var p = leggiRecord(dataView, off, true);
    if (p) out.pacchetti.push(p);
    else out.scarto = 'valori non finiti';
  }
  return out;
}

/* Il quaternione di bordo e' utilizzabile solo se e' davvero un quaternione:
   a fusione non ancora partita il firmware salta il pacchetto, ma una
   sessione che riparte o un firmware v1 possono lasciare quattro zeri. */
function quatValido(q) {
  if (!q) return false;
  var n = q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z;
  return isFinite(n) && Math.abs(n - 1) < 0.02;
}

/* Contatore a 64 bit ricostruito da un campo che si riavvolge. `bit` e' la
   larghezza del campo: 32 per t_us (si azzera ogni 71,6 minuti), 16 per seq
   (ogni 65536 pacchetti, cioe' ~11 minuti a 100 Hz). Una sessione lunga ci
   arriva davvero, e un dt negativo fa schizzare la spada. */
function Contatore(bit) {
  this.mod = Math.pow(2, bit);
  this.alto = 0;
  this.prec = null;
  this.giri = 0;
}
Contatore.prototype.push = function (grezzo) {
  if (this.prec !== null && grezzo < this.prec) { this.alto += this.mod; this.giri++; }
  this.prec = grezzo;
  return this.alto + grezzo;
};
Contatore.prototype.reset = function () { this.alto = 0; this.prec = null; this.giri = 0; };

/* Modulo dell'accelerazione in g. A riposo deve valere ~1: gli offset che il
   firmware sottrae sono quelli di calibrazione, la gravita' NON viene tolta
   (vedi docs/BLE_API.md, sezione 3 - il commento contrario in clashsensor.h
   e' obsoleto). */
function accMag(p) { return Math.sqrt(p.ax * p.ax + p.ay * p.ay + p.az * p.az); }
function gyroMag(p) { return Math.sqrt(p.gx * p.gx + p.gy * p.gy + p.gz * p.gz); }

/* Distanza fra due seq a 16 bit. seq avanza anche quando la notify fallisce:
   e' proprio il buco nella numerazione a dire quanti campioni sono andati
   persi, perche' il rate di arrivo non lo dice (le notify si accodano e poi
   arrivano a raffica). L'aritmetica va fatta modulo 65536. */
function seqGap(prev, cur) { return ((cur - prev) & 0xFFFF); }

/* Delta di t_us a 32 bit. micros() va in overflow ogni ~71 minuti: la
   sottrazione mascherata resta corretta a cavallo dell'overflow, come nel
   firmware. */
function usGap(prev, cur) { return ((cur - prev) >>> 0); }

/* ==========================================================================
   COMANDI (characteristic CMD, testo ASCII)

   Un comando per giro di loop della spada, con un vTaskDelay(50 ms) dentro
   handleBLECommand(): la coda e' profonda 5 e chi la satura si vede i comandi
   scartati in silenzio. Da qui si mandano SOLO comandi di sola lettura o
   comunque innocui - niente che scriva su SD, niente che entri in STATE_DEBUG.
   ========================================================================== */

/* Elenco dei comandi che questa app puo' mandare. Sta qui e non sparso nei
   moduli cosi' si vede a colpo d'occhio cosa la app fa alla spada. */
var CMD = {
  /* Diagnostica: stato dello stream, MTU negoziato, rate reale, quaternione. */
  imustat:      function () { return 'imustat'; },
  imustatReset: function () { return 'imustat reset'; },
  /* Re-zero dell'assetto DI BORDO: riparte dall'accelerometro e azzera lo
     yaw DI BORDO. L'app non lo usa: il suo re-zero e il ricentraggio agiscono
     SOPRA il quaternione, dentro fusion.js, senza toccare lo stato della
     spada - cosi' funzionano identici con tutte e tre le sorgenti di
     lightsaber_orientation_source. Resta qui perche' e' l'unico modo di
     rimettere a posto l'assetto di bordo se dovesse impazzire. */
  rezero:       function () { return 'imustat rezero'; },
  /* Stampa gli offset di calibrazione correnti (sola lettura). */
  calibPrint:   function () { return 'calib print'; },
  /* Temperatura del die dell'LSM6DS3 (sola lettura): il task IMU la campiona
     ogni 5 s, il comando stampa "[TEMP] IMU die: 31.2 C". */
  temp:         function () { return 'temp'; },

  /* Modalita' battaglia (statemachine.cpp). La spada ci entra solo da WAIT,
     con la lama spenta, e da li' i gesti non fanno piu' niente: e' l'unico
     modo di fare le pose di calibrazione senza che la punta in alto apra il
     carosello colori o un roll accenda la lama. Nessuno di questi comandi
     scrive su SD. Le durezze moltiplicano la soglia del roll e valgono solo
     in battaglia. */
  battleOn:     function (hs, hb) { return 'battle on ' + num(hs) + ' ' + num(hb); },
  battleOff:    function () { return 'battle off'; },
  battleArm:    function () { return 'battle arm'; },
  /* modo: off | solid | blink | pulse. hex RRGGBBWW, colore della palette. */
  battleLed:    function (modo, hex, ms) {
    if (modo === 'off') return 'battle led off';
    if (modo === 'pulse') return 'battle led pulse ' + Math.round(ms || 2000);
    return 'battle led ' + modo + ' ' + hex + (ms ? ' ' + Math.round(ms) : '');
  },
  battleClash:  function (n) { return 'battle clash ' + Math.max(1, Math.min(100, Math.round(n))); },
  battleGraze:  function () { return 'battle graze'; },
  battleBlast:  function () { return 'battle blast'; },
  battleStatus: function () { return 'battle status'; },

  /* Firmware 1.0.6: volume master del profilo attivo (0..100) e permesso
     del mute col gesto orizzontale. Senza 'save' cambiano solo la RAM della
     spada: niente scrittura su SD, il valore salvato torna al riavvio. Un
     firmware piu' vecchio risponde 'Unknown command' e non succede niente. */
  masterVolume: function (pct) { return 'master_volume ' + Math.max(0, Math.min(100, Math.round(pct))); },
  muteEnable:   function (on) { return 'mute_enable ' + (on ? 1 : 0); }
};

function num(x) { return (+x).toFixed(2); }

/* Comandi ESPRESSAMENTE non usati, elencati per non doverlo riscoprire:
     imu_stream <hz> / calib scan / debug  -> entrano in STATE_DEBUG, da cui
                                              si esce solo con reboot;
     calib calibrate                       -> blocca il loop per ~30 s;
     calib save / offset ...               -> scrivono lo stato del sensore;
     color / colorw / ledon / ledoff       -> la luce della lama in calibrazione
                                              passa da 'battle led', che vale
                                              solo in battaglia a lama spenta. */

function encodeCommand(text) {
  /* Il firmware fa cmd.trim() e accetta fino a 512 byte. Il newline non
     serve, ma non da' fastidio: lo si omette per non sprecare un byte. */
  return new TextEncoder().encode(String(text));
}

/* Le risposte arrivano sulla RESP characteristic gia' spezzate per riga (il
   task TX della spada accumula fino al \n e manda la riga intera), ma "una
   notify = una riga" e' un dettaglio implementativo del firmware, non una
   garanzia del trasporto. Quindi si bufferizza e si taglia sui \n lo stesso. */
function makeLineAssembler(onLine) {
  var buf = '';
  var dec = new TextDecoder();
  return function (dataView) {
    buf += dec.decode(dataView);
    var i;
    while ((i = buf.indexOf('\n')) >= 0) {
      var line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line.length) onLine(line);
    }
    /* Paracadute: se per qualche motivo non arriva mai un \n, il buffer non
       deve crescere all'infinito. */
    if (buf.length > 4096) buf = '';
  };
}

/* Estrae il rate reale dalla risposta di 'imustat' ("Rate measured : 98.4 Hz").
   Torna null se la riga non e' quella: chi chiama passa tutte le righe. */
function parseImustatLine(line) {
  var m;
  if ((m = /^Rate measured\s*:\s*([\d.]+)/.exec(line)))  return { rateHz: parseFloat(m[1]) };
  if ((m = /^ATT MTU\s*:\s*(\d+)/.exec(line)))           return { mtu: parseInt(m[1], 10) };
  if ((m = /^Notify failed\s*:\s*(\d+)/.exec(line)))     return { failed: parseInt(m[1], 10) };
  if ((m = /^Packets sent\s*:\s*(\d+)/.exec(line)))      return { sent: parseInt(m[1], 10) };
  return null;
}

NS._protocol = {
  SERVICE_UUID: SERVICE_UUID,
  IMU_CHAR_UUID: IMU_CHAR_UUID,
  CMD_CHAR_UUID: CMD_CHAR_UUID,
  RESP_CHAR_UUID: RESP_CHAR_UUID,
  PKT_LEN_V1: PKT_LEN_V1,
  PKT_LEN_V2: PKT_LEN_V2,
  FLAG_CLASH: FLAG_CLASH,
  FLAG_BATTLE: FLAG_BATTLE,
  FLAG_BATTLE_ARMED: FLAG_BATTLE_ARMED,
  FLAG_BATTLE_IGNITED: FLAG_BATTLE_IGNITED,
  ROLL_COUNT_SHIFT: ROLL_COUNT_SHIFT,
  STREAM_HZ_NOM: STREAM_HZ_NOM,
  MTU_MIN_FOR_IMU: MTU_MIN_FOR_IMU,
  BLADE_AXIS_NOMINAL: BLADE_AXIS_NOMINAL,
  CMD: CMD,
  parseIMUBatch: parseIMUBatch,
  quatValido: quatValido,
  Contatore: Contatore,
  accMag: accMag,
  gyroMag: gyroMag,
  seqGap: seqGap,
  usGap: usGap,
  encodeCommand: encodeCommand,
  makeLineAssembler: makeLineAssembler,
  parseImustatLine: parseImustatLine
};

})();
