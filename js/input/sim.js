/* ==========================================================================
   sim.js - simulazione di telefono e spada senza hardware.

   Due cose:
   1. comandi manuali (PC): trascina = testa, Maiusc+trascina o tasto destro
      = spada, WASD = spostarsi nella stanza, Q/E = rollio della spada;
   2. GESTI programmati (giro di 360 gradi, fendente, otto, ...): funzioni
      del tempo del fotogramma, non di timer - cosi' girano uguali anche a
      scheda nascosta e ripetono sempre lo stesso identico movimento.

   Scrive solo in testa.sim e spada.sim: da li' in poi il percorso e' quello
   dei sensori veri (modello del braccio, registrazione, rete).
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

function liscio(u) { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); }
function tratto(u, a, b) { return liscio((u - a) / (b - a)); }

function Sim(testa, spada) {
  var S = this;
  var th = testa.sim, sp = spada.sim;
  var att = null, coda = [];
  S.onEvento = null;

  var GESTI = {
    /* il giocatore gira su se stesso: testa e spada insieme */
    giro360: { sec: 8, fn: function (u, b) {
      var a = 360 * liscio(u);
      th.yaw = b.yaw + a; sp.az = b.az + a;
    } },
    /* solo la testa: destra, sinistra, su, giu' */
    sguardo: { sec: 6, fn: function (u, b) {
      th.yaw = b.yaw + 70 * Math.sin(u * 2 * Math.PI);
      th.pitch = 30 * Math.sin(u * 4 * Math.PI);
    } },
    /* carica in alto a sinistra, taglio diagonale verso il basso a destra */
    fendente: { sec: 1.1, fn: function (u, b) {
      var c = tratto(u, 0, 0.4), t = tratto(u, 0.45, 0.62), r = tratto(u, 0.75, 1);
      sp.az = b.az + (-45 * c) + 95 * t - 50 * r;
      sp.el = b.el + (70 - b.el) * c - 110 * t + (b.el + 40) * r;
      sp.roll = b.roll + 60 * t - 60 * r;
    } },
    /* fendente orizzontale da destra a sinistra */
    traverso: { sec: 1.0, fn: function (u, b) {
      var c = tratto(u, 0, 0.4), t = tratto(u, 0.45, 0.6), r = tratto(u, 0.75, 1);
      sp.az = b.az + 70 * c - 140 * t + 70 * r;
      sp.el = b.el + (5 - b.el) * c + (b.el - 5) * r;
    } },
    /* un otto davanti al corpo */
    otto: { sec: 4, fn: function (u, b) {
      var k = liscio(Math.min(u, 1 - u) * 8);
      sp.az = b.az + k * 50 * Math.sin(u * 4 * Math.PI);
      sp.el = b.el + k * 30 * Math.sin(u * 8 * Math.PI);
    } },
    /* quattro guardie tenute ferme: alta, bassa, sinistra, destra */
    guardie: { sec: 6, fn: function (u, b) {
      var pose = [[0, 80], [0, -30], [-60, 30], [60, 30], [b.az, b.el]];
      var x = u * 4, i = Math.min(3, Math.floor(x)), f = tratto(x - i, 0, 0.35);
      var da = i === 0 ? [b.az, b.el] : pose[i - 1], a = u > 0.97 ? pose[4] : pose[i];
      sp.az = da[0] + (a[0] - da[0]) * f; sp.el = da[1] + (a[1] - da[1]) * f;
    } }
  };
  S.gesti = Object.keys(GESTI).concat(['demo']);

  S.avvia = function (nome) {
    if (nome === 'demo') { coda = ['sguardo', 'fendente', 'traverso', 'otto', 'guardie', 'giro360']; att = null; return true; }
    if (!GESTI[nome]) return false;
    coda.push(nome);
    return true;
  };
  S.ferma = function () { coda = []; att = null; };
  S.attivo = function () { return att ? att.nome : null; };

  S.aggiorna = function (nowMs) {
    if (!att) {
      if (!coda.length) return;
      var nome = coda.shift();
      att = { nome: nome, t0: nowMs, g: GESTI[nome],
              b: { yaw: th.yaw, pitch: th.pitch, az: sp.az, el: sp.el, roll: sp.roll } };
      if (S.onEvento) S.onEvento('sim_gesto', { gesto: nome });
    }
    var u = (nowMs - att.t0) / (att.g.sec * 1000);
    att.g.fn(Math.min(1, u), att.b);
    if (u >= 1) {
      /* gli angoli restano continui (un giro lascia yaw a +360): si riportano
         in (-180,180] solo a gesto finito, quando non c'e' niente da interpolare */
      th.yaw = ((th.yaw + 180) % 360 + 360) % 360 - 180;
      sp.az = ((sp.az + 180) % 360 + 360) % 360 - 180;
      th.pitch = 0;
      att = null;
    }
  };

  /* --- comandi manuali ------------------------------------------------------ */
  var tasti = {};
  S.comandi = function (el) {
    var giu = false, cosa = 'testa', px = 0, py = 0;
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    el.addEventListener('pointerdown', function (e) {
      giu = true; px = e.clientX; py = e.clientY;
      cosa = (e.button === 2 || e.shiftKey) ? 'spada' : 'testa';
      if (el.setPointerCapture) try { el.setPointerCapture(e.pointerId); } catch (x) {}
    });
    el.addEventListener('pointermove', function (e) {
      if (!giu) return;
      var dx = e.clientX - px, dy = e.clientY - py; px = e.clientX; py = e.clientY;
      if (cosa === 'testa') {
        th.yaw -= dx * 0.25;                          /* si trascina il mondo, come nelle mappe */
        th.pitch = Math.max(-89, Math.min(89, th.pitch + dy * 0.25));
      } else {
        sp.az += dx * 0.4;
        sp.el = Math.max(-89, Math.min(89, sp.el - dy * 0.4));
      }
    });
    var su = function () { giu = false; };
    el.addEventListener('pointerup', su); el.addEventListener('pointercancel', su);
    window.addEventListener('keydown', function (e) { if (!e.target.closest || !e.target.closest('input,select,textarea')) tasti[e.code] = true; });
    window.addEventListener('keyup', function (e) { tasti[e.code] = false; });
    window.addEventListener('blur', function () { tasti = {}; });
  };

  /* tasti tenuti premuti: va chiamata a ogni fotogramma */
  S.tastiera = function (dt) {
    var v = 1.6 * dt, a = th.yaw * Math.PI / 180, av = 0, lat = 0;
    if (tasti.KeyW) av += v; if (tasti.KeyS) av -= v;
    if (tasti.KeyD) lat += v; if (tasti.KeyA) lat -= v;
    if (av || lat) { th.x += Math.sin(a) * av + Math.cos(a) * lat; th.z += -Math.cos(a) * av + Math.sin(a) * lat; }
    if (tasti.ArrowLeft) th.yaw -= 90 * dt; if (tasti.ArrowRight) th.yaw += 90 * dt;
    if (tasti.ArrowUp) th.pitch = Math.min(89, th.pitch + 60 * dt);
    if (tasti.ArrowDown) th.pitch = Math.max(-89, th.pitch - 60 * dt);
    if (tasti.KeyJ) sp.az -= 150 * dt; if (tasti.KeyL) sp.az += 150 * dt;
    if (tasti.KeyI) sp.el = Math.min(89, sp.el + 150 * dt);
    if (tasti.KeyK) sp.el = Math.max(-89, sp.el - 150 * dt);
    if (tasti.KeyQ) sp.roll -= 180 * dt; if (tasti.KeyE) sp.roll += 180 * dt;
  };
}

VT.Sim = Sim;
})();
