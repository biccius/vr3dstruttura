/* ==========================================================================
   world.js - il DOCUMENTO MONDO.
   Tutto quello che si puo' cambiare dal vivo (stanza, spada, giocatore,
   vista, oggetti) sta in un solo oggetto JSON. Una modifica e' una PATCH
   { p: 'room.floor', v: '#ffffff' }: la stessa patch viene applicata sul
   telefono, spedita agli spettatori e scritta nel log. Nessun altro stato
   di configurazione esiste fuori da qui.
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

function predefinito() {
  return {
    v: 1,
    room: {
      preset: 'struttura',
      w: 14, d: 14, h: 4.5,       /* metri; con walls=0 conta solo per la griglia */
      walls: 0,                   /* 0 = vuoto infinito, 1 = pareti e soffitto */
      floor: '#ffffff', wall: '#f4f6f8', sky: '#ffffff',
      grid: 1, gridColor: '#c4ced8', gridStep: 1,
      fog: 0.045,                 /* densita' della nebbia verso il colore del cielo */
      horizon: 1                  /* linea d'orizzonte sfumata (aiuta a non perdersi nel bianco) */
    },
    saber: {
      on: 1,
      style: 'classica',          /* classica | katana | doppia */
      blade: '#18b9ff',
      len: 0.86, radius: 0.012,   /* metri */
      glow: 1,
      hilt: '#2c3036', hiltLen: 0.26,
      trail: 1, trailMs: 140, trailMinMps: 4,
      shadow: 1                   /* ombra a terra: nel bianco e' l'unico indizio di profondita' */
    },
    player: {
      eye: 1.62,                  /* altezza degli occhi dal pavimento */
      x: 0, z: 0,                 /* posizione nella stanza */
      hand: 1,                    /* 1 = destra, -1 = sinistra */
      shoulderX: 0.19, shoulderY: -0.24,   /* spalla rispetto agli occhi */
      upperArm: 0.30, forearm: 0.26,       /* lunghezza di braccio e avambraccio */
      wristFlex: 60, wristExt: 50, /* gradi: flessione (verso il palmo) ed estensione del polso */
      wristRad: 18, wristUln: 32,  /* gradi: deviazione verso il pollice e verso il mignolo */
      armFollow: 0.45,            /* 0..1: quanto l'avambraccio segue comunque la spada */
      bodyFollow: 35,             /* gradi: oltre, il busto si gira dietro alla testa */
      hands: 1,                   /* 1 = si vedono mano e braccio, 0 = solo la spada nello spazio */
      body: 1,                    /* 1 = spalle e petto a cui il braccio e' attaccato (con hands 1) */
      skin: '#d6a07c', sleeve: '#2b3038',
      recenter: 1, recenterSec: 3 /* lama tenuta in avanti per N secondi = riallinea la spada allo sguardo */
    },
    view: {
      /* stereo come in vr3dtrainer/vr3dsaber (vr_distance_px=70,
         stereo_shift_px=-109, fov_deg=104), che col cardboard funzionano.
         ipd = PROFONDITA' (distanza fra le camere, 0.064 = vr_distance_px 70);
         shift = ALLINEAMENTO a schermo, negativo avvicina le due immagini:
         separazione dei centri = larghezza/2 + shift (la mostra l'hud). */
      fov: 104, stereo: 1, ipd: 0.064, shift: -109, swap: 0, sv: 2,
      barrel: 0, k1: 0.22, k2: 0.24,
      prMax: 1.5, prMin: 0.75, adaptive: 1, fpsMin: 45
    },
    debug: {
      axes: 0,                    /* terne di riferimento su mano e stanza */
      trace: 0, traceSec: 2,      /* traccia della punta */
      marks: 1                    /* croce a terra sotto il giocatore, tacche orarie */
    },
    /* allenamento (js/game/ludo.js): si comanda tutto con la spada */
    game: {
      on: 1,                      /* 1 = menu dell'allenamento, 0 = stanza libera */
      holdSec: 10,                /* secondi di spada bassa per uscire / finire */
      rollDeg: 140,               /* gradi di giro sull'asse per accendere la lama */
      dist: 1.05,                 /* m: distanza di bersagli e avversario */
      minVel: 1.6,                /* m/s della punta perche' un colpo conti */
      guida: 1,                   /* 1 = lama-guida azzurra nelle parate */
      suoni: 1
    },
    objs: []                      /* { id, type, x, y, z, sx, sy, sz, ry, color } */
  };
}

