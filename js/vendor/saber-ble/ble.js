/* ==========================================================================
   ble.js - Web Bluetooth: scelta del device, connessione, notifiche,
   riconnessione.

   PERCHE' NON C'E' UNA LISTA DI DEVICE FATTA DA NOI
   Web Bluetooth non permette di costruire un elenco personalizzato con una
   scansione libera: requestLEScan() e' sperimentale, sta dietro un flag
   (chrome://flags/#enable-experimental-web-platform-features), non e'
   disponibile su tutti i telefoni e tiene la radio in scansione continua,
   che e' il modo piu' rapido di scaldare il telefono e svuotare la batteria.
   L'elenco che si vede e' quindi il SELETTORE NATIVO del browser, aperto da
   navigator.bluetooth.requestDevice(). E' anche l'opzione che impegna meno:
   la scansione la fa il browser, con i suoi tempi e i suoi filtri.

   Di quel selettore non possiamo cambiare niente: ne' l'ordine, ne' il
   testo, ne' aggiungere RSSI o altro. L'unica leva sono i FILTRI, ed e' per
   questo che vanno stretti.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};
var P = NS._protocol;

var stato = {
  device: null,
  server: null,
  chars: { imu: null, cmd: null, resp: null },
  connesso: false,
  sottoscritto: false,
  /* Statistiche dello stream, mostrate nel debug. */
  pkt: 0, persi: 0, scartati: 0, rateHz: 0,
  lastSeq: -1, lastRxMs: 0,
  lunghezzaUltima: 0, lunghezzeStrane: 0, v1Visto: false,
  seqGiri: 0, usGiri: 0,
  clash: 0, ultimoClash: 0,
  mtu: 0, imustat: null,
  righeResp: [],
  errore: ''
};

/* Contatori estesi a 64 bit: t_us si riavvolge ogni 71,6 minuti e seq ogni
   ~11 minuti a 100 Hz. Una sessione di allenamento ci arriva. */
var contUs = new P.Contatore(32);
var contSeq = new P.Contatore(16);

var onPacketCb = null;
var onEventCb = null;      /* (nome, dettaglio) */

function emit(nome, dett) { if (onEventCb) onEventCb(nome, dett); }

/* --- supporto del browser ------------------------------------------------ */
function supportato() {
  return typeof navigator !== 'undefined' && !!navigator.bluetooth;
}

/* Web Bluetooth vuole un contesto sicuro. https e localhost contano,
   http://192.168.x.x no: e' la stessa condizione dei sensori del Trainer. */
function contestoSicuro() {
  return window.isSecureContext === true;
}

function motivoNonSupportato() {
  var ua = navigator.userAgent || '';
  var iOS = /iPad|iPhone|iPod/.test(ua) ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!contestoSicuro()) {
    /* vr3dsaber_web: niente launcher.bat, si indica dove aprirla */
    return 'La pagina non e\' in contesto sicuro. Web Bluetooth funziona solo ' +
           'in <b>https</b> o da <b>localhost</b>: aprila dall\'indirizzo https ' +
           'dove e\' pubblicata, dall\'app installata, oppure servila sul ' +
           'telefono stesso e apri <code>http://localhost</code>.';
  }
  if (iOS) {
    return 'Safari e Chrome su iOS <b>non hanno Web Bluetooth</b> (e su iOS ' +
           'tutti i browser usano il motore di Safari). Serve un browser con ' +
           'uno stack BLE proprio, per esempio <b>Bluefy</b>.';
  }
  if (/Firefox/.test(ua)) {
    return 'Firefox <b>non implementa</b> Web Bluetooth. Usa Chrome, Edge o ' +
           'un browser basato su Chromium.';
  }
  return 'Questo browser non espone <code>navigator.bluetooth</code>. Serve ' +
         'Chrome/Edge su Android, Windows, macOS o Linux.';
}

