/* ==========================================================================
   calibration.js - procedura guidata, senza un solo pulsante AVANTI.

   Ogni step avanza da solo quando la spada e' nella posa richiesta ed e'
   rimasta ferma abbastanza. Le tre condizioni sono sempre le stesse, e vanno
   verificate IN QUEST'ORDINE:

     1. MOVIMENTO dall'ingresso nello step. Senza, lo step 2 verrebbe
        convalidato dalla spada ancora appoggiata a terra nella posa dello
        step 1 (a terra orizzontale e in mano orizzontale sono la stessa posa
        per la sola gravita'): l'utente vedrebbe scorrere tre schermate senza
        aver fatto niente.
     2. POSA corretta: la direzione della gravita' nel frame del sensore -
        e, per lo step a ore 3, la rotazione misurata - dentro tolleranza.
     3. QUIETE: deviazione standard di gyro e accel sotto soglia per un tempo
        CONTINUO. Se la spada si muove il timer riparte da zero.

   Due coppie di soglie, perche' "ferma" vuol dire due cose diverse: a terra
   e' davvero ferma, in mano c'e' il tremore naturale e con le soglie da terra
   non si completerebbe mai nessuno step.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};
var F = NS._fusion;
var C = NS._config;

var SCHEMA_VERSIONE = 1;
var STORAGE_PREFIX = 'saberble.calib:';

/* --- definizione degli step ---------------------------------------------- */
/* Ogni posa ha il suo colore, uguale sulla pagina e sulla lama vera: giallo a
   terra, poi rosso, verde e blu. Il bianco non c'e' apposta: e' riservato
   alla pulsazione del countdown del visore, cosi' vuol dire una cosa sola.
   `hex` e' il colore della palette del firmware (RRGGBBWW): la spada accetta
   solo quelli, un colore qualunque verrebbe rifiutato. */
var STEP = [
  {
    id: 'ground',
    titolo: 'Spada a terra',
    istruzione: 'Appoggia la spada a terra in orizzontale, con la lama rivolta ' +
                'verso la tua destra, e non toccarla.',
    posa: 'ground',          /* nome dell'illustrazione SVG */
    terra: true,             /* usa le soglie di quiete "a terra" */
    acquisizione: true,      /* dopo la quiete parte la raccolta lunga */
    prep: true,              /* conto alla rovescia prima di valutare */
    colore: { css: '#FFD400', hex: 'FFFF0000', nome: 'giallo' }
  },
  {
    id: 'front',
    titolo: 'Lama in avanti',
    istruzione: 'Prendi la spada con la tua presa naturale, stai in piedi e ' +
                'punta la lama davanti a te, orizzontale. Resta fermo.',
    posa: 'front',
    terra: false,
    colore: { css: '#FF3B30', hex: 'FF000000', nome: 'rosso' }
  },
  {
    id: 'right',
    titolo: 'Lama a ore 3',
    istruzione: 'Ruota la lama orizzontale alla tua destra, a ore 3. Resta fermo.',
    posa: 'right',
    terra: false,
    opzionale: 'lightsaber_calib_verify_right',
    colore: { css: '#34F06A', hex: '00FF0000', nome: 'verde' }
  },
  {
    id: 'up',
    titolo: 'Lama verso l\'alto',
    istruzione: 'Punta la lama verso l\'alto, verticale. Resta fermo.',
    posa: 'up',
    terra: false,
    colore: { css: '#3D7BFF', hex: '0000FF00', nome: 'blu' }
  }
];

/* --- luce della lama -------------------------------------------------------
   La stessa sequenza sulla pagina e sulla spada:
     ricerca della posa         -> lampeggio (periodo 2 x lightsaber_calib_blink_ms)
     posa giusta, misura        -> colore fisso
     posa convalidata           -> due lampi brevi
     fra uno step e l'altro     -> spenta
   Qui si decide solo CHE luce ci vuole; a mandarla alla spada ci pensa
   api.js (hooks.luce), che la puo' anche ritardare o accorpare.
   Un cambio verso uno stato "normale" deve reggere LUCE_DWELL_MS: con la
   spada in mano la posa entra ed esce dalla tolleranza per un tremito, e
   senza questa attesa si manderebbe un comando ogni pochi pacchetti. */
