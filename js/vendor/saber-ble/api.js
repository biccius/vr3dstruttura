/* ==========================================================================
   api.js - window.SaberBLE e la macchina a stati.

   E' l'unico file che conosce tutti gli altri, e l'unico che tocca il DOM
   fuori da ui.js. Gli altri moduli non si chiamano mai fra loro all'indietro:
   ble -> (pacchetti) -> qui -> fusion/calibration -> ui.

   STATI
     idle -> scanning -> connecting -> calib_choice
          -> calib_ground -> calib_front -> calib_right -> calib_up
          -> rotate_phone -> enter_vr -> countdown -> live
     piu' error e disconnected, che si possono raggiungere da ovunque.

   Da calib_choice: con una calibrazione salvata, AVANTI porta a rotate_phone
   e RICALIBRA a calib_ground. SENZA calibrazione salvata la scelta non viene
   mostrata affatto - un popup con un solo pulsante e' un clic che non decide
   niente - e si va dritti a calib_ground.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};
var P_ = NS._protocol, B = NS._ble, F = NS._fusion, Cal = NS._calib,
    UI = NS._ui, Cfg = NS._config, Term = NS._termica, Sca = NS._scala;

var bus = new EventTarget();

var st = {
  stato: 'idle',
  device: null,
  calib: null,
  live: false,
  tapCb: null,
  countdown: null,
  /* statistiche per debugLines() */
  ultimoPkt: null,
  pktTot: 0,
  /* gesto di re-centering */
  recenterDa: 0, recenterProg: 0,
  ultimoTap: 0
};

function P(k, def) { var c = Cfg.cfg(); return (c && c[k] !== undefined) ? c[k] : def; }

function vai(nuovo) {
  st.stato = nuovo;
  emit('state', { stato: nuovo });
}

function emit(nome, dett) {
  bus.dispatchEvent(new CustomEvent(nome, { detail: dett || {} }));
}

/* ==========================================================================
   FASE 1 - SCELTA DEL DEVICE
   ========================================================================== */
function mountStart(contenitore) {
  return UI.mountStart(contenitore || document.body, {
    scegli: scegliDevice,
    riusa: function (d) { connetti(d); }
  });
}

function scegliDevice() {
  if (!B.supportato() || !B.contestoSicuro()) {
    UI.showError('BLUETOOTH NON DISPONIBILE', B.motivoNonSupportato(), null, null);
    return;
  }
  vai('scanning');
  UI.notaStart('scansione in corso, scegli la spada dall\'elenco del browser...');

  B.requestDevice(P('lightsaber_ble_name_prefix', ''))
    .then(function (d) { connetti(d); })
    .catch(function (e) {
      vai('idle');
      /* NotFoundError arriva anche quando l'utente chiude il selettore senza
         scegliere: non e' un errore, e trattarlo come tale farebbe comparire
         un popup rosso ogni volta che si cambia idea. */
      if (e && e.name === 'NotFoundError') {
        UI.notaStart('nessuna spada scelta. La spada deve essere accesa e con ' +
                     '<code>ble_enabled=1</code> nella sua configurazione.');
      } else {
        UI.notaStart('scansione fallita: ' + ((e && e.message) || e));
      }
    });
}

/* ==========================================================================
   FASE 2 - CONNESSIONE
   ========================================================================== */
function connetti(device) {
  st.device = device;
  vai('connecting');

  B.configuraRiconnessione(P('lightsaber_ble_reconnect_attempts', 3),
                           P('lightsaber_ble_reconnect_delay_ms', 1000));

  var pannello = UI.showConnect(device.name || '(senza nome)', function () { connetti(device); });

  B.onPacket(onPacket);
  B.onEvent(onBleEvent);

  B.connect(device, { passo: pannello.passo },
            { tolG: P('lightsaber_data_check_tol_g', 0.15),
              streamTimeoutMs: P('lightsaber_stream_timeout_ms', 3000) })
    .then(function () {
      B.abilitaRiconnessione(true);
      F.reset();
      /* In battaglia SUBITO, prima della calibrazione: in WAIT le pose stesse
         farebbero scattare i gesti della spada (punta in alto = carosello
         colori, punta in basso = cambio profilo, un roll la accende). */
      battaglia.vuoi = true;
      setTimeout(dopoConnessione, P('lightsaber_connect_ok_delay_ms', 600));
    })
    .catch(function (e) {
      var msg = (e && e.message) || String(e);
      /* Si segna in rosso il passo che stava girando: e' l'informazione che
         distingue "la spada non c'e'" da "la spada c'e' ma non trasmette". */
      var id = msg.indexOf('pacchetto IMU') >= 0 ? 'data' : 'gatt';
      pannello.fallito(id, msg);
    });
}

/* ==========================================================================
   FASE 2b - CALIBRAZIONE SALVATA O NUOVA
   ========================================================================== */
function dopoConnessione() {
  var salvata = Cal.carica(st.device);
  if (salvata) {
    st.calib = salvata;
    F.applicaCalibrazione(salvata);
    caricaModelli();
    vai('calib_choice');
    UI.showCalibChoice(salvata,
      function () { emit('calibrated', { fonte: 'salvata', cal: salvata }); vaiARuota(); },
      function () { avviaCalibrazione(); });
  } else {
    caricaModelli();
    avviaCalibrazione();
  }
}

/* ==========================================================================
   FASE 3 - CALIBRAZIONE GUIDATA
   ========================================================================== */
function avviaCalibrazione() {
  /* Ordine: test scala giroscopio (lightsaber_gyro_scale_test), prova termica
     (lightsaber_thermal_test), poi la calibrazione vera. Ognuno si salta se
     il suo parametro e' a 0. */
  function dopoScala() {
    if (P('lightsaber_thermal_test', 0) === 1) avviaProvaTermica(avviaCalibrazioneVera);
    else avviaCalibrazioneVera();
  }
  if (P('lightsaber_gyro_scale_test', 0) === 1) avviaTestScala(dopoScala);
  else dopoScala();
}

/* ==========================================================================
   FASE 3s - TEST SCALA GIROSCOPIO
   ========================================================================== */
var SCALA_RIEPILOGO_S = 8;
var SCALA_STORAGE = 'saberble.scala:';

/* Chiavi di localStorage per questa spada: per id E per nome, come la
   calibrazione (calibration.js, chiaviDevice). L'id di Web Bluetooth cambia
   fra una sessione e l'altra (visto 2026-09-26: tre id diversi in quattro
   sessioni per la stessa spada): con il solo id prova termica e test scala
   non si ritrovavano piu'. Si salva sotto tutte e due, si cerca nell'ordine. */