/* --- scelta del device ---------------------------------------------------
   FILTRO PRIMARIO: IL SERVICE UUID.
   E' l'unico dato che non dipende dalla configurazione della spada. Il nome
   arriva da config.txt (chiave ble=) e nel file di default e' la stringa
   "deviceName", che con namePrefix "Light" non verrebbe mai trovata - vedi
   docs/BLE_API.md sezione 1. Il nome resta come filtro AGGIUNTIVO, in OR, per
   chi ha piu' di una spada e vuole restringere.

   L'UUID sta nella SCAN RESPONSE, non nel pacchetto principale: serve una
   scansione attiva perche' il filtro lo veda. Chrome scandisce in modo
   attivo, quindi funziona; e' il motivo per cui la voce puo' comparire con un
   istante di ritardo rispetto al nome.

   Mai acceptAllDevices: true. Oltre a essere vietato dalla specifica di
   questo progetto, farebbe comparire ogni cuffia e ogni orologio della
   stanza, e l'utente dovrebbe indovinare quale e' la spada. */
function requestDevice(namePrefix) {
  var opts = {
    filters: [{ services: [P.SERVICE_UUID] }],
    /* optionalServices non serve quando il servizio e' gia' nel filtro, ma
       elencarlo non costa e protegge dal caso in cui un domani si aggiunga un
       filtro per solo nome: senza, getPrimaryService() verrebbe rifiutata
       dalla politica di accesso del browser. */
    optionalServices: [P.SERVICE_UUID]
  };
  if (namePrefix && namePrefix.length) opts.filters.push({ namePrefix: namePrefix });
  return navigator.bluetooth.requestDevice(opts);
}

/* Device gia' autorizzati in una sessione precedente: si riconnette con un
   tap, senza nuova scansione e senza selettore. getDevices() non c'e'
   ovunque (e su alcune versioni sta dietro un flag): se manca, la sezione
   semplicemente non compare. */
function devicesNoti() {
  if (!navigator.bluetooth || !navigator.bluetooth.getDevices) return Promise.resolve([]);
  return navigator.bluetooth.getDevices().catch(function () { return []; });
}

/* --- connessione: cinque passi, uno per pallino della checklist ---------- */
var PASSI = ['gatt', 'service', 'chars', 'notify', 'data'];

function connect(device, hooks, opzioni) {
  opzioni = opzioni || {};
  var passo = hooks && hooks.passo ? hooks.passo : function () {};
  var tolG = opzioni.tolG !== undefined ? opzioni.tolG : 0.15;

  stato.device = device;
  stato.errore = '';

  /* Gli orologi estesi vanno azzerati ad ogni connessione: se nel frattempo
     la spada si e' riavviata, t_us e seq ripartono da zero e un contatore che
     ricorda il vecchio "alto" vedrebbe un riavvolgimento inesistente. */
  contUs.reset();
  contSeq.reset();
  stato.lastSeq = -1;
  stato.lastRxMs = 0;

  /* Un solo listener per device, anche fra una riconnessione e l'altra:
     addEventListener con lo STESSO riferimento non registra due volte. */
  device.removeEventListener('gattserverdisconnected', onDisconnesso);
  device.addEventListener('gattserverdisconnected', onDisconnesso);

  passo('gatt', 'corso');
  return device.gatt.connect()
    .then(function (server) {
      stato.server = server;
      stato.connesso = true;
      passo('gatt', 'ok');
      passo('service', 'corso');
      return server.getPrimaryService(P.SERVICE_UUID);
    })
    .then(function (service) {
      passo('service', 'ok');
      passo('chars', 'corso', '0/3');
      /* Le tre caratteristiche in parallelo: sono richieste indipendenti sul
         GATT gia' scoperto, e in serie su Android costano ~100 ms l'una. */
      var n = 0;
      function conta(c) { n++; passo('chars', 'corso', n + '/3'); return c; }
      return Promise.all([
        service.getCharacteristic(P.IMU_CHAR_UUID).then(conta),
        service.getCharacteristic(P.CMD_CHAR_UUID).then(conta),
        service.getCharacteristic(P.RESP_CHAR_UUID).then(conta)
      ]);
    })
    .then(function (cs) {
      stato.chars.imu = cs[0];
      stato.chars.cmd = cs[1];
      stato.chars.resp = cs[2];
      passo('chars', 'ok', '3/3');
      passo('notify', 'corso');

      cs[0].addEventListener('characteristicvaluechanged', onIMU);
      cs[2].addEventListener('characteristicvaluechanged', onResp);

      /* L'ordine conta poco, ma la IMU va sottoscritta per ultima: e' quella
         che fa partire i 100 pacchetti/s, e farlo prima di avere il
         gestore della RESP pronto vuol dire solo mangiarsi banda. */
      return cs[2].startNotifications().then(function () { return cs[0].startNotifications(); });
    })
    .then(function () {
      stato.sottoscritto = true;
      passo('notify', 'ok');
      passo('data', 'corso');
      return attendiPrimoPacchetto(tolG, opzioni.streamTimeoutMs);
    })
    .then(function (info) {
      passo('data', 'ok', '|a| = ' + info.mag.toFixed(3) + ' g');
      emit('connected', { name: device.name || '(senza nome)', id: device.id });
      return info;
    });
}