var LUCE_DWELL_MS = 250;
var FLASH_MS = 240;          /* periodo dei due lampi: acceso 120, spento 120 */

function modoLuce(S) {
  switch (S.fase) {
    case 'prep': case 'attesa': return 'blink';
    case 'posa': case 'acq': case 'fade': return 'solid';
    case 'ok': return 'flash';
    default: return 'off';
  }
}

function impostaLuce(S, modo, subito) {
  var t = performance.now();
  var L = S.luce;
  if (L.modo === modo) { L.candidato = null; return; }
  if (!subito && L.modo !== null) {
    if (L.candidato !== modo) { L.candidato = modo; L.candT = t; return; }
    if (t - L.candT < LUCE_DWELL_MS) return;
  }
  L.modo = modo; L.t0 = t; L.candidato = null;
  if (hooks.luce) hooks.luce(modo, S.def.colore, periodoBlink(modo));
}

function periodoBlink(modo) {
  if (modo === 'flash') return FLASH_MS;
  if (modo === 'blink') return 2 * P('lightsaber_calib_blink_ms', 500);
  return 0;
}

/* --- stato --------------------------------------------------------------- */
var st = null;
var hooks = {};

/* Prima volta in posa giusta in questo step: la voce "hold still" (audio.js).
   Una volta sola: con la mano che trema la fase passa avanti e indietro. */
function avvisaPosa(S) {
  if (S.dettoPosa) return;
  S.dettoPosa = true;
  if (hooks.evento) hooks.evento('posa', S.def);
}
var ultimoTMs = 0;
var still = new F.Stillness(500);

function P(k, def) { var c = C.cfg(); return (c && c[k] !== undefined) ? c[k] : def; }

function passiAttivi() {
  return STEP.filter(function (s) {
    return !s.opzionale || P(s.opzionale, 1) === 1;
  });
}

function start(h) {
  hooks = h || {};
  st = {
    passi: passiAttivi(),
    i: 0,
    risultati: {},
    finito: false,
    annullato: false
  };
  entraStep();
  return st;
}

function annulla() {
  if (st) st.annullato = true;
  st = null;
}

function inCorso() { return !!st && !st.finito && !st.annullato; }

function entraStep() {
  var s = st.passi[st.i];
  st.step = {
    def: s,
    t0: 0,                 /* millisecondi del primo campione dello step */
    mosso: false,          /* condizione 1 */
    picco: 0,
    posaOk: false,         /* condizione 2 */
    fermoDa: 0,            /* condizione 3, istante in cui la quiete e' iniziata */
    quiete: 0,             /* 0..1, riempimento dell'anello */
    fase: 'attesa',        /* attesa | posa | acq | fade | ok */
    acqT0: 0, acq: [], acqProg: 0,
    fadeT0: 0, fadeProg: 0,
    prepFine: 0, prepRimasti: 0,
    luce: { modo: null, t0: 0, candidato: null, candT: 0 },
    hint: '',
    msg: 'Porta la spada in posizione'
  };
  /* Posa a terra: prima si da' il tempo di appoggiarla. Chinarsi, posarla
     orientata a ore 3 e rialzarsi richiede qualche secondo, e valutare da
     subito vorrebbe dire misurare la spada ancora in mano. */
  var prepSec = P('lightsaber_calib_ground_prep_sec', 8);
  if (s.prep && prepSec > 0) {
    st.step.fase = 'prep';
    st.step.prepFine = performance.now() + prepSec * 1000;
    st.step.prepRimasti = prepSec;
    st.step.msg = 'Appoggia la spada a terra, lama verso le ore 3';
  }
  still.reset();
  if (hooks.step) hooks.step(s, st.step);
  impostaLuce(st.step, modoLuce(st.step), true);
}

/* --- geometria della posa -------------------------------------------------
   La direzione della gravita' nel frame del sensore e' semplicemente la
   direzione dell'accelerazione misurata: a riposo l'accelerometro legge la
   direzione dell'ALTO, non quella del basso. */
function gravitaCorpo(p) { return F.vNorm(F.v3(p.ax, p.ay, p.az)); }

/* Asse della lama noto: quello misurato allo step 4 se c'e' gia', altrimenti
   il nominale +Y. Alla prima calibrazione lo step 1 non puo' che usare il
   nominale - e' proprio quello che si sta per misurare. */
