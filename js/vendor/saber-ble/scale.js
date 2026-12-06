/* ==========================================================================
   scale.js - test di scala del giroscopio.

   La spada, appoggiata piatta su un piano, si fa girare a mano di N giri
   completi in senso orario (visto dall'alto) e poi di N in senso antiorario,
   fermandola ogni volta esattamente dove era partita. Se il giroscopio fosse
   perfetto, l'assetto calcolato dalla spada girerebbe di N x 360 gradi: la
   differenza e' l'errore di scala, che in gioco si accumula con il movimento
   (misurato 2026-09-26: 50-70 gradi di deriva ogni ~10000 gradi di rotazione).

   Si misura sul quaternione DI BORDO grezzo (p.quat, non quello corretto
   dalla pagina): e' quello che deriva in gioco, e gli errori da correggere
   sono i suoi. Prima dei giri 5 s da fermi misurano la deriva dovuta al
   bias, che poi si toglie: su 30 s di giri a 0.4 gradi/s sarebbero 12 gradi,
   quasi l'1% di 1800, cioe' proprio l'ordine dell'errore che si cerca.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};
var F = NS._fusion, C = NS._config;

var FERMO_MS = 5000;        /* misura della deriva da fermi */
var FINE_FERMA_MS = 1500;   /* ferma cosi' a lungo = giri finiti */
var GYRO_FERMO = 5;         /* dps medi: "ferma" */
var ELEV_MAX = 25;          /* gradi: oltre, la spada non e' piatta sul piano */
var MARGINE_GIRI = 60;      /* gradi: da qui in poi una fermata chiude i giri */
var VERSO_SBAGLIATO = 60;   /* gradi nel verso opposto prima di dirlo */
var UI_MS = 150;

function P(k, def) { var c = C.cfg(); return (c && c[k] !== undefined) ? c[k] : def; }
function wrap(d) { while (d > 180) d -= 360; while (d <= -180) d += 360; return d; }

var st = null, hooks = {};

/* Yaw della lama in gradi, positivo in senso ORARIO visto dall'alto (Z del
   mondo di bordo verso l'alto: da +Y verso +X). Ed elevazione della lama. */
function yawElev(q) {
  var v = F.qRot(q, NS._protocol.BLADE_AXIS_NOMINAL);
  return { yaw: Math.atan2(v.x, v.y) * 180 / Math.PI,
           el: Math.asin(Math.max(-1, Math.min(1, v.z))) * 180 / Math.PI };
}

function start(h) {
  hooks = h || {};
  var ora = performance.now();
  st = {
    giri: P('lightsaber_gyro_scale_turns', 5),
    prepFine: ora + P('lightsaber_calib_ground_prep_sec', 8) * 1000,
    fase: 'prep',            /* prep | fermo | orario | antiorario | fine */
    acc: 0, yawPrec: null,   /* yaw srotolato (gradi, orario +) */
    fermoT0: 0, fermoA0: 0, r0: 0,   /* deriva da fermi, gradi/s */
    fase0T: 0, fase0A: 0,    /* inizio della fase di giri */
    giriFatti: 0, sbagliato: false, piatta: true,
    fermaDa: 0, gBuf: [],
    risultati: {}, msg: '', uiT: 0, finito: false
  };
  notifica(true);
  return st;
}

function gyroMedio(t, g) {
  st.gBuf.push({ t: t, g: g });
  while (st.gBuf.length && t - st.gBuf[0].t > 300) st.gBuf.shift();
  var s = 0;
  for (var i = 0; i < st.gBuf.length; i++) s += st.gBuf[i].g;
  return s / st.gBuf.length;
}