/* Il primo pacchetto valido serve a due cose: dimostrare che lo stream esiste
   davvero (la sottoscrizione puo' riuscire e non arrivare niente, per esempio
   con ble_enabled=0 lato spada), e verificare che i numeri abbiano senso. Il
   controllo e' |a| ~ 1 g: la gravita' c'e' sempre, anche a spada ferma, e un
   parser con l'endianness sbagliata darebbe numeri assurdi.

   IL SILENZIO HA TRE CAUSE DISTINTE, e una schermata ferma non ne distingue
   nessuna:
     1. notifiche non abilitate -> il firmware non trasmette a chi non ha
        scritto il CCCD (StreamCallbacks / isIMUSubscribed);
     2. MTU troppo piccolo -> con MTU-3 < 52 la spada DISABILITA lo stream a
        bordo e lo logga una volta sola: dal lato client si vede solo silenzio;
     3. BLE spento o non abilitato -> ble_enabled=0 nel config della spada.
   Allo scadere del timeout si chiede `imustat`, che risponde con l'MTU
   negoziato e i contatori: e' la spada stessa a dire quale dei tre casi e'. */
function attendiPrimoPacchetto(tolG, timeoutMs) {
  return new Promise(function (risolvi, rifiuta) {
    var fatto = false;
    var scaduto = setTimeout(function () {
      if (fatto) return;
      diagnosiSilenzio().then(function (motivo) {
        if (fatto) return;
        fatto = true;
        primoPacchetto = null;
        rifiuta(new Error(motivo));
      });
    }, timeoutMs || 3000);

    primoPacchetto = function (p) {
      var mag = P.accMag(p);
      if (Math.abs(mag - 1) > tolG) {
        /* Non e' un errore fatale: la spada puo' essere in mano e in
           movimento proprio adesso. Si aspetta il prossimo campione fermo,
           fino allo scadere del timeout. */
        return;
      }
      if (fatto) return;
      fatto = true;
      clearTimeout(scaduto);
      primoPacchetto = null;
      risolvi({ mag: mag, v2: p.v2 });
    };
  });
}

var primoPacchetto = null;

/* Chiede alla spada perche' non trasmette. `imustat` e' di sola lettura e
   risponde con MTU negoziato, rate, pacchetti inviati e falliti. Se non
   risponde nemmeno quello, il problema e' a monte dello stream. */