/* Gli ambienti pronti: cambiano solo le chiavi elencate. */
var PRESET = {
  struttura: { walls: 0, floor: '#ffffff', wall: '#f4f6f8', sky: '#ffffff', grid: 1, gridColor: '#c4ced8', fog: 0.045, horizon: 1 },
  bianco:    { walls: 0, floor: '#ffffff', wall: '#ffffff', sky: '#ffffff', grid: 0, gridColor: '#c4ced8', fog: 0.06,  horizon: 1 },
  griglia:   { walls: 0, floor: '#05080d', wall: '#0a1018', sky: '#02040a', grid: 1, gridColor: '#19d3ff', fog: 0.05,  horizon: 0 },
  sala:      { walls: 1, floor: '#d9dde2', wall: '#eef1f4', sky: '#ffffff', grid: 1, gridColor: '#aab4be', fog: 0,     horizon: 0 },
  dojo:      { walls: 1, floor: '#8a5a33', wall: '#e8dcc4', sky: '#f3ead8', grid: 1, gridColor: '#6d4424', fog: 0,     horizon: 0 },
  notte:     { walls: 1, floor: '#14171c', wall: '#1d222a', sky: '#07090c', grid: 1, gridColor: '#3a4756', fog: 0.02,  horizon: 0 }
};

var TIPI_OGGETTO = ['cubo', 'colonna', 'sfera', 'pannello', 'bersaglio'];

/* Lo schema che disegna il pannello dell'editor: [percorso, etichetta, tipo, ...]
   tipo: n (numero: min,max,passo) | c (colore) | b (0/1) | s (scelta: valori) */
var SCHEMA = [
  ['Stanza', [
    ['room.preset', 'ambiente', 's', Object.keys(PRESET)],
    ['room.walls', 'pareti', 'b'],
    ['room.w', 'larghezza m', 'n', 3, 40, 0.5],
    ['room.d', 'profondita\' m', 'n', 3, 40, 0.5],
    ['room.h', 'altezza m', 'n', 2.2, 12, 0.1],
    ['room.floor', 'pavimento', 'c'],
    ['room.wall', 'pareti', 'c'],
    ['room.sky', 'cielo', 'c'],
    ['room.grid', 'griglia', 'b'],
    ['room.gridColor', 'colore griglia', 'c'],
    ['room.gridStep', 'passo griglia m', 'n', 0.25, 4, 0.25],
    ['room.fog', 'nebbia', 'n', 0, 0.2, 0.005],
    ['room.horizon', 'orizzonte', 'b']
  ]],
  ['Spada', [
    ['saber.on', 'lama accesa', 'b'],
    ['saber.style', 'forma', 's', ['classica', 'katana', 'doppia']],
    ['saber.blade', 'colore lama', 'c'],
    ['saber.len', 'lunghezza lama m', 'n', 0.3, 1.6, 0.01],
    ['saber.radius', 'raggio lama m', 'n', 0.004, 0.04, 0.001],
    ['saber.glow', 'bagliore', 'n', 0, 2, 0.05],
    ['saber.hilt', 'colore manico', 'c'],
    ['saber.hiltLen', 'lunghezza manico m', 'n', 0.12, 0.6, 0.01],
    ['saber.trail', 'scia', 'b'],
    ['saber.trailMs', 'durata scia ms', 'n', 40, 600, 10],
    ['saber.trailMinMps', 'scia da m/s', 'n', 0, 20, 0.5],
    ['saber.shadow', 'ombra a terra', 'b']
  ]],
  ['Giocatore', [
    ['player.eye', 'altezza occhi m', 'n', 0.8, 2.2, 0.01],
    ['player.x', 'posizione X m', 'n', -15, 15, 0.1],
    ['player.z', 'posizione Z m', 'n', -15, 15, 0.1],
    ['player.hand', 'mano', 's', [1, -1], ['destra', 'sinistra']],
    ['player.shoulderX', 'spalla di lato m', 'n', 0, 0.4, 0.01],
    ['player.shoulderY', 'spalla in basso m', 'n', -0.6, 0, 0.01],
    ['player.upperArm', 'braccio m', 'n', 0.2, 0.45, 0.01],
    ['player.forearm', 'avambraccio m', 'n', 0.18, 0.4, 0.01],
    ['player.wristFlex', 'polso flessione', 'n', 0, 85, 1],
    ['player.wristExt', 'polso estensione', 'n', 0, 75, 1],
    ['player.wristRad', 'polso verso pollice', 'n', 0, 35, 1],
    ['player.wristUln', 'polso verso mignolo', 'n', 0, 50, 1],
    ['player.armFollow', 'braccio segue spada', 'n', 0, 1, 0.05],
    ['player.bodyFollow', 'busto segue oltre gradi', 'n', 0, 120, 1],
    ['player.hands', 'mostra mano e braccio', 'b'],
    ['player.body', 'mostra spalle e petto', 'b'],
    ['player.skin', 'colore mano', 'c'],
    ['player.sleeve', 'colore manica', 'c'],
    ['player.recenter', 'riallinea a lama avanti', 'b'],
    ['player.recenterSec', 'tenuta per riallineare s', 'n', 0.5, 10, 0.5]
  ]],
  ['Vista (telefono)', [
    ['view.fov', 'campo visivo', 'n', 50, 120, 1],
    ['view.stereo', 'stereo', 'b'],
    ['view.ipd', 'profondita\' 3D (camere) m', 'n', 0, 0.12, 0.001],
    ['view.shift', 'avvicina(-)/allontana(+) px', 'n', -600, 300, 1],
    ['view.swap', 'scambia occhi', 'b'],
    ['view.barrel', 'correzione lenti', 'b'],
    ['view.k1', 'lenti k1', 'n', 0, 0.6, 0.01],
    ['view.k2', 'lenti k2', 'n', 0, 0.6, 0.01],
    ['view.prMax', 'risoluzione max', 'n', 0.5, 3, 0.125],
    ['view.prMin', 'risoluzione min', 'n', 0.5, 2, 0.125],
    ['view.adaptive', 'risoluzione adattiva', 'b'],
    ['view.fpsMin', 'fps minimi', 'n', 20, 90, 1]
  ]],
  ['Allenamento', [
    ['game.on', 'allenamento attivo', 'b'],
    ['game.holdSec', 'spada bassa per uscire s', 'n', 2, 20, 1],
    ['game.rollDeg', 'giro per accendere gradi', 'n', 60, 360, 10],
    ['game.dist', 'distanza bersagli m', 'n', 0.7, 1.6, 0.05],
    ['game.minVel', 'velocita\' minima colpo m/s', 'n', 0.5, 6, 0.1],
    ['game.guida', 'lama-guida nelle parate', 'b'],
    ['game.suoni', 'suoni', 'b']
  ]],
  ['Debug', [
    ['debug.axes', 'terne di riferimento', 'b'],
    ['debug.trace', 'traccia della punta', 'b'],
    ['debug.traceSec', 'durata traccia s', 'n', 0.5, 10, 0.5],
    ['debug.marks', 'segni a terra', 'b']
  ]]
];