function chiaviSpada(prefisso) {
  var k = [];
  if (st.device && st.device.id) k.push(prefisso + st.device.id);
  if (st.device && st.device.name) k.push(prefisso + 'name:' + st.device.name);
  if (!k.length) k.push(prefisso + 'nessuna');
  return k;
}
function leggiSpada(prefisso, def) {
  var k = chiaviSpada(prefisso);
  for (var i = 0; i < k.length; i++) {
    try { var v = localStorage.getItem(k[i]); if (v) return JSON.parse(v); } catch (e) {}
  }
  return def;
}
function scriviSpada(prefisso, valore) {
  chiaviSpada(prefisso).forEach(function (k) {
    try { localStorage.setItem(k, JSON.stringify(valore)); } catch (e) {}
  });
}

function avviaTestScala(poi) {
  vai('calib_scala');
  richiediWakeLock();
  luceLama('off');
  var proseguito = false;
  function prosegui() { if (proseguito) return; proseguito = true; poi(); }
  UI.showScala(P('lightsaber_gyro_scale_turns', 5), function () { Sca.termina(); });
  Sca.start({
    update: UI.updateScala,
    fine: function (ris) {
      if (ris.orario || ris.antiorario) {
        scriviSpada(SCALA_STORAGE, ris);
        F.impostaScala(ris.scala);
      }
      emit('test_scala', ris);
      UI.showScalaFine(ris, prosegui, SCALA_RIEPILOGO_S);
      setTimeout(prosegui, SCALA_RIEPILOGO_S * 1000);
    }
  });
}

/* --- modelli salvati per questa spada: scala e pendenze termiche --------- */
var modelloTermico = null;     /* { gx, gy, gz } in dps/grado, o null */

/* Dalla prova termica piu' recente credibile: escursione di almeno 3 gradi,
   e per ogni asse solo una pendenza con R2 >= 0.7 (le altre a zero). */
function modelloDaProva(ris) {
  var a = ris && ris.analisi;
  if (!a || !a.n || a.Tmax - a.Tmin < 3) return null;
  var k = {};
  ['gx', 'gy', 'gz'].forEach(function (x) {
    var ax = a.assi[x];
    k[x] = (ax && ax.k !== null && ax.r2 >= 0.7) ? ax.k : 0;
  });
  return k;
}

var modelloFonte = '';         /* da dove viene il modello termico, per il debug */

function caricaModelli() {
  var sc = leggiSpada(SCALA_STORAGE, null);
  F.impostaScala(sc ? sc.scala : null);
  modelloTermico = null;
  modelloFonte = '';
  var lista = leggiSpada(TERM_STORAGE, []);
  for (var i = lista.length - 1; i >= 0 && !modelloTermico; i--) modelloTermico = modelloDaProva(lista[i]);
  if (modelloTermico) modelloFonte = 'telefono';
  applicaTermico();
  /* Nessuna prova termica valida su questo telefono: si usa quella di
     riferimento salvata accanto alla pagina (lightsaber_thermal_reference). */
  var rif = P('lightsaber_thermal_reference', '');
  if (!modelloTermico && rif) {
    /* vr3dsaber_web: WebStore.leggiFile funziona anche da file:// */
    WebStore.leggiFile(rif).then(function (t) { return JSON.parse(t); })
      .then(function (ris) {
        if (modelloTermico) return;            /* nel frattempo ne e' arrivata una vera */
        modelloTermico = modelloDaProva(ris);
        if (modelloTermico) { modelloFonte = 'riferimento ' + rif; applicaTermico(); }
      })
      .catch(function (e) { console.warn('[sb] prova termica di riferimento non letta: ' + e); });
  }
}

/* COMPENSAZIONE TERMICA: il bias misurato alla calibrazione vale alla sua
   temperatura; a un'altra temperatura lo si sposta lungo la retta della
   prova termica. Sulla spada vera: circa 0.3 dps di differenza fra fredda
   (28 C) e calda (42 C), cioe' fino a ~18 gradi/minuto di deriva. */
function applicaTermico() {
  var Tcal = st.calib && st.calib.temperatura;
  if (P('lightsaber_thermal_comp', 1) !== 1 || !modelloTermico ||
      Tcal === undefined || Tcal === null || temperatura.c === null) {
    F.impostaTermico(null, 0);
    return;
  }
  F.impostaTermico(modelloTermico, temperatura.c - Tcal);
}

/* ==========================================================================
   FASE 3a - PROVA TERMICA
   Bias del giroscopio contro temperatura del chip, a spada ferma. Il
   risultato va nella registrazione di sessione (evento prova_termica), in
   localStorage (ultime 10 prove per spada) e si puo' scaricare come CSV.
   ========================================================================== */
var TERM_RIEPILOGO_S = 10;
var TERM_STORAGE = 'saberble.termica:';

function avviaProvaTermica(poi) {
  vai('calib_termica');
  /* Resta ferma sul tavolo per minuti: senza wake lock il telefono va in
     standby, la pagina si ferma e con lei la misura. */
  richiediWakeLock();
  luceLama('off');
  var minuti = P('lightsaber_thermal_test_min', 12);
  var proseguito = false;
  function prosegui() {
    if (proseguito) return;
    proseguito = true;
    poi();
  }
  UI.showTermica(minuti, function () { Term.termina(); });
  Term.start({
    update: UI.updateTermica,
    /* La temperatura la aggiorna il firmware ogni 5 s: la si chiede a ogni
       finestra, cosi' ogni campione ha la sua. */
    finestra: function () { comando(P_.CMD.temp()); },
    fine: function (ris) {
      salvaProvaTermica(ris);
      /* la prova appena fatta, se credibile, diventa il modello in uso */
      modelloTermico = modelloDaProva(ris) || modelloTermico;
      emit('prova_termica', ris);
      UI.showTermicaFine(ris, function () { scaricaCsv(ris); }, prosegui, TERM_RIEPILOGO_S);
      setTimeout(prosegui, TERM_RIEPILOGO_S * 1000);
    }
  });
  comando(P_.CMD.temp());
}

function salvaProvaTermica(ris) {
  var lista = leggiSpada(TERM_STORAGE, []);
  if (!Array.isArray(lista)) lista = [];
  lista.push(ris);
  while (lista.length > 10) lista.shift();
  scriviSpada(TERM_STORAGE, lista);
}