function asseLama() {
  if (st && st.risultati.bladeB) return st.risultati.bladeB;
  return NS._protocol.BLADE_AXIS_NOMINAL;
}

/* Scarto dall'orizzontale, in gradi: 0 = lama esattamente perpendicolare alla
   verticale. */
function scartoOrizzontaleDeg(p) {
  var g = gravitaCorpo(p);
  var d = F.vDot(asseLama(), g);
  return Math.abs(Math.asin(Math.max(-1, Math.min(1, d)))) * 180 / Math.PI;
}

/* Scarto dalla verticale verso l'alto, in gradi: 0 = lama parallela e
   concorde alla verticale. */
function scartoVerticaleDeg(p) {
  var g = gravitaCorpo(p);
  var d = F.vDot(asseLama(), g);
  return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
}

/* --- ciclo --------------------------------------------------------------- */
function push(p, tMs) {
  if (!inCorso()) return;
  var S = st.step;
  /* Step gia' convalidato: i pacchetti che arrivano nei millisecondi di
     lightsaber_calib_advance_delay_ms prima del cambio schermata non devono
     rimettere in discussione niente. Senza questa uscita il pallino verde
     tornava a "Porta la spada in posizione" per un istante, proprio mentre
     l'utente lo stava guardando. */
  if (S.fase === 'ok') return;

  /* Preparazione: niente si valuta, si conta e basta. Il tempo si prende da
     performance.now() e non da tMs dei pacchetti, cosi' il conto scorre anche
     se lo stream arriva a raffica. */
  if (S.fase === 'prep') {
    var resta = S.prepFine - performance.now();
    if (resta > 0) {
      S.prepRimasti = Math.ceil(resta / 1000);
      S.msg = 'Appoggia la spada a terra, lama verso le ore 3';
      aggiorna(0, 'la misura parte fra ' + S.prepRimasti + ' s');
      return;
    }
    S.fase = 'attesa';
    S.prepRimasti = 0;
    still.reset();
  }

  if (!S.t0) S.t0 = tMs;

  /* Campione sporco: impatto in corso (bit 0 di flags) o giroscopio saturo.
     L'accelerometro sta misurando l'urto e il giroscopio e' troncato, quindi
     non dice niente ne' sulla posa ne' sulla quiete. Scartarlo e' meglio che
     pesarlo: un colpo accidentale contro il pavimento non deve poter
     convalidare - ne' invalidare - uno step. */
  if (F.stato.cieco) { S.scartatiSporchi = (S.scartatiSporchi || 0) + 1; return; }

  still.setWindow(P('lightsaber_calib_still_window_ms', 500));
  still.push(tMs, p);

  var gMag = Math.sqrt(p.gx * p.gx + p.gy * p.gy + p.gz * p.gz);
  if (gMag > S.picco) S.picco = gMag;

  /* --- condizione 1: la spada si e' mossa dall'ingresso nello step -------
     Lo step 1 e' l'unico esente: la spada e' gia' a terra e chiedere di
     muoverla prima vorrebbe dire chiedere di sollevarla e riappoggiarla. */
  if (!S.mosso) {
    if (S.def.id === 'ground' || gMag > P('lightsaber_calib_motion_gyro_dps', 30)) {
      S.mosso = true;
    } else {
      S.msg = 'Solleva la spada e portala in posizione';
      aggiorna(0);
      return;
    }
  }

  /* --- condizione 2: posa ------------------------------------------------ */
  var posaOk = false, dettaglio = '';
  if (S.def.id === 'ground' || S.def.id === 'front') {
    var d1 = scartoOrizzontaleDeg(p);
    posaOk = d1 <= P('lightsaber_calib_tol_horizontal_deg', 15);
    dettaglio = 'inclinazione ' + d1.toFixed(0) + ' gradi';
  } else if (S.def.id === 'right') {
    /* Con la sola gravita' questa posa NON si distingue dalla precedente: la
       lama e' orizzontale in entrambe. Il riconoscimento si basa sulla
       rotazione di imbardata misurata dalla fusione (che a questo punto ha
       gia' il bias dello step 1 applicato) rispetto al riferimento preso
       allo step 2. */
    var d2 = scartoOrizzontaleDeg(p);
    var yaw = yawRispettoAFront();
    if (yaw === null) { posaOk = false; dettaglio = 'imbardata non misurabile'; }
    else {
      var atteso = P('lightsaber_calib_right_yaw_deg', 90);
      var tol = P('lightsaber_calib_tol_yaw_deg', 25);
      var ok90 = Math.abs(yaw - atteso) <= tol;
      var okMeno90 = Math.abs(yaw + atteso) <= tol;
      posaOk = d2 <= P('lightsaber_calib_tol_horizontal_deg', 15) && (ok90 || okMeno90);
      if (okMeno90 && !ok90) st.risultati.yawInvertito = true;
      dettaglio = 'rotazione ' + yaw.toFixed(0) + ' gradi';
    }
  } else if (S.def.id === 'up') {
    var d3 = scartoVerticaleDeg(p);
    posaOk = d3 <= P('lightsaber_calib_tol_up_deg', 20);
    dettaglio = 'scarto ' + d3.toFixed(0) + ' gradi';
  }
  S.posaOk = posaOk;

  /* --- condizione 3: quiete --------------------------------------------- */
  var s = still.stats();
  var sogliaG = S.def.terra ? P('lightsaber_calib_still_ground_gyro_dps', 0.5)
                            : P('lightsaber_calib_still_hand_gyro_dps', 3);
  var sogliaA = S.def.terra ? P('lightsaber_calib_still_ground_acc_g', 0.01)
                            : P('lightsaber_calib_still_hand_acc_g', 0.04);
  /* La finestra deve coprire almeno meta' del tempo nominale: se lo stream si
     e' fermato, i campioni vecchi restano nel buffer e la loro deviazione
     standard e' quasi zero. Senza questo controllo una connessione che cade
     durante una posa la convaliderebbe come immobilita' perfetta. */
  var finestra = P('lightsaber_calib_still_window_ms', 500);
  var flussoOk = !!s && s.span >= finestra * 0.5;

  var fermo = !!s && flussoOk && s.gyroStd < sogliaG && s.accStd < sogliaA;

  /* I numeri misurati finiscono a schermo accanto alle soglie. Senza, uno
     step che non si chiude e' indistinguibile da un'app rotta: l'utente vede
     una spada ferma e un anello che non si riempie, e non ha modo di sapere
     QUALE delle due soglie sta mancando ne' di quanto. Con i numeri si tara
     lightsaber_calib_still_ground_* in trenta secondi invece che a tentativi. */
  S.misura = s ? {
    gyroStd: s.gyroStd, sogliaG: sogliaG,
    accStd: s.accStd, sogliaA: sogliaA,
    campioni: s.n, span: s.span, flussoOk: flussoOk
  } : null;

  if (S.fase === 'acq' || S.fase === 'fade') {
    /* Durante l'acquisizione qualunque movimento annulla tutto: i campioni
       raccolti fin li' sono sporchi e mediarli darebbe un bias sbagliato,
       che poi si porta dietro tutta la sessione. */
    if (!fermo || !posaOk) {
      S.fase = 'attesa';
      S.acq = [];
      S.acqProg = 0; S.fadeProg = 0;
      S.fermoDa = 0;
      S.msg = 'La spada si e\' mossa: ricomincio l\'acquisizione';
      aggiorna(0);
      return;
    }
  }

  if (!posaOk) {
    S.fermoDa = 0;
    S.quiete = 0;
    S.fase = 'attesa';
    S.msg = 'Porta la spada in posizione';
    aggiorna(0, dettaglio);
    return;
  }

  if (!fermo) {
    S.fermoDa = 0;
    S.quiete = 0;
    S.fase = 'posa';
    avvisaPosa(S);
    S.msg = 'Posizione corretta, resta fermo...';
    aggiorna(0, dettaglio);
    return;
  }

  if (!S.fermoDa) S.fermoDa = tMs;
  var hold = P('lightsaber_calib_still_hold_ms', 2000);
  S.quiete = Math.min(1, (tMs - S.fermoDa) / hold);

  if (S.fase === 'attesa' || S.fase === 'posa') {
    S.fase = 'posa';
    avvisaPosa(S);
    S.msg = 'Posizione corretta, resta fermo...';
    if (S.quiete >= 1) {
      if (S.def.acquisizione) { S.fase = 'acq'; S.acqT0 = tMs; S.acq = []; }
      else { completaStep(p, tMs, null); return; }
    }
    aggiorna(0, dettaglio);
    return;
  }

  if (S.fase === 'acq') {
    S.acq.push(p);
    var acqMs = P('lightsaber_calib_acq_sec', 10) * 1000;
    S.acqProg = Math.min(1, (tMs - S.acqT0) / acqMs);
    S.msg = 'Acquisizione in corso, non toccare la spada';
    if (S.acqProg >= 1) { S.fase = 'fade'; S.fadeT0 = tMs; }
    aggiorna(0, dettaglio);
    return;
  }

  if (S.fase === 'fade') {
    /* Seconda barra: la lama gialla si spegne in modo progressivo. Non e'
       decorazione, e' la fase di assestamento - se la spada si muove qui, i
       campioni appena presi erano gia' sospetti e si ricomincia. */
    var fadeMs = P('lightsaber_calib_fade_sec', 5) * 1000;
    S.fadeProg = fadeMs > 0 ? Math.min(1, (tMs - S.fadeT0) / fadeMs) : 1;
    S.msg = 'Assestamento...';
    if (S.fadeProg >= 1) { completaStep(p, tMs, S.acq); return; }
    aggiorna(0, dettaglio);
    return;
  }
}