function diagnosiSilenzio() {
  var base = 'nessun pacchetto IMU. ';
  return sendCommand(P.CMD.imustat())
    .then(function () { return attendiRiga(1500); })
    .then(function (ok) {
      if (!ok) {
        return base + 'La spada non risponde nemmeno al comando imustat: ' +
               'controlla che nella sua configurazione ci sia ble_enabled=1.';
      }
      var mtu = stato.mtu || 0;
      if (mtu && (mtu - 3) < P.PKT_LEN_V2) {
        return base + 'MTU negoziato ' + mtu + ', ne servono almeno ' +
               P.MTU_MIN_FOR_IMU + ': la spada DISABILITA lo stream a bordo ' +
               'invece di mandare pacchetti troncati. Prova un altro browser ' +
               'o un altro telefono - l\'MTU lo sceglie il central.';
      }
      var s = stato.imustat || {};
      if (s.sent === 0) {
        return base + 'La spada dice di non averne inviato nessuno: le ' +
               'notifiche non risultano abilitate, oppure lo stream e\' fermo. ' +
               'MTU ' + (mtu || '?') + '.';
      }
      return base + 'La spada dice di averne inviati ' + s.sent +
             ' (falliti ' + (s.failed !== undefined ? s.failed : '?') +
             ', MTU ' + (mtu || '?') + '): partono ma non arrivano qui.';
    })
    .catch(function () {
      return base + 'Non sono riuscito nemmeno a scrivere un comando: ' +
             'la connessione e\' caduta.';
    });
}

/* Aspetta che arrivi ALMENO una riga nuova sulla RESP. Non si aspetta una
   riga precisa: quel canale porta anche i log del firmware, e restare in
   attesa di un testo esatto e' il modo di bloccarsi per sempre. */
function attendiRiga(msMax) {
  var partenza = stato.righeResp.length;
  var t0 = performance.now();
  return new Promise(function (risolvi) {
    (function guarda() {
      if (stato.righeResp.length > partenza) return risolvi(true);
      if (performance.now() - t0 > msMax) return risolvi(false);
      setTimeout(guarda, 60);
    })();
  });
}

/* --- ricezione ----------------------------------------------------------- */
/* Osservatori dei dati GREZZI, per la registrazione di sessione: ricevono la
   notifica cosi' com'e' arrivata, prima di qualunque decodifica. Senza i byte
   originali un errore di decodifica e uno nei calcoli a valle si
   confonderebbero. Stessa cosa per le righe della RESP. */
var onRawCb = null;
/* Le righe della RESP le ascoltano in piu' d'uno (registrazione di sessione,
   lettura della temperatura): una lista, non un callback solo. */
var onRigaCbs = [];

function onIMU(ev) {
  if (onRawCb) { try { onRawCb(ev.target.value); } catch (e) { console.warn('[sb-ble] onRaw: ' + e); } }
  var lotto = P.parseIMUBatch(ev.target.value);
  stato.lunghezzaUltima = lotto.len;

  if (lotto.scarto) {
    stato.scartati++;
    stato.lunghezzeStrane++;
    if (stato.lunghezzeStrane === 1) {
      /* Una volta sola: se il formato e' sbagliato lo e' per tutti i
         pacchetti, e 100 avvisi al secondo non aggiungono niente. */
      emit('formato', { motivo: lotto.scarto, len: lotto.len });
    }
    if (!lotto.pacchetti.length) return;
  }

  if (lotto.v1 && !stato.v1Visto) {
    stato.v1Visto = true;
    emit('firmware-vecchio', { len: lotto.len });
  }

  var nowMs = performance.now();
  if (stato.lastRxMs) {
    var dtMs = nowMs - stato.lastRxMs;
    if (dtMs > 0) stato.rateHz = stato.rateHz ? stato.rateHz * 0.92 + (1000 / dtMs) * 0.08 : 1000 / dtMs;
  }
  stato.lastRxMs = nowMs;

  for (var i = 0; i < lotto.pacchetti.length; i++) {
    var p = lotto.pacchetti[i];

    if (p.v2) {
      if (stato.lastSeq >= 0) {
        var gap = P.seqGap(stato.lastSeq, p.seq);
        /* gap 1 = nessuna perdita. Sopra 1 mancano gap-1 campioni; un gap 0
           sarebbe un duplicato e non dovrebbe accadere. */
        if (gap > 1) stato.persi += (gap - 1);
      }
      stato.lastSeq = p.seq;
      /* Valori estesi a 64 bit, per chi deve fare differenze su tempi lunghi
         senza inciampare nel riavvolgimento. */
      p.seq64 = contSeq.push(p.seq);
      p.us64 = contUs.push(p.tUs);
      stato.seqGiri = contSeq.giri;
      stato.usGiri = contUs.giri;
    }
    if (p.clash) { stato.clash++; stato.ultimoClash = nowMs; }
    stato.pkt++;

    if (primoPacchetto) primoPacchetto(p);
    if (onPacketCb) onPacketCb(p);
  }
}