function scaricaCsv(ris) {
  try {
    var blob = new Blob([Term.csv(ris)], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'prova_termica_' + ris.data.slice(0, 19).replace(/[:T]/g, '-') + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } catch (e) { console.warn('[sb] CSV non creato: ' + e); }
}

function avviaCalibrazioneVera() {
  var passi = Cal.passiAttivi();
  Cal.start({
    step: function (def) {
      vai('calib_' + def.id);
      var i = passi.map(function (s) { return s.id; }).indexOf(def.id);
      UI.showCalibStep(def, i < 0 ? 0 : i, passi.length);
    },
    update: function (S) { UI.updateCalibStep(S); },
    /* per le voci della partita (js/game/audio.js) */
    evento: function (nome, def) { emit('calib_' + nome, { step: def && def.id }); },
    stepOk: function (def) { emit('calib_ok', { step: def && def.id }); },
    luce: function (modo, colore, periodo) { luceLama(modo, colore ? colore.hex : '', periodo); },
    fine: function (cal) {
      luceLama('off');
      /* Il bias misurato a terra vale alla temperatura di QUEL momento: la
         si salva con lui, cosi' calibrazione dopo calibrazione si accumulano
         coppie (temperatura, bias) da cui ricavare la dipendenza. */
      if (temperatura.c !== null) cal.temperatura = temperatura.c;
      /* I valori salvati si sovrascrivono SOLO a calibrazione completata: se
         l'utente la interrompe a meta', quelli vecchi restano buoni. */
      Cal.salva(st.device, cal);
      st.calib = cal;
      applicaTermico();          /* da qui la temperatura di riferimento e' questa */
      emit('calibrated', { fonte: 'nuova', cal: cal });
      vaiARuota();
    }
  });
}

/* ==========================================================================
   FASE 4 - LANDSCAPE, GESTO UTENTE, COUNTDOWN
   ========================================================================== */
var enterVRCb = null;
function onEnterVR(cb) { enterVRCb = cb; }

function landscape() {
  if (window.screen && screen.orientation && typeof screen.orientation.angle === 'number') {
    var t = screen.orientation.type || '';
    if (t) return t.indexOf('landscape') === 0;
  }
  return window.matchMedia('(orientation: landscape)').matches;
}

function vaiARuota() {
  vai('rotate_phone');
  if (landscape()) { chiediGesto(); return; }

  UI.showRotate();

  /* Tre sorgenti per lo stesso evento, perche' nessuna e' disponibile
     ovunque: screen.orientation manca su Safari, orientationchange e'
     deprecato ma e' l'unico su qualche browser vecchio, e matchMedia e'
     quello che funziona anche a finestra ridimensionata sul PC. Si ascoltano
     tutte e tre e ci si toglie tutti e tre al primo che scatta, se no la
     seconda volta si entrerebbe due volte. */
  var mq = window.matchMedia('(orientation: landscape)');
  var fatto = false;

  function smetti() {
    if (window.screen && screen.orientation) screen.orientation.removeEventListener('change', controlla);
    window.removeEventListener('orientationchange', controlla);
    if (mq.removeEventListener) mq.removeEventListener('change', controlla);
    else if (mq.removeListener) mq.removeListener(controlla);
  }

  function controlla() {
    if (fatto || !landscape()) return;
    fatto = true;
    smetti();
    setTimeout(chiediGesto, 150);
  }

  if (window.screen && screen.orientation) screen.orientation.addEventListener('change', controlla);
  window.addEventListener('orientationchange', controlla);
  if (mq.addEventListener) mq.addEventListener('change', controlla);
  else if (mq.addListener) mq.addListener(controlla);
}

/* Schermo intero, blocco dell'orientamento, permesso sensori su iOS e wake
   lock vogliono tutti un GESTO UTENTE recente, e la calibrazione automatica
   non ne produce nessuno: e' arrivata fin qui senza che nessuno toccasse lo
   schermo. Quindi si chiede un tocco, una volta sola, e li' dentro si fa
   tutto - nello stesso ordine di entraVR() del Trainer. */
function chiediGesto() {
  vai('enter_vr');
  UI.showTap(function () {
    UI.nascondi();
    entra();
  });
}

function entra() {
  /* Nella fusione questo callback e' entraVR() del Trainer: fullscreen,
     lock, permesso sensori, wake lock, cambio schermata. Qui il default fa
     solo il minimo indispensabile per provare la pagina da sola. */
  if (enterVRCb) { try { enterVRCb(); } catch (e) { console.warn('[sb] onEnterVR: ' + e); } }
  else entraVRDefault();

  avviaCountdown();
}

function entraVRDefault() {
  var el = document.documentElement;
  var fs = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen;
  if (fs) {
    try {
      var pf = fs.call(el);
      if (pf && pf.catch) pf.catch(function () {});
    } catch (e) {}
  }
  /* Il lock DOPO il fullscreen, e non prima: Android lo concede solo a
     schermo intero gia' attivo. Il ritardo e' lo stesso del Trainer. */
  setTimeout(function () {
    if (window.screen && screen.orientation && screen.orientation.lock) {
      screen.orientation.lock('landscape').catch(function () {});
    }
    if (NS._preview) NS._preview.resize();
  }, 120);
  richiediWakeLock();
}

/* --- wake lock: stessa gestione del Trainer ------------------------------
   Il sistema lo RILASCIA da solo quando la pagina passa in secondo piano e
   non lo riattiva al ritorno: va ripreso su visibilitychange, se no si perde
   alla prima notifica e non si capisce perche'. */
var wakeLock = null, wakeMsg = 'non richiesto';
function richiediWakeLock() {
  if (!('wakeLock' in navigator)) { wakeMsg = 'non supportato dal browser'; return; }
  if (wakeLock) return;
  navigator.wakeLock.request('screen').then(function (w) {
    wakeLock = w; wakeMsg = 'attivo';
    w.addEventListener('release', function () {
      wakeLock = null;
      if (st.live) wakeMsg = 'rilasciato dal sistema, in attesa di rientro';
    });
  }).catch(function (e) {
    wakeMsg = 'negato (' + ((e && e.name) || e) + ')';
  });
}
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible' && st.live) richiediWakeLock();
});