/* Angolo di imbardata rispetto alla posa dello step 2, positivo verso la
   DESTRA del giocatore. Si misura sulla direzione della lama proiettata
   sull'orizzontale, non integrando il giroscopio a mano: la fusione lo fa
   gia', con il bias sottratto e su dt uniforme. */
function yawRispettoAFront() {
  var rif = st.risultati._qFront;
  if (!rif) return null;
  var bl = asseLama();
  var qOra = F.qBW ? F.qBW() : null;
  if (!qOra) return null;

  var now = F.qRot(qOra, bl);
  var was = F.qRot(rif, bl);
  var nH = F.vNorm(F.v3(now.x, now.y, 0));
  var wH = F.vNorm(F.v3(was.x, was.y, 0));
  if (F.vLen(nH) < 1e-3 || F.vLen(wH) < 1e-3) return null;
  var right = F.vCross(wH, F.v3(0, 0, 1));
  return Math.atan2(F.vDot(nH, right), F.vDot(nH, wH)) * 180 / Math.PI;
}

function aggiorna(_, dettaglio) {
  var S = st.step;
  /* Aiuto testuale se lo step non si completa: non blocca niente, dice solo
     cosa sta mancando delle tre condizioni. */
  var timeout = P('lightsaber_calib_hint_timeout_sec', 60) * 1000;
  if (S.t0 && (ultimoTMs - S.t0) > timeout) {
    if (!S.posaOk) {
      S.hint = S.def.id === 'right'
        ? 'Ruota di piu\' verso destra, tenendo la lama orizzontale'
        : 'La posa non e\' ancora dentro tolleranza: guarda il disegno';
    } else if (S.misura && !S.misura.flussoOk) {
      S.hint = 'I pacchetti non arrivano con regolarita\' (' +
               Math.round(S.misura.span) + ' ms di dati su ' +
               P('lightsaber_calib_still_window_ms', 500) + '): non e\' la ' +
               'spada che si muove, e\' la connessione. Avvicinati al telefono.';
    } else if (S.misura) {
      /* "Tieni la spada piu' ferma" davanti a una spada che e' gia' ferma e'
         un consiglio inutile e pure irritante. Si dice invece QUALE soglia
         non passa e di quanto: quasi sempre non e' l'utente che si muove, e'
         la soglia che e' troppo stretta per questo sensore. */
      var m = S.misura;
      if (m.gyroStd >= m.sogliaG) {
        S.hint = 'Il giroscopio oscilla di ' + m.gyroStd.toFixed(2) + ' dps, la soglia e\' ' +
                 m.sogliaG + '. Se la spada e\' davvero ferma, alza ' +
                 (S.def.terra ? 'lightsaber_calib_still_ground_gyro_dps' : 'lightsaber_calib_still_hand_gyro_dps') +
                 ' nella GUI.';
      } else if (m.accStd >= m.sogliaA) {
        S.hint = 'L\'accelerometro oscilla di ' + m.accStd.toFixed(4) + ' g, la soglia e\' ' +
                 m.sogliaA + '. Se la lama e\' accesa e il suono e\' attivo, la ' +
                 'vibrazione dell\'altoparlante basta: spegnila e riprova.';
      } else {
        S.hint = 'Tieni la spada piu\' ferma ancora per qualche secondo';
      }
    } else {
      S.hint = 'Pochi campioni: controlla che lo stream IMU stia arrivando';
    }
  }
  S.dettaglio = dettaglio || '';
  impostaLuce(S, modoLuce(S), false);
  if (hooks.update) hooks.update(S);
}