/* Percentuale di perdita sul totale EMESSO dalla spada, non su quello
   ricevuto: e' seq a dire quanti ne sono partiti. */
function perditaPct() {
  var emessi = stato.pkt + stato.persi;
  return emessi > 0 ? (100 * stato.persi / emessi) : 0;
}

/* Lo stream e' vivo se un pacchetto e' arrivato di recente. Serve a
   distinguere "spada ferma" da "dati che non arrivano piu'": senza questa
   verifica una connessione che si interrompe durante una posa verrebbe
   convalidata come immobilita' perfetta, perche' l'ultimo campione resta
   nella finestra e la deviazione standard di un solo valore e' zero. */
function streamVivo(entroMs) {
  if (!stato.lastRxMs) return false;
  return (performance.now() - stato.lastRxMs) < (entroMs || 500);
}

var assembla = null;
function onResp(ev) {
  if (!assembla) {
    assembla = P.makeLineAssembler(function (line) {
      /* La RESP characteristic e' ANCHE il canale di log del firmware: con
         serial_output fra 4 e 7 (OUTPUT_BLE, SERIAL_BLE, USB_BLE, ALL)
         arrivano righe che nessuno ha chiesto. Si accumulano e si guardano
         solo quelle che interessano, senza mai restare bloccati ad aspettare
         una riga che non arrivera'. */
      stato.righeResp.push(line);
      if (stato.righeResp.length > 40) stato.righeResp.shift();
      for (var k = 0; k < onRigaCbs.length; k++) {
        try { onRigaCbs[k](line); } catch (e) { console.warn('[sb-ble] onRiga: ' + e); }
      }
      var info = P.parseImustatLine(line);
      if (info) {
        stato.imustat = Object.assign(stato.imustat || {}, info);
        if (info.mtu !== undefined) stato.mtu = info.mtu;
        emit('imustat', stato.imustat);
      }
    });
  }
  assembla(ev.target.value);
}

/* --- comandi ------------------------------------------------------------- */
/* Una coda serializzata con un ritardo minimo fra un comando e il successivo:
   la spada ne esegue uno per giro di loop e ci mette dentro un vTaskDelay di
   50 ms, e la sua coda e' profonda 5. Mandarne a raffica significa vederseli
   scartare in silenzio. */
var codaCmd = [];
var invioInCorso = false;
var CMD_GAP_MS = 120;

function sendCommand(text) {
  return new Promise(function (risolvi, rifiuta) {
    codaCmd.push({ text: text, ok: risolvi, ko: rifiuta });
    pompaCmd();
  });
}

function pompaCmd() {
  if (invioInCorso || !codaCmd.length) return;
  if (!stato.chars.cmd || !stato.connesso) {
    var tutti = codaCmd.splice(0);
    tutti.forEach(function (c) { c.ko(new Error('spada non connessa')); });
    return;
  }
  invioInCorso = true;
  var c = codaCmd.shift();
  var buf = P.encodeCommand(c.text);
  /* writeValueWithoutResponse quando c'e': la characteristic ha WRITE_NR e
     senza risposta si evita un round trip per ogni comando. Sui browser piu'
     vecchi esiste solo writeValue. */
  var w = stato.chars.cmd.writeValueWithoutResponse
        ? stato.chars.cmd.writeValueWithoutResponse(buf)
        : stato.chars.cmd.writeValue(buf);
  w.then(function () { c.ok(); }, function (e) { c.ko(e); })
   .then(function () {
     setTimeout(function () { invioInCorso = false; pompaCmd(); }, CMD_GAP_MS);
   });
}