function avviaCountdown() {
  vai('countdown');
  var sec = P('lightsaber_visor_countdown_sec', 12);
  /* Mentre il giocatore infila il visore la lama pulsa di bianco: e' l'unico
     momento in cui compare il bianco, per questo le pose non lo usano. */
  luceLama('pulse', '', 2000);
  st.countdown = UI.showCountdown(sec, function () {
    st.countdown = null;
    luceLama('off');
    /* Re-zero: pitch e roll vengono dalla gravita' e sono gia' giusti, qui si
       riallinea solo lo yaw.
       Di preferenza sulla DIREZIONE DELLA LAMA tenuta davanti, orizzontale:
       il vecchio re-zero sulla lama verticale ricava l'avanti dalla rotazione
       dell'IMPUGNATURA, e basta girare il polso per sbagliarlo di un angolo
       qualunque (misurato sulla spada vera 2026-09-26: -135, +165, -166
       gradi). Quello verticale resta come ripiego, ma non e' affidabile. */
    var elev = F.elevazioneLamaGradi();
    var metodo = null;
    /* SPADA APPOGGIATA (2026-09-27): in tutte le partite allo zero la spada
       era posata (per infilare il telefono nel visore) e il re-zero prendeva
       per "davanti" la direzione in cui era appoggiata - il primo rito poi
       correggeva sempre ~150 gradi. Si riconosce dal giroscopio: posata
       oscilla di 0.1-0.2 dps, tenuta ferma in mano mai sotto ~1.5 (tremore).
       Appoggiata non si fa nessun re-zero: lo fara' il primo rito. */
    var q = F.quiete();
    var appoggiata = !!q && q.gyroStd < P('lightsaber_rezero_min_tremor_dps', 0.6);
    if (appoggiata) metodo = null;
    else if (elev !== null && Math.abs(elev) <= P('lightsaber_calib_tol_horizontal_deg', 15) * 2 &&
             F.recenterLamaAvanti()) metodo = 'lama';
    else if (F.rezeroVerticale()) metodo = 'presa';
    st.riferimento = metodo;
    if (appoggiata) {
      UI.avviso('<b>SPADA APPOGGIATA</b>Prendila in mano: al primo "PUNTA LA ' +
                'SPADA DAVANTI A TE" tienila orizzontale e ferma davanti a te.');
      setTimeout(function () { UI.avviso(''); }, 5000);
    } else if (!metodo) {
      /* Ne' orizzontale ne' verticale: si va avanti con l'avanti provvisorio
         della calibrazione. Lo sistemano il rito del gioco o il gesto. */
      UI.avviso('<b>RE-ZERO NON RIUSCITO</b>Allo scadere del countdown la ' +
                'spada non era puntata davanti. Punta la lama in avanti, ' +
                'orizzontale, e tienila ferma per ricentrare.');
      setTimeout(function () { UI.avviso(''); }, 6000);
    } else {
      emit('recentered', { fonte: 'rezero', metodo: metodo });
    }
    UI.nascondi();
    st.live = true;
    vai('live');
  });
}

/* ==========================================================================
   MODALITA' BATTAGLIA DELLA SPADA
   La pagina dichiara cosa VUOLE (spada in battaglia, armata, luce X) e un
   riconciliatore confronta con quello che la spada DICE nei flag di ogni
   pacchetto, rimandando i comandi che servono. Non si fida dell'esito di un
   comando: la spada esegue un comando per giro di loop, rifiuta 'battle on'
   finche' non e' in WAIT (dopo una partita passa per lo spegnimento e INIT),
   e una riconnessione la fa uscire dalla battaglia. Guardare i flag copre
   tutti questi casi con un meccanismo solo.
   ========================================================================== */
var RIPROVA_MS = 1500;
var battaglia = {
  vuoi: false,           /* la pagina vuole la spada in battaglia */
  vuoiArmata: false,     /* ...e armata: il prossimo roll la accende */
  bt: null,              /* ultimo stato dai flag: {on, armata, accesa, roll} */
  ultimoOnMs: 0, ultimoArmMs: 0, tentativi: 0, avvisato: false,
  rollVisto: null,
  luce: { voluta: null, inviata: null, inVolo: false }
};

function comando(txt) {
  return B.sendCommand(txt).catch(function (e) {
    console.warn('[sb] comando "' + txt + '" non inviato: ' + ((e && e.message) || e));
  });
}

function aggiornaBattaglia(p) {
  if (!p.v2 || !p.bt) return;
  var b = p.bt, prec = battaglia.bt;
  battaglia.bt = b;
  if (!prec || prec.on !== b.on || prec.armata !== b.armata || prec.accesa !== b.accesa) {
    emit('battle', { on: b.on, armata: b.armata, accesa: b.accesa });
    if (b.on && (!prec || !prec.on)) {
      /* Appena entrata: la luce voluta non e' mai arrivata, o si e' persa
         uscendo dalla battaglia. Si rimanda. */
      battaglia.luce.inviata = null;
      battaglia.tentativi = 0;
      if (battaglia.avvisato) { battaglia.avvisato = false; UI.avviso(''); }
    }
    if (b.accesa && (!prec || !prec.accesa)) {
      battaglia.vuoiArmata = false;
      emit('battle-ignited', {});
    }
  }
  /* Roll a lama accesa: il contatore modulo 16 cambia. La differenza dice
     anche quanti ne sono passati se si e' perso qualche pacchetto. */
  if (b.accesa) {
    if (battaglia.rollVisto !== null && b.roll !== battaglia.rollVisto) {
      emit('battle-roll', { n: (b.roll - battaglia.rollVisto) & 15 });
    }
    battaglia.rollVisto = b.roll;
  } else {
    battaglia.rollVisto = null;
  }
  riconcilia(performance.now());
  pompaLuce();
  leggiTemperatura(performance.now());
}

function riconcilia(t) {
  var b = battaglia.bt;
  if (battaglia.vuoi && (!b || !b.on)) {
    /* Dopo una decina di tentativi si rallenta: se il firmware non conosce
       'battle', ripeterlo ogni secondo e mezzo intaserebbe solo la coda. */
    var passo = battaglia.tentativi < 10 ? RIPROVA_MS : 5000;
    if (t - battaglia.ultimoOnMs < passo) return;
    battaglia.ultimoOnMs = t;
    battaglia.tentativi++;
    comando(P_.CMD.battleOn(P('lightsaber_battle_roll_start_hardness', 1.0),
                            P('lightsaber_battle_roll_blast_hardness', 1.5)));
    if (battaglia.tentativi === 6 && !battaglia.avvisato) {
      battaglia.avvisato = true;
      UI.avviso('<b>SPADA NON IN MODALITA\' BATTAGLIA</b>La spada non risponde a ' +
                '<code>battle on</code>: o ha un firmware senza la modalita\' ' +
                'battaglia, o non e\' a riposo (lama accesa, cambio colore o ' +
                'profilo in corso). Spegni la lama e aspetta.');
    }
    return;
  }
  if (battaglia.vuoiArmata && b && b.on && !b.armata && !b.accesa &&
      t - battaglia.ultimoArmMs > RIPROVA_MS) {
    battaglia.ultimoArmMs = t;
    comando(P_.CMD.battleArm());
  }
}

/* --- luce della lama a lama spenta: calibrazione e countdown --------------
   Si tiene solo l'ULTIMA luce voluta e se ne manda una alla volta: se la
   posa cambia tre volte mentre un comando e' in volo, parte solo l'ultima.
   L'istante in cui la scrittura e' andata a buon fine diventa l'inizio del
   lampeggio anche sulla pagina (NS._luceReale): e' da li' che la spada parte
   accesa, quindi e' li' che le due animazioni si allineano. */
function luceLama(modo, hex, periodo) {
  battaglia.luce.voluta = { modo: modo, hex: hex || '', periodo: periodo || 0 };
  pompaLuce();
}

function chiaveLuce(l) { return l ? l.modo + '|' + l.hex + '|' + l.periodo : ''; }