function completaStep(p, tMs, campioni) {
  var S = st.step;
  S.fase = 'ok';
  S.msg = 'OK';
  S.quiete = 1;
  impostaLuce(S, 'flash', true);
  raccogli(S.def.id, p, campioni);

  if (P('lightsaber_calib_haptic', 1) === 1 && navigator.vibrate) {
    try { navigator.vibrate(60); } catch (e) {}
  }
  if (hooks.update) hooks.update(S);
  if (hooks.stepOk) hooks.stepOk(S.def, st.risultati);

  var attesa = P('lightsaber_calib_advance_delay_ms', 500);
  setTimeout(function () {
    if (!inCorso()) return;
    st.i++;
    if (st.i >= st.passi.length) finisci();
    else entraStep();
  }, attesa);
}

/* --- raccolta dei dati per step ------------------------------------------ */
function media(campioni, campo) {
  var s = 0;
  for (var i = 0; i < campioni.length; i++) s += campioni[i][campo];
  return campioni.length ? s / campioni.length : 0;
}

/* Media dell'accelerazione sulla finestra di quiete, non il singolo campione
   dell'istante in cui lo step si e' chiuso. La posa e' stata convalidata
   proprio perche' la deviazione standard era bassa per tutta la finestra:
   la media di quei campioni c'e' gia' e costa zero, mentre un campione solo
   si porta dietro tutto il rumore dell'IMU. Se la finestra non e' ancora
   piena (non dovrebbe succedere, la quiete la richiede) si ripiega sul
   campione. */