function leggi(doc, percorso) {
  var p = percorso.split('.'), o = doc;
  for (var i = 0; i < p.length; i++) { if (o == null) return undefined; o = o[p[i]]; }
  return o;
}

/* Applica una patch al documento. Ritorna la lista delle SEZIONI toccate
   ('room', 'saber', ...): la scena ricostruisce solo quelle. Il preset e'
   una patch come le altre, ma si porta dietro le sue chiavi. */
function scrivi(doc, percorso, valore) {
  var p = percorso.split('.');
  if (p.length === 1) {                       /* sezione intera: 'objs', 'room', oppure '' */
    doc[p[0]] = valore;
    return [p[0]];
  }
  var o = doc;
  for (var i = 0; i < p.length - 1; i++) {
    if (typeof o[p[i]] !== 'object' || o[p[i]] === null) o[p[i]] = {};
    o = o[p[i]];
  }
  o[p[p.length - 1]] = valore;
  if (percorso === 'room.preset' && PRESET[valore]) {
    var pr = PRESET[valore];
    for (var k in pr) doc.room[k] = pr[k];
  }
  return [p[0]];
}

/* Un documento letto da file o dalla rete puo' essere di una versione piu'
   vecchia o incompleto: le chiavi mancanti prendono il default. */
function completa(doc) {
  var d = predefinito();
  if (!doc || typeof doc !== 'object') return d;
  for (var s in d) {
    if (doc[s] === undefined) continue;
    if (Array.isArray(d[s])) { if (Array.isArray(doc[s])) d[s] = doc[s]; }
    else if (typeof d[s] === 'object') { for (var k in doc[s]) d[s][k] = doc[s][k]; }
    else d[s] = doc[s];
  }
  /* documenti salvati prima di sv 2 avevano shift 0 e fov 95: le due
     immagini restavano troppo lontane nel cardboard */
  if (!(doc.view && doc.view.sv >= 2)) {
    var v0 = predefinito().view;
    d.view.shift = v0.shift; d.view.fov = v0.fov; d.view.sv = v0.sv;
  }
  return d;
}

function clona(doc) { return JSON.parse(JSON.stringify(doc)); }

var contatoreId = 0;
function nuovoOggetto(tipo, x, z) {
  var base = { id: 'o' + Date.now().toString(36) + (contatoreId++), type: tipo, x: x || 0, y: 0, z: z || 0,
               sx: 0.5, sy: 0.5, sz: 0.5, ry: 0, color: '#8fa3b5' };
  if (tipo === 'colonna')   { base.sx = 0.4; base.sy = 2.4; base.sz = 0.4; }
  if (tipo === 'sfera')     { base.y = 1.3; base.sx = base.sy = base.sz = 0.3; base.color = '#ff7a3c'; }
  if (tipo === 'pannello')  { base.sx = 1.6; base.sy = 2.0; base.sz = 0.05; }
  if (tipo === 'bersaglio') { base.y = 1.4; base.sx = base.sy = 0.5; base.sz = 0.04; base.color = '#e03131'; }
  return base;
}

VT.World = {
  predefinito: predefinito, completa: completa, clona: clona,
  leggi: leggi, scrivi: scrivi,
  PRESET: PRESET, SCHEMA: SCHEMA, TIPI_OGGETTO: TIPI_OGGETTO, nuovoOggetto: nuovoOggetto
};
})();