function pompaLuce() {
  var L = battaglia.luce, b = battaglia.bt;
  if (L.inVolo || !L.voluta) return;
  if (!b || !b.on || b.accesa) return;             /* solo in battaglia a lama spenta */
  if (chiaveLuce(L.voluta) === chiaveLuce(L.inviata)) return;
  var v = L.voluta;
  if (P('lightsaber_calib_real_blade_blink', 1) !== 1 && v.modo !== 'off') {
    L.inviata = v;                                 /* luce della spada disattivata */
    return;
  }
  L.inVolo = true;
  var cmd = P_.CMD.battleLed(v.modo === 'flash' ? 'blink' : v.modo, v.hex, v.periodo);
  B.sendCommand(cmd).then(function () {
    L.inviata = v;
    NS._luceReale = { modo: v.modo, hex: v.hex, t0: performance.now() };
    /* I lampi di conferma sono due: poi la lama si spegne, a meno che nel
       frattempo non sia gia' stata chiesta un'altra luce. */
    if (v.modo === 'flash') {
      setTimeout(function () { if (L.voluta === v) luceLama('off'); }, 2 * v.periodo);
    }
  }, function (e) {
    console.warn('[sb] luce non inviata: ' + ((e && e.message) || e));
  }).then(function () {
    L.inVolo = false;
    pompaLuce();
  });
}

/* --- temperatura del giroscopio -------------------------------------------
   Il bias del giroscopio cambia con la temperatura del chip, e il bias
   residuo e' quello che fa derivare lo yaw. Per poterli correlare (e un
   domani compensare) si legge la temperatura ogni lightsaber_temp_poll_sec
   secondi con il comando 'temp' e la si registra insieme al bias stimato in
   quel momento. Non serve firmware nuovo: il task IMU la campiona gia'. */
var temperatura = { c: null, t: 0, ultimaRichiesta: 0 };
var RE_TEMP = /^\[TEMP\] IMU die:\s*(-?[\d.]+)/;

function leggiTemperatura(t) {
  var s = P('lightsaber_temp_poll_sec', 10);
  if (!(s > 0) || t - temperatura.ultimaRichiesta < s * 1000) return;
  temperatura.ultimaRichiesta = t;
  comando(P_.CMD.temp());
}

B.onRiga(function (riga) {
  var m = RE_TEMP.exec(riga);
  if (!m) return;
  temperatura.c = parseFloat(m[1]);
  temperatura.t = performance.now();
  Term.setTemperatura(temperatura.c);
  applicaTermico();
  var b = F.stato.bias;
  emit('temperatura', {
    c: temperatura.c,
    bias: { x: +b.x.toFixed(3), y: +b.y.toFixed(3), z: +b.z.toFixed(3) },
    biasYawDps: +F.stato.biasYawDps.toFixed(3),
    biasUpdates: F.stato.biasUpdates
  });
});

/* API per il gioco. Il gioco non conosce i comandi: dichiara cosa vuole. */
var battagliaApi = {
  stato: function () { return battaglia.bt; },
  attiva: function (on) { battaglia.vuoi = !!on; riconcilia(performance.now()); },
  /* Il prossimo roll accende. Spegne la luce di calibrazione/countdown: il
     firmware lo fa gia' da se' su 'battle arm'. */
  arma: function () {
    battaglia.luce.voluta = null;
    battaglia.luce.inviata = null;
    battaglia.vuoiArmata = true;
    battaglia.ultimoArmMs = 0;
    riconcilia(performance.now());
  },
  disarma: function () { battaglia.vuoiArmata = false; },
  clash: function (n) { return comando(P_.CMD.battleClash(n)); },
  graze: function () { return comando(P_.CMD.battleGraze()); },
  blast: function () { return comando(P_.CMD.battleBlast()); },
  /* Fine partita: la spada si spegne con il suo poweroff. `vuoi` resta vero,
     quindi appena torna in WAIT il riconciliatore la rimette in battaglia a
     lama spenta, pronta per la partita dopo. */
  spegni: function () { battaglia.vuoiArmata = false; return comando(P_.CMD.battleOff()); },
  luce: luceLama
};

/* ==========================================================================
   FASE 5 - VIVO: pacchetti, gesto di re-centering, doppio tap
   ========================================================================== */
/* Osservatori esterni dei pacchetti (il log CSV della pagina di prova, e
   qualunque cosa il Trainer voglia farne dopo la fusione). Sono una LISTA e
   non un singolo callback come in ble.js: li' il callback e' uno solo perche'
   e' di questo modulo, qui invece chiunque puo' mettersi in ascolto senza
   togliere di mezzo chi c'era prima. */
var osservatori = [];
function onPacketExt(fn) { osservatori.push(fn); }

function onPacket(p) {
  st.ultimoPkt = p;
  st.pktTot++;
  var t = performance.now();

  F.applyConfig(Cfg.cfg());
  F.push(p, t);
  aggiornaBattaglia(p);

  for (var i = 0; i < osservatori.length; i++) {
    try { osservatori[i](p); } catch (e) { console.warn('[sb] osservatore: ' + e); }
  }

  if (Sca.inCorso()) { Sca.push(p, t); return; }
  if (Term.inCorso()) { Term.push(p, t); return; }
  if (Cal.inCorso()) { Cal.push(p, t); return; }

  if (st.live) { gestoRecenter(p, t); suggerisciRicentro(t); }
}

/* Un impatto forte, o un fendente che satura il giroscopio, lascia l'assetto
   piu' sporco di quanto fosse. Beccheggio e rollio si raddrizzano da soli
   appena la spada si calma - li tiene la gravita' - ma lo YAW no: quello che
   si e' perso li' resta. Invece di aspettare che sia l'utente ad accorgersi
   che la spada e' storta, glielo si dice. */
function suggerisciRicentro(t) {
  if (F.stato.fiducia < 0.8) { st.ricentroSuggerito = 0; return; }
  if (st.ricentroSuggerito && (t - st.ricentroSuggerito) < 20000) return;
  st.ricentroSuggerito = t;
  UI.avviso('<b>ASSETTO DA RICENTRARE</b>Dopo i colpi l\'imbardata si e\' ' +
            'sporcata. Punta la lama orizzontale davanti a te e tienila ferma.');
  setTimeout(function () { UI.avviso(''); }, 5000);
}

/* Dentro il cardboard lo schermo non si tocca: il doppio tap non basta, e il
   pulsante fisico dell'elsa non esiste (il firmware non lo notifica via BLE,
   vedi docs/BLE_API.md). Resta il gesto con la spada: lama orizzontale,
   ferma, puntata verso il CENTRO della vista, per N secondi.

   La condizione sul centro mancava nella prima versione (segnalato
   dall'utente 2026-09-25): bastava tenere la lama orizzontale e ferma a ore 3
   o a ore 9 - una guardia normalissima - e dopo 3 secondi quella diventava il
   nuovo "avanti", ruotando tutto di 90 gradi. Ora deve puntare davanti agli
   occhi entro lightsaber_recenter_max_yaw_deg. La tolleranza serve comunque
   larga: il gesto esiste per correggere la deriva, quindi la lama DISEGNATA
   puo' essere gia' scostata di qualche decina di gradi da quella vera. */