/* --- disconnessione e riconnessione -------------------------------------- */
var riconn = { tentativi: 0, max: 3, delay: 1000, timer: null, attiva: false };

function configuraRiconnessione(max, delayMs) {
  riconn.max = max;
  riconn.delay = delayMs;
}

function onDisconnesso() {
  stato.connesso = false;
  stato.sottoscritto = false;
  stato.server = null;
  emit('disconnected', { tentativo: riconn.tentativi });

  if (!riconn.attiva || riconn.max <= 0) return;
  if (riconn.tentativi >= riconn.max) {
    stato.errore = 'riconnessione fallita dopo ' + riconn.max + ' tentativi';
    emit('reconnect-failed', { tentativi: riconn.tentativi });
    return;
  }
  riconn.tentativi++;
  emit('reconnecting', { tentativo: riconn.tentativi, su: riconn.max });
  riconn.timer = setTimeout(riprova, riconn.delay);
}

function riprova() {
  if (!stato.device) return;
  /* ATTENZIONE: la sottoscrizione e' PER CONNESSIONE. onConnect lato spada
     azzera imuSubscribed, quindi dopo una riconnessione bisogna rifare
     startNotifications(), non basta che il GATT torni su. connect() rifa'
     tutta la sequenza, quindi va bene cosi'. */
  connect(stato.device, { passo: function () {} }, { tolG: 0.5 })
    .then(function () {
      riconn.tentativi = 0;
      emit('reconnected', {});
    })
    .catch(function () {
      onDisconnesso();
    });
}

function abilitaRiconnessione(on) { riconn.attiva = !!on; if (on) riconn.tentativi = 0; }

function disconnect() {
  riconn.attiva = false;
  if (riconn.timer) { clearTimeout(riconn.timer); riconn.timer = null; }
  codaCmd.splice(0).forEach(function (c) { c.ko(new Error('disconnessione')); });
  try {
    if (stato.chars.imu) stato.chars.imu.removeEventListener('characteristicvaluechanged', onIMU);
    if (stato.chars.resp) stato.chars.resp.removeEventListener('characteristicvaluechanged', onResp);
  } catch (e) {}
  try {
    if (stato.device && stato.device.gatt && stato.device.gatt.connected) stato.device.gatt.disconnect();
  } catch (e) {}
  stato.connesso = false;
  stato.sottoscritto = false;
  stato.chars = { imu: null, cmd: null, resp: null };
}

NS._ble = {
  PASSI: PASSI,
  supportato: supportato,
  contestoSicuro: contestoSicuro,
  motivoNonSupportato: motivoNonSupportato,
  requestDevice: requestDevice,
  devicesNoti: devicesNoti,
  connect: connect,
  disconnect: disconnect,
  sendCommand: sendCommand,
  configuraRiconnessione: configuraRiconnessione,
  abilitaRiconnessione: abilitaRiconnessione,
  onPacket: function (fn) { onPacketCb = fn; },
  onEvent: function (fn) { onEventCb = fn; },
  onRaw: function (fn) { onRawCb = fn; },
  onRiga: function (fn) { onRigaCbs.push(fn); },
  /* Replay di una sessione registrata: la notifica rientra dallo STESSO
     ingresso di quelle vere, quindi decodifica, conteggio dei persi e
     sequenze passano per il codice reale. */
  iniettaIMU: function (dataView) { onIMU({ target: { value: dataView } }); },
  /* Idem per le righe della RESP (replay e firmware simulato dei test). */
  iniettaResp: function (dataView) { onResp({ target: { value: dataView } }); },
  perditaPct: perditaPct,
  streamVivo: streamVivo,
  diagnosiSilenzio: diagnosiSilenzio,
  stato: stato
};

})();