function mediaAccel(p) {
  var s = still.stats();
  if (!s) return { x: p.ax, y: p.ay, z: p.az };
  return { x: s.axMean, y: s.ayMean, z: s.azMean };
}

function raccogli(id, p, campioni) {
  var R = st.risultati;

  if (id === 'ground') {
    /* Il bias e' la media del giroscopio con la spada immobile: a spada ferma
       la velocita' angolare vera e' zero, quindi quello che si legge e'
       tutto bias. */
    R.gyroBias = { x: media(campioni, 'gx'), y: media(campioni, 'gy'), z: media(campioni, 'gz') };
    R.gravRef  = { x: media(campioni, 'ax'), y: media(campioni, 'ay'), z: media(campioni, 'az') };
    var s = still.stats();
    R.rumore = s ? { gyroStd: s.gyroStd, accStd: s.accStd, campioni: campioni.length } : null;
    /* Da qui in poi la fusione lavora col bias giusto. */
    F.applicaCalibrazione({ gyroBias: R.gyroBias });
    F.reset();
  }

  if (id === 'front') {
    /* In questa posa la lama e' orizzontale, quindi la verticale e'
       perpendicolare alla lama: la direzione che l'accelerometro misura E'
       l'asse "alto della presa" nel frame del sensore. E' il riferimento che
       serve al re-zero finale, dove la lama verticale non dice piu' dove
       guarda il giocatore. */
    R.gripUpB = mediaAccel(p);
    var q = F.qBW();
    R._qFront = { w: q.w, x: q.x, y: q.y, z: q.z };
  }

  if (id === 'right') {
    R.yawMisurato = yawRispettoAFront();
    /* Segno opposto: la convenzione degli assi e' specchiata rispetto a
       quella attesa (mano destra/sinistra, montaggio del sensore). Lo step si
       accetta lo stesso, come da specifica, ma resta scritto nel debug. */
    if (R.yawInvertito) {
      console.warn('[sb-calib] rotazione a ore 3 di segno opposto (' +
                   (R.yawMisurato || 0).toFixed(0) + ' gradi): convenzione assi specchiata');
    }
  }

  if (id === 'up') {
    /* Con la lama verticale la gravita' misurata E' parallela alla lama:
       questa e' la misura DIRETTA dell'asse della lama nel frame del
       sensore, e quindi del disallineamento di montaggio rispetto al +Y
       nominale. */
    var m = mediaAccel(p);
    R.bladeB = F.vNorm(F.v3(m.x, m.y, m.z));

    /* Controllo incrociato con lo step 1: li' la lama era orizzontale, cioe'
       perpendicolare alla gravita'. Il prodotto scalare deve essere ~0; se
       non lo e', una delle due pose non era quella richiesta. */
    if (R.gravRef) {
      var g1 = F.vNorm(F.v3(R.gravRef.x, R.gravRef.y, R.gravRef.z));
      var cos = Math.abs(F.vDot(R.bladeB, g1));
      R.scartoStep1Deg = 90 - Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
    }
    /* Disallineamento rispetto al +Y nominale: e' il numero che dice quanto
       il sensore e' storto sul PCB. */
    R.disallineamentoDeg = Math.acos(Math.max(-1, Math.min(1, R.bladeB.y))) * 180 / Math.PI;
  }
}