var azimutLamaVista = null;
function setAzimutLamaVista(fn) { azimutLamaVista = fn; }

/* Angolo orizzontale, in gradi, fra la lama e il centro della vista.
   Dal Trainer se c'e' (misurato sulla lama disegnata e sulla testa, quindi
   vale anche dopo che il giocatore si e' girato col corpo); altrimenti
   rispetto all'avanti della spada. */
function scostamentoDalCentro() {
  if (azimutLamaVista) {
    try { var a = azimutLamaVista(); if (a !== null && isFinite(a)) return a; } catch (e) {}
  }
  return F.yawLamaGradi();
}

function gestoRecenter(p, t) {
  var holdSec = P('lightsaber_recenter_hold_sec', 3);
  /* In partita il ricentraggio lo fanno il rito prima di ogni livello e la
     correzione a lama ferma. Il gesto a 3 s scattava da solo a meta' livello
     (visto 2026-09-26): una guardia ferma entro 40 gradi basta a spostare
     l'avanti senza che il giocatore l'abbia chiesto. */
  if (holdSec <= 0 || st.gestoSospeso) {
    st.recenterDa = 0;
    if (st.recenterProg !== 0) { st.recenterProg = 0; UI.anelloRecenter(0); }
    return;
  }

  var elev = F.elevazioneLamaGradi();
  var oriz = Math.abs(elev) <= P('lightsaber_calib_tol_horizontal_deg', 15);
  var fermo = Math.sqrt(p.gx * p.gx + p.gy * p.gy + p.gz * p.gz) <
              P('lightsaber_calib_still_hand_gyro_dps', 3) * 3;
  var yaw = scostamentoDalCentro();
  var alCentro = yaw !== null && Math.abs(yaw) <= P('lightsaber_recenter_max_yaw_deg', 40);
  st.recenterYaw = yaw;

  if (!oriz || !fermo || !alCentro) {
    st.recenterDa = 0;
    if (st.recenterProg !== 0) { st.recenterProg = 0; UI.anelloRecenter(0); }
    return;
  }

  if (!st.recenterDa) st.recenterDa = t;
  st.recenterProg = Math.min(1, (t - st.recenterDa) / (holdSec * 1000));
  UI.anelloRecenter(st.recenterProg);

  if (st.recenterProg >= 1) {
    st.recenterDa = 0;
    st.recenterProg = 0;
    UI.anelloRecenter(0);
    recenter();
  }
}

function recenter() {
  var ok = F.recenterLamaAvanti();
  if (ok) {
    if (P('lightsaber_calib_haptic', 1) === 1 && navigator.vibrate) {
      try { navigator.vibrate([40, 60, 40]); } catch (e) {}
    }
    emit('recentered', { fonte: 'gesto' });
  }
  return ok;
}

/* Doppio tap: utile FUORI dal visore, dove lo schermo si raggiunge. */
document.addEventListener('pointerup', function () {
  if (!st.live) return;
  if (P('lightsaber_recenter_double_tap', 1) !== 1) return;
  var t = performance.now();
  if (t - st.ultimoTap < 350) { st.ultimoTap = 0; recenter(); }
  else st.ultimoTap = t;
});

/* Volume e mute della spada dal config della app (lightsaber_volume_percent,
   lightsaber_mute_enabled), a ogni connessione e riconnessione: -1 = non si
   tocca quello che la spada ha salvato. */
function applicaAudioSpada() {
  var v = P('lightsaber_volume_percent', -1), m = P('lightsaber_mute_enabled', -1);
  if (v >= 0) comando(P_.CMD.masterVolume(v));
  if (m >= 0) comando(P_.CMD.muteEnable(m === 1));
}

/* ==========================================================================
   EVENTI BLE
   ========================================================================== */
function onBleEvent(nome, dett) {
  if (nome === 'connected') { applicaAudioSpada(); emit('connected', dett); return; }

  if (nome === 'disconnected') {
    st.live = false;
    /* Perdendo il BLE la spada esce da sola dalla battaglia: lo stato che
       avevamo non vale piu', e alla riconnessione il riconciliatore la
       rimette dentro. */
    battaglia.bt = null;
    battaglia.rollVisto = null;
    battaglia.luce.inviata = null;
    emit('battle', { on: false, armata: false, accesa: false, persa: true });
    emit('disconnected', dett);
    UI.avviso('<b>SPADA DISCONNESSA</b>Riconnessione in corso...');
    return;
  }
  if (nome === 'reconnecting') {
    UI.avviso('<b>SPADA DISCONNESSA</b>Tentativo ' + dett.tentativo + ' di ' + dett.su + '...');
    return;
  }
  if (nome === 'reconnected') {
    UI.avviso('');
    st.live = (st.stato === 'live');
    applicaAudioSpada();
    emit('connected', { riconnessa: true });
    return;
  }
  if (nome === 'reconnect-failed') {
    /* Una disconnessione puo' essere NORMALE: entrando in USB MODE il
       firmware chiama end() e stopWifi(), cioe' spegne il BLE di proposito, e
       da li' si esce solo riavviando la spada. Il caso si riconosce dal fatto
       che l'advertising non riparte - se fosse un calo di segnale la spada
       tornerebbe a farsi vedere e almeno un tentativo aggancerebbe. */
    UI.avviso('<b>SPADA NON RAGGIUNGIBILE</b>Riconnessione fallita dopo ' +
              dett.tentativi + ' tentativi.<br>Se hai tenuto premuto il ' +
              'pulsante dell\'elsa la spada e\' in USB MODE e ha spento il ' +
              'BLE apposta: va riavviata. Altrimenti e\' portata, avvicinati ' +
              'e riconnetti.');
    vai('disconnected');
    return;
  }

  if (nome === 'formato') {
    UI.avviso('<b>PACCHETTI NON RICONOSCIUTI</b>' + dett.motivo +
              '. Il formato atteso e\' 52 byte: controlla di non avere un ' +
              'firmware diverso da quello documentato in docs/BLE_API.md.');
    return;
  }

  if (nome === 'firmware-vecchio') {
    UI.avviso('<b>FIRMWARE VECCHIO</b>La spada manda il formato v1 da 28 ' +
              'byte: niente timestamp, niente numero di sequenza, niente ' +
              'quaternione di bordo.<br>L\'orientamento passa automaticamente ' +
              'alla fusione nel browser, ma sara\' meno preciso.');
    setTimeout(function () { UI.avviso(''); }, 10000);
    return;
  }
}

