/* ==========================================================================
   thermal.js - prova termica: bias del giroscopio in funzione della
   temperatura del chip.

   Si fa prima della calibrazione, se lightsaber_thermal_test=1. La spada
   resta appoggiata ferma a terra per lightsaber_thermal_test_min minuti; a
   ogni finestra di FINESTRA_MS si prende la media del giroscopio (con la
   spada ferma, la media E' il bias residuo) insieme all'ultima temperatura
   letta con 'temp'. Una finestra in cui la spada si e' mossa si scarta: la
   media li' conterrebbe il movimento.

   Alla fine, per ogni asse, retta ai minimi quadrati bias = a + k*T: k in
   dps/grado e' il numero che serve a compensare la deriva con la
   temperatura. Con meno di MIN_DT gradi di escursione la retta non si
   calcola: una pendenza stimata su mezzo grado e' rumore.

   Qui solo la logica. A mandare 'temp' e a disegnare ci pensano api.js e
   ui.js, come per la calibrazione.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};
var C = NS._config;

var FINESTRA_MS = 5000;     /* il firmware aggiorna la temperatura ogni 5 s */
var MIN_PKT_FINESTRA = 200; /* sotto (su ~500 attesi) lo stream ha buchi */
var MIN_DT = 0.5;           /* gradi di escursione per stimare la pendenza */
var UI_MS = 250;            /* aggiornamento della schermata */

function P(k, def) { var c = C.cfg(); return (c && c[k] !== undefined) ? c[k] : def; }

var st = null, hooks = {};

function nuovaFinestra(t) {
  return { t0: t, n: 0, sx: 0, sy: 0, sz: 0, qx: 0, qy: 0, qz: 0, sa: 0, qa: 0 };
}

function start(h) {
  hooks = h || {};
  var ora = performance.now();
  var prep = P('lightsaber_calib_ground_prep_sec', 8) * 1000;
  st = {
    t0: ora,
    prepFine: ora + prep,
    durataMs: P('lightsaber_thermal_test_min', 12) * 60000,
    fine: 0,
    fin: nuovaFinestra(ora),
    campioni: [], scartati: 0,
    temperatura: null,
    fase: 'prep',
    ultima: null,           /* esito dell'ultima finestra, per la schermata */
    finito: false, motivo: '',
    uiT: 0
  };
  st.fine = st.prepFine + st.durataMs;
  notifica(true);
  return st;
}

function setTemperatura(c) { if (st) st.temperatura = c; }

function push(p) {
  if (!st || st.finito) return;
  var ora = performance.now();

  /* Il tempo per appoggiarla: finche' dura non si misura niente. */
  if (ora < st.prepFine) { st.fase = 'prep'; notifica(false); return; }
  if (st.fase === 'prep') { st.fase = 'misura'; st.fin = nuovaFinestra(ora); }

  var w = st.fin;
  var a = Math.sqrt(p.ax * p.ax + p.ay * p.ay + p.az * p.az);
  w.n++;
  w.sx += p.gx; w.sy += p.gy; w.sz += p.gz;
  w.qx += p.gx * p.gx; w.qy += p.gy * p.gy; w.qz += p.gz * p.gz;
  w.sa += a; w.qa += a * a;

  if (ora - w.t0 >= FINESTRA_MS) chiudiFinestra(ora);
  if (ora >= st.fine) { termina('tempo'); return; }
  notifica(false);
}

function std(s, q, n) { var m = s / n; return Math.sqrt(Math.max(0, q / n - m * m)); }