function push(p) {
  if (!st || st.finito || !NS._protocol.quatValido(p.quat)) return;
  var ora = performance.now();
  var ye = yawElev(p.quat);
  if (st.yawPrec !== null) st.acc += wrap(ye.yaw - st.yawPrec);
  st.yawPrec = ye.yaw;
  var g = gyroMedio(ora, Math.sqrt(p.gx * p.gx + p.gy * p.gy + p.gz * p.gz));
  st.piatta = Math.abs(ye.el) <= ELEV_MAX;

  if (st.fase === 'prep') {
    st.msg = 'Appoggia la spada piatta sul piano';
    if (ora >= st.prepFine) { st.fase = 'fermo'; st.fermoT0 = 0; }
  } else if (st.fase === 'fermo') {
    /* Deriva da fermi: parte appena la spada e' ferma e piatta, e riparte
       da capo se si muove. */
    if (!st.piatta || g > GYRO_FERMO) {
      st.fermoT0 = 0;
      st.msg = st.piatta ? 'Tienila ferma' : 'La spada non e\' piatta sul piano';
    } else {
      if (!st.fermoT0) { st.fermoT0 = ora; st.fermoA0 = st.acc; }
      st.msg = 'Ferma: misuro la deriva da ferma';
      if (ora - st.fermoT0 >= FERMO_MS) {
        st.r0 = (st.acc - st.fermoA0) / ((ora - st.fermoT0) / 1000);
        iniziaGiri('orario', ora);
      }
    }
  } else if (st.fase === 'orario' || st.fase === 'antiorario') {
    var verso = st.fase === 'orario' ? 1 : -1;
    var fatti = verso * (st.acc - st.fase0A);
    st.giriFatti = Math.max(0, fatti / 360);
    st.sbagliato = fatti < -VERSO_SBAGLIATO;
    if (!st.piatta) st.msg = 'Tienila piatta sul piano';
    else if (st.sbagliato) st.msg = 'Verso sbagliato: gira in senso ' + st.fase;
    else st.msg = 'Gira in senso ' + st.fase + ' e fermala dove e\' partita';
    /* Giri finiti: vicina al totale e ferma per FINE_FERMA_MS. */
    if (fatti >= st.giri * 360 - MARGINE_GIRI && g <= GYRO_FERMO) {
      if (!st.fermaDa) st.fermaDa = ora;
      if (ora - st.fermaDa >= FINE_FERMA_MS) chiudiGiri(verso, ora);
    } else {
      st.fermaDa = 0;
    }
  }
  notifica(false);
}

function iniziaGiri(fase, ora) {
  st.fase = fase;
  st.fase0T = ora;
  st.fase0A = st.acc;
  st.giriFatti = 0;
  st.fermaDa = 0;
  st.sbagliato = false;
  notifica(true);
}

function chiudiGiri(verso, ora) {
  var durata = (ora - st.fase0T) / 1000;
  /* rotazione misurata, tolta la deriva da fermi accumulata nel frattempo */
  var misurata = verso * ((st.acc - st.fase0A) - st.r0 * durata);
  var vera = st.giri * 360;
  var rapporto = misurata / vera;
  st.risultati[st.fase] = {
    misurata: +misurata.toFixed(1), vera: vera, durata_s: +durata.toFixed(1),
    rapporto: +rapporto.toFixed(4),
    errore_pct: +((rapporto - 1) * 100).toFixed(2),
    /* oltre il 10% non e' un errore di scala: giri contati male o fermata
       lontana dal punto di partenza */
    valido: Math.abs(rapporto - 1) <= 0.10
  };
  if (st.fase === 'orario') iniziaGiri('antiorario', ora);
  else termina('completo');
}

function termina(motivo) {
  if (!st || st.finito) return;
  st.finito = true;
  st.fase = 'fine';
  var r = st.risultati;
  var ris = {
    data: new Date().toISOString(), motivo: motivo, giri: st.giri,
    deriva_da_ferma_dps: +st.r0.toFixed(3),
    orario: r.orario || null, antiorario: r.antiorario || null,
    /* rapporti da applicare: solo i versi misurati e credibili */
    scala: {
      orario: (r.orario && r.orario.valido) ? r.orario.rapporto : 1,
      antiorario: (r.antiorario && r.antiorario.valido) ? r.antiorario.rapporto : 1
    }
  };
  st.risultato = ris;
  notifica(true);
  if (hooks.fine) hooks.fine(ris);
}

function notifica(forza) {
  var t = performance.now();
  if (!forza && t - st.uiT < UI_MS) return;
  st.uiT = t;
  if (hooks.update) hooks.update(st);
}

NS._scala = {
  start: start,
  push: push,
  termina: function () { termina('utente'); },
  annulla: function () { st = null; },
  inCorso: function () { return !!st && !st.finito; },
  stato: function () { return st; }
};

})();