/* ==========================================================================
   PANNELLO DI VERIFICA DEL PROTOCOLLO

   Serve a rispondere a UNA domanda: il problema e' nel protocollo o
   nell'orientamento? Sono i due strati che si confondono piu' facilmente,
   perche' entrambi si manifestano come "la spada si muove quasi giusta".

   Sopra: quello che arriva dal cavo (lunghezze, rate, perdite,
   riavvolgimenti, MTU). Sotto: quello che ne esce (direzione della lama nel
   frame del giocatore, elevazione, ora sul quadrante) e la PROVA DEGLI ASSI.
   ========================================================================== */
function protocolLines() {
  var t = [];
  var S = F.stato;
  var p = st.ultimoPkt;
  var b = B.stato;

  t.push('--- protocollo ---');
  t.push('pacchetti ' + b.pkt + '  ultima lunghezza ' + b.lunghezzaUltima + ' B' +
         (b.lunghezzeStrane ? '  ANOMALE ' + b.lunghezzeStrane : '') +
         (b.v1Visto ? '  FORMATO v1' : ''));
  t.push('rate ' + b.rateHz.toFixed(1) + ' / ' + P_.STREAM_HZ_NOM + ' Hz' +
         '   persi ' + b.persi + ' (' + B.perditaPct().toFixed(2) + '%)' +
         '   scartati ' + b.scartati);
  t.push('riavvolgimenti  seq ' + b.seqGiri + '   t_us ' + b.usGiri +
         '   MTU ' + (b.mtu || '?') + ' (min ' + P_.MTU_MIN_FOR_IMU + ')');
  if (p && p.v2) {
    t.push('seq64 ' + p.seq64 + '   t_us64 ' + p.us64 +
           '   dt ' + (S.dtUltimo * 1000).toFixed(1) + ' ms' +
           (S.dtScartati ? '   dt scartati ' + S.dtScartati : ''));
  }
  t.push('quaternione di bordo: norma ' + S.quatNorma.toFixed(4) +
         (S.quatInvalidi ? '   invalidi ' + S.quatInvalidi : '') +
         '   sorgente ' + S.sorgente + ' -> ' + S.sorgenteAttiva);
  t.push('clash ' + S.clashTot + (S.clashIntensita ? ' (ultimo ' + S.clashIntensita.toFixed(0) + ')' : '') +
         '   saturazioni ' + S.saturazioni +
         '   cieco ' + (S.cieco ? 'SI' : 'no') +
         '   fiducia ' + S.fiducia.toFixed(2));
  if (b.imustat) {
    var i = b.imustat;
    t.push('imustat: inviati ' + (i.sent !== undefined ? i.sent : '?') +
           '  falliti ' + (i.failed !== undefined ? i.failed : '?') +
           '  rate ' + (i.rateHz !== undefined ? i.rateHz.toFixed(1) : '?') + ' Hz');
  }

  t.push('--- orientamento ---');
  var d = F.direzioneLamaCamera();
  var ora = F.oraQuadrante();
  t.push('lama (giocatore) x ' + d.x.toFixed(3) + '  y ' + d.y.toFixed(3) +
         '  z ' + d.z.toFixed(3));
  t.push('elevazione ' + F.elevazioneCameraGradi().toFixed(0) + ' gradi' +
         '   ore ' + (ora === null ? '(frontale)' : ora.toFixed(1)));

  /* PROVA DEGLI ASSI, da fare con la spada in mano: si ruota ATTORNO alla
     lama (roll). Deve comparire attivita' su gyroY e basta, e nel modello
     deve girare la sola elsa mentre la lama resta dov'e'. Se invece la lama
     si sposta, l'asse e' sbagliato - ed e' un difetto che a occhio sembra
     "la spada si muove strano", non "l'asse e' quello sbagliato". */
  if (p) {
    var lat = Math.sqrt(p.gx * p.gx + p.gz * p.gz);
    var roll = Math.abs(p.gy);
    var dom = roll > 30 || lat > 30
      ? (roll > lat * 2 ? 'ROLL (gyroY): la lama deve restare ferma'
                        : (lat > roll * 2 ? 'LATERALE (gyroX/Z): la lama deve spostarsi'
                                          : 'misto'))
      : 'ferma';
    t.push('prova assi: gyroY ' + p.gy.toFixed(0) + '  |gyroXZ| ' + lat.toFixed(0) +
           '   -> ' + dom);
  }

  return t;
}

/* ==========================================================================
   DEBUG
   ========================================================================== */