function chiudiFinestra(ora) {
  var w = st.fin, n = w.n;
  var esito = { ferma: false, motivo: '' };
  if (n < MIN_PKT_FINESTRA) {
    esito.motivo = 'pochi pacchetti (' + n + ')';
  } else {
    var gStd = Math.max(std(w.sx, w.qx, n), std(w.sy, w.qy, n), std(w.sz, w.qz, n));
    var aStd = std(w.sa, w.qa, n);
    var sogliaG = P('lightsaber_calib_still_ground_gyro_dps', 2);
    var sogliaA = P('lightsaber_calib_still_ground_acc_g', 0.02);
    esito.gStd = gStd; esito.aStd = aStd;
    if (gStd >= sogliaG || aStd >= sogliaA) esito.motivo = 'spada mossa';
    else if (st.temperatura === null) esito.motivo = 'temperatura non ancora letta';
    else {
      esito.ferma = true;
      var c = {
        s: +((ora - st.prepFine) / 1000).toFixed(1),
        T: st.temperatura,
        gx: +(w.sx / n).toFixed(4), gy: +(w.sy / n).toFixed(4), gz: +(w.sz / n).toFixed(4),
        n: n
      };
      st.campioni.push(c);
      esito.campione = c;
    }
  }
  if (!esito.ferma) st.scartati++;
  st.ultima = esito;
  st.fin = nuovaFinestra(ora);
  if (hooks.finestra) hooks.finestra(esito);
}

/* Retta ai minimi quadrati y = a + k*x. */
function retta(xs, ys) {
  var n = xs.length, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (var i = 0; i < n; i++) {
    sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; syy += ys[i] * ys[i];
  }
  var den = n * sxx - sx * sx;
  if (n < 3 || Math.abs(den) < 1e-9) return null;
  var k = (n * sxy - sx * sy) / den;
  var a = (sy - k * sx) / n;
  var dy = n * syy - sy * sy;
  var r2 = dy > 1e-12 ? Math.pow(n * sxy - sx * sy, 2) / (den * dy) : 0;
  return { a: a, k: k, r2: r2 };
}

function analizza(cs) {
  var out = { n: cs.length, Tmin: null, Tmax: null, assi: {} };
  if (!cs.length) return out;
  var Ts = cs.map(function (c) { return c.T; });
  out.Tmin = Math.min.apply(null, Ts);
  out.Tmax = Math.max.apply(null, Ts);
  ['gx', 'gy', 'gz'].forEach(function (k) {
    var ys = cs.map(function (c) { return c[k]; });
    var r = (out.Tmax - out.Tmin) >= MIN_DT ? retta(Ts, ys) : null;
    out.assi[k] = {
      media: ys.reduce(function (s, y) { return s + y; }, 0) / ys.length,
      primo: ys[0], ultimo: ys[ys.length - 1],
      k: r ? r.k : null,                 /* dps per grado */
      a: r ? r.a : null,
      r2: r ? r.r2 : null
    };
  });
  out.escursioneTroppoPiccola = (out.Tmax - out.Tmin) < MIN_DT;
  return out;
}

function termina(motivo) {
  if (!st || st.finito) return;
  st.finito = true;
  st.motivo = motivo;
  var ris = {
    data: new Date().toISOString(),
    motivo: motivo,
    durata_s: +((performance.now() - st.prepFine) / 1000).toFixed(0),
    campioni: st.campioni,
    scartati: st.scartati,
    analisi: analizza(st.campioni)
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

/* I campioni come CSV, per analizzarli fuori (foglio di calcolo). */
function csv(ris) {
  var righe = ['s,T_C,gx_dps,gy_dps,gz_dps,pacchetti'];
  ris.campioni.forEach(function (c) {
    righe.push([c.s, c.T, c.gx, c.gy, c.gz, c.n].join(','));
  });
  return righe.join('\n') + '\n';
}

NS._termica = {
  FINESTRA_MS: FINESTRA_MS,
  start: start,
  push: push,
  setTemperatura: setTemperatura,
  termina: function () { termina('utente'); },
  /* Spada scollegata: si butta tutto, senza passare alla calibrazione. */
  annulla: function () { st = null; },
  inCorso: function () { return !!st && !st.finito; },
  stato: function () { return st; },
  analizza: analizza,
  csv: csv
};

})();