function finisci() {
  var R = st.risultati;

  /* L'avanti provvisorio si calcola ORA, con l'asse lama definitivo dello
     step 4 applicato al quaternione salvato allo step 2. Farlo allo step 2
     avrebbe usato l'asse nominale. Resta comunque provvisorio: senza
     magnetometro lo yaw deriva, ed e' il re-zero di fine countdown a fissare
     l'avanti buono. */
  if (R._qFront && R.bladeB) {
    var b = F.qRot(R._qFront, R.bladeB);
    var h = F.vNorm(F.v3(b.x, b.y, 0));
    if (F.vLen(h) > 1e-3) R.fwdW = { x: h.x, y: h.y, z: 0 };
  }
  delete R._qFront;

  R.versione = SCHEMA_VERSIONE;
  R.data = new Date().toISOString();

  st.finito = true;
  F.applicaCalibrazione(R);
  if (hooks.fine) hooks.fine(R);
}

/* --- salvataggio per device ----------------------------------------------
   La chiave e' l'id di Web Bluetooth, che e' stabile per origine: la stessa
   spada aperta dallo stesso indirizzo ritrova la sua calibrazione. Non e'
   pero' stabile fra origini diverse (http vs https, IP diverso), ed e' il
   motivo del fallback sul nome. Il prefisso saberble. tiene separate queste
   chiavi da qualunque cosa il Trainer possa volere in futuro. */
function chiaviDevice(device) {
  var k = [];
  if (device && device.id) k.push(STORAGE_PREFIX + device.id);
  if (device && device.name) k.push(STORAGE_PREFIX + 'name:' + device.name);
  return k;
}

function carica(device) {
  var ks = chiaviDevice(device);
  for (var i = 0; i < ks.length; i++) {
    try {
      var raw = localStorage.getItem(ks[i]);
      if (!raw) continue;
      var o = JSON.parse(raw);
      if (!o || o.versione !== SCHEMA_VERSIONE) continue;
      if (!o.bladeB || !o.gripUpB || !o.gyroBias) continue;
      return o;
    } catch (e) { /* localStorage puo' essere negato (navigazione privata) */ }
  }
  return null;
}

function salva(device, cal) {
  var ks = chiaviDevice(device);
  cal.device = (device && device.name) || '';
  var raw = JSON.stringify(cal);
  ks.forEach(function (k) {
    try { localStorage.setItem(k, raw); } catch (e) {
      console.warn('[sb-calib] salvataggio non riuscito: ' + e);
    }
  });
}

function setTempo(tMs) { ultimoTMs = tMs; }

NS._calib = {
  SCHEMA_VERSIONE: SCHEMA_VERSIONE,
  STEP: STEP,
  passiAttivi: passiAttivi,
  start: start,
  annulla: annulla,
  inCorso: inCorso,
  push: function (p, tMs) { setTempo(tMs); push(p, tMs); },
  carica: carica,
  salva: salva,
  stato: function () { return st; }
};

})();