function debugLines() {
  var t = [];
  var S = F.stato;
  var p = st.ultimoPkt;

  t.push('--- SaberBLE ---');
  t.push('stato: ' + st.stato + '   device: ' + ((st.device && st.device.name) || '-'));
  t.push('temperatura IMU: ' + (temperatura.c === null ? 'n/d' : temperatura.c.toFixed(1) + ' C') +
         '   deriva yaw prevista ' + F.stato.biasYawDps.toFixed(2) + ' dps' +
         (F.stato.bias ? '   bias ' + F.stato.bias.x.toFixed(2) + ' ' + F.stato.bias.y.toFixed(2) +
                          ' ' + F.stato.bias.z.toFixed(2) : ''));
  var bt0 = F.stato.biasTerm, sc0 = F.stato.scala;
  t.push('compensazioni: termica ' + (modelloTermico ? bt0.x.toFixed(3) + ' ' + bt0.y.toFixed(3) + ' ' +
         bt0.z.toFixed(3) + ' dps (' + modelloFonte + ')' : 'nessun modello') +
         '   scala orario ' + sc0.orario.toFixed(4) + ' antiorario ' + sc0.antiorario.toFixed(4) +
         '   bias rifiutati ' + F.stato.biasRifiutati);
  var bt = battaglia.bt;
  t.push('battaglia: ' + (bt ? (bt.on ? 'ON' : 'off') + (bt.armata ? ' armata' : '') +
         (bt.accesa ? ' ACCESA' : '') + '  roll#' + bt.roll : 'nessun flag') +
         '   voluta ' + (battaglia.vuoi ? 'si' : 'no') + (battaglia.vuoiArmata ? '+armata' : '') +
         '   luce ' + chiaveLuce(battaglia.luce.inviata || null));
  t.push('pacchetti ' + B.stato.pkt + '  persi ' + B.stato.persi +
         ' (' + B.perditaPct().toFixed(2) + '%)  scartati ' + B.stato.scartati +
         '  rate ' + B.stato.rateHz.toFixed(1) + '/' + P_.STREAM_HZ_NOM + ' Hz');
  if (p) {
    t.push('gyro  ' + p.gx.toFixed(1) + ' ' + p.gy.toFixed(1) + ' ' + p.gz.toFixed(1) + ' dps');
    t.push('acc   ' + p.ax.toFixed(3) + ' ' + p.ay.toFixed(3) + ' ' + p.az.toFixed(3) +
           ' g  |a| ' + S.accMag.toFixed(3));
    t.push('seq ' + p.seq + '  t_us ' + p.tUs + '  v' + (p.v2 ? '2' : '1') +
           (p.clash ? '  CLASH ' + p.intensity.toFixed(0) : ''));
  }
  var q = F.quaternion();
  t.push('quat  w ' + q.w.toFixed(4) + '  x ' + q.x.toFixed(4) +
         '  y ' + q.y.toFixed(4) + '  z ' + q.z.toFixed(4));
  t.push('fusione ' + S.sorgenteAttiva + '/' + P('lightsaber_fusion_algo', 'madgwick') +
         '  beta ' + S.beta.toFixed(3) + '  peso acc ' + S.peso.toFixed(2) +
         '  dt ' + (S.dtUltimo * 1000).toFixed(1) + ' ms');
  t.push('bias  ' + S.bias.x.toFixed(2) + ' ' + S.bias.y.toFixed(2) + ' ' +
         S.bias.z.toFixed(2) + ' dps   aggiornamenti ' + S.biasUpdates +
         '   ferma da ' + Math.round(S.fermaDaMs) + ' ms');

  /* Rumore misurato a spada ferma. E' il numero da cui si tarano le soglie di
     quiete della calibrazione: senza, le si sceglie a tentativi. */
  var q = F.quiete();
  if (q) {
    t.push('rumore  gyro sigma ' + q.gyroStd.toFixed(2) + ' dps   acc sigma ' +
           q.accStd.toFixed(4) + ' g   (' + q.n + ' campioni)');
    t.push('  soglie a terra ' + P('lightsaber_calib_still_ground_gyro_dps', 2) + ' / ' +
           P('lightsaber_calib_still_ground_acc_g', 0.02) +
           '   in mano ' + P('lightsaber_calib_still_hand_gyro_dps', 8) + ' / ' +
           P('lightsaber_calib_still_hand_acc_g', 0.06));
  }

  var elev = F.elevazioneLamaGradi(), yaw = F.yawLamaGradi();
  t.push('lama  elevazione ' + (elev === null ? '-' : elev.toFixed(0)) +
         ' gradi   azimut ' + (yaw === null ? '-' : yaw.toFixed(0)) + ' gradi');
  var sc = scostamentoDalCentro();
  t.push('ricentro: lama a ' + (sc === null ? '-' : sc.toFixed(0)) + ' gradi dal centro della vista' +
         ' (ammessi +-' + P('lightsaber_recenter_max_yaw_deg', 40) + ', tenuta ' +
         P('lightsaber_recenter_hold_sec', 3) + ' s)');

  if (st.calib) {
    t.push('calibrazione ' + (st.calib.data || '').slice(0, 19).replace('T', ' ') +
           '  disallineamento ' + (st.calib.disallineamentoDeg !== undefined
             ? st.calib.disallineamentoDeg.toFixed(1) + ' gradi' : '-'));
    if (st.calib.yawMisurato !== undefined && st.calib.yawMisurato !== null) {
      t.push('  ore 3 misurate a ' + st.calib.yawMisurato.toFixed(0) + ' gradi' +
             (st.calib.yawInvertito ? '  ATTENZIONE: segno invertito' : ''));
    }
  } else {
    t.push('calibrazione: nessuna');
  }
  t.push('schermo acceso: ' + wakeMsg);

  t.push('--- configurazione spada ---');
  t.push(Cfg.stato.status);
  Cfg.stato.warn.slice(0, 5).forEach(function (w) { t.push('  ! ' + w); });
  if (Cfg.stato.warn.length > 5) t.push('  ! (+' + (Cfg.stato.warn.length - 5) + ' altri)');

  return t;
}

/* ==========================================================================
   API PUBBLICA
   ========================================================================== */
NS.mountStart = mountStart;
NS.onEnterVR = onEnterVR;
NS.isLive = function () { return st.live && F.stato.vivo; };
NS.getQuaternion = function () { return F.quaternion(); };
/* Per il disegno: lo stesso assetto portato all'istante del fotogramma. */
NS.getQuaternionAdesso = function (nowMs) { return F.quaternionAdesso(nowMs); };
NS.recenter = recenter;
NS.setAzimutLamaVista = setAzimutLamaVista;
NS.spec = function () { return Cfg.spec(); };
NS.applyConfig = function (cfg) { Cfg.applyConfig(cfg); };
/* Per il Trainer: una lista sola, da accodare al suo overlay #dbg.
   Per la pagina di prova: le due meta' separate, che stanno in due pannelli
   affiancati e si leggono molto meglio su un telefono in orizzontale. */
NS.debugLines = function () { return debugLines().concat(protocolLines()); };
NS.baseLines = debugLines;
NS.protocolLines = protocolLines;
NS.stato = function () { return st.stato; };
/* Per la registrazione di sessione: che calibrazione e che spada sono in uso. */
NS.calibrazione = function () { return st.calib; };
NS.device = function () { return st.device ? { id: st.device.id, name: st.device.name } : null; };
NS.onPacket = onPacketExt;
NS.battaglia = battagliaApi;
/* Rilegge da localStorage scala e modello termico di questa spada (test). */
NS.ricaricaModelli = function () { caricaModelli(); return { termico: modelloTermico, scala: F.stato.scala }; };
/* Per il gioco: gesto di ricentraggio a 3 s sospeso durante la partita, e
   come e' stato fatto l'ultimo re-zero del countdown ('lama', 'presa' o null). */
NS.sospendiGestoRicentro = function (on) { st.gestoSospeso = !!on; };
NS.riferimentoCountdown = function () { return st.riferimento || null; };
NS.disconnect = function () {
  /* Countdown e calibrazione vanno fermati PRIMA: uscendo durante il
     countdown il suo timer scattava lo stesso, rimetteva st.live = true e
     portava lo stato a 'live' con la spada gia' disconnessa. */
  if (st.countdown) { st.countdown.stop(); st.countdown = null; }
  if (Cal.inCorso()) Cal.annulla();
  if (Term.inCorso()) Term.annulla();
  if (Sca.inCorso()) Sca.annulla();
  battaglia.vuoi = false;
  battaglia.vuoiArmata = false;
  battaglia.bt = null;
  battaglia.luce = { voluta: null, inviata: null, inVolo: false };
  UI.nascondi();
  UI.avviso('');
  UI.anelloRecenter(0);
  B.abilitaRiconnessione(false);
  B.disconnect();
  st.live = false;
  vai('idle');
};
NS.addEventListener = function (t, f, o) { bus.addEventListener(t, f, o); };
NS.removeEventListener = function (t, f, o) { bus.removeEventListener(t, f, o); };

/* Uscita pulita: la spada va disconnessa, se no resta connessa a un browser
   che non c'e' piu' e il suo advertising non riparte finche' non scade il
   supervision timeout. */
window.addEventListener('pagehide', function () {
  try { B.abilitaRiconnessione(false); B.disconnect(); } catch (e) {}
});

})();
