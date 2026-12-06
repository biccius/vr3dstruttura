/* ==========================================================================
   timeline.js - la linea del tempo della regia.

   Disegna, per la finestra di tempo visibile:
     - velocita' della punta (area, m/s)
     - velocita' angolare della spada (linea, gradi/s)
     - imbardata della testa (linea sottile, -180..180)
     - eventi (tacche in alto) e patch (rombi in basso)
     - la testina
   Clic/trascina = sposta la testina; rotella = zoom attorno al cursore;
   Maiusc+trascina = scorri. In diretta la finestra insegue la fine.
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

function Timeline(canvas, opz) {
  var T = this, ctx = canvas.getContext('2d');
  var W = 300, H = 120, dpr = 1;
  T.v0 = 0; T.v1 = 10000;          /* finestra visibile, ms */
  T.segui = true;                  /* la finestra insegue la fine della sessione */
  T.ampiezza = 20000;              /* ms mostrati quando insegue */
  var sopra = null;                /* evento sotto il mouse */

  T.misura = function () {
    var r = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(50, Math.round(r.width)); H = Math.max(40, Math.round(r.height));
    canvas.width = W * dpr; canvas.height = H * dpr;
  };

  function xDi(t) { return (t - T.v0) / (T.v1 - T.v0) * W; }
  function tDi(x) { return T.v0 + x / W * (T.v1 - T.v0); }

  T.tutto = function () {
    var s = opz.sessione();
    T.segui = false; T.v0 = s.t0; T.v1 = Math.max(s.t0 + 1000, s.t1);
  };

  /* --- mouse ---------------------------------------------------------------- */
  var giu = false, scorri = false, px = 0;
  canvas.addEventListener('pointerdown', function (e) {
    giu = true; scorri = e.shiftKey || e.button === 2; px = e.offsetX;
    try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
    if (!scorri) opz.cerca(tDi(e.offsetX));
  });
  canvas.addEventListener('pointermove', function (e) {
    if (giu) {
      if (scorri) {
        var d = (px - e.offsetX) / W * (T.v1 - T.v0); px = e.offsetX;
        T.segui = false; T.v0 += d; T.v1 += d;
      } else opz.cerca(tDi(e.offsetX));
      return;
    }
    /* evento piu' vicino al cursore, per l'etichetta */
    var s = opz.sessione(), meglio = null, dist = 7;
    for (var i = 0; i < s.eventi.length; i++) {
      var dx = Math.abs(xDi(s.eventi[i].t) - e.offsetX);
      if (dx < dist) { dist = dx; meglio = s.eventi[i]; }
    }
    for (i = 0; i < s.patch.length; i++) {
      dx = Math.abs(xDi(s.patch[i].t) - e.offsetX);
      if (dx < dist) { dist = dx; meglio = s.patch[i]; }
    }
    sopra = meglio;
  });
  var su = function () { giu = false; };
  canvas.addEventListener('pointerup', su); canvas.addEventListener('pointercancel', su);
  canvas.addEventListener('pointerleave', function () { sopra = null; });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    var k = e.deltaY > 0 ? 1.25 : 0.8, tc = tDi(e.offsetX);
    var amp = Math.max(500, Math.min(3600000, (T.v1 - T.v0) * k));
    if (T.segui) { T.ampiezza = amp; return; }
    var f = e.offsetX / W;
    T.v0 = tc - amp * f; T.v1 = tc + amp * (1 - f);
  }, { passive: false });

  /* --- disegno -------------------------------------------------------------- */
  var qA = new THREE.Quaternion(), vA = new THREE.Vector3(), eul = new THREE.Euler();
  function puntaDi(d, tot, out) {
    qA.set(d[8], d[9], d[10], d[11]);
    vA.set(0, 1, 0).applyQuaternion(qA);
    out[0] = d[12] + vA.x * tot * d[15]; out[1] = d[13] + vA.y * tot * d[15]; out[2] = d[14] + vA.z * tot * d[15];
  }
  var p0 = [0, 0, 0], p1 = [0, 0, 0];
  function vPunta(pose, i, tot) {
    if (i < 1) return 0;
    var a = pose[i - 1], b = pose[i], dt = (b[0] - a[0]) / 1000;
    if (dt <= 0 || dt > 0.25) return 0;
    puntaDi(a, tot, p0); puntaDi(b, tot, p1);
    return Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) / dt;
  }
  function yawTesta(d) {
    qA.set(d[1], d[2], d[3], d[4]);
    eul.setFromQuaternion(qA, 'YXZ');
    return -eul.y * 180 / Math.PI;
  }

  function tempo(ms) {
    var s = ms / 1000, m = Math.floor(s / 60);
    return m + ':' + (s - m * 60 < 10 ? '0' : '') + (s - m * 60).toFixed(1);
  }

  T.disegna = function (tPlay, diretta) {
    var s = opz.sessione(), pose = s.pose, tot = opz.lamaTot();
    if (T.segui) { T.v1 = Math.max(s.t1, s.t0 + 1000) + T.ampiezza * 0.03; T.v0 = T.v1 - T.ampiezza; }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d1219'; ctx.fillRect(0, 0, W, H);
    var gy0 = 16, gh = H - 34;                 /* area dei grafici */

    /* griglia del tempo */
    var amp = T.v1 - T.v0, passi = [100, 200, 500, 1000, 2000, 5000, 10000, 30000, 60000, 300000, 600000], passo = passi[passi.length - 1];
    for (var k = 0; k < passi.length; k++) if (amp / passi[k] < 14) { passo = passi[k]; break; }
    ctx.font = '10px ui-monospace,Consolas,monospace'; ctx.textBaseline = 'top';
    for (var tt = Math.ceil(T.v0 / passo) * passo; tt < T.v1; tt += passo) {
      var gx = Math.round(xDi(tt)) + 0.5;
      ctx.strokeStyle = '#1a2330'; ctx.beginPath(); ctx.moveTo(gx, gy0); ctx.lineTo(gx, H - 14); ctx.stroke();
      ctx.fillStyle = '#5c6c7e'; ctx.fillText(tempo(tt - s.t0), gx + 3, H - 12);
    }

    if (pose.length > 1) {
      var maxV = 25, maxW = 1500, x, i0, i1, i, passoI, v, w, m, y;
      /* velocita' della punta: massimo per colonna */
      ctx.fillStyle = 'rgba(40,160,230,.55)';
      var iPrec = s.indice(tDi(0));
      for (x = 0; x < W; x += 2) {
        i1 = s.indice(tDi(x + 2));
        if (pose[i1][0] < T.v0 || pose[iPrec][0] > T.v1) { iPrec = i1; continue; }
        i0 = iPrec; passoI = Math.max(1, Math.floor((i1 - i0) / 6)); m = 0;
        for (i = Math.max(1, i0); i <= i1; i += passoI) { v = vPunta(pose, i, tot); if (v > m) m = v; }
        iPrec = i1;
        if (m > 0.05) { y = Math.min(1, m / maxV) * gh; ctx.fillRect(x, gy0 + gh - y, 2, y); }
      }
      /* velocita' angolare e imbardata della testa */
      for (var serie = 0; serie < 2; serie++) {
        ctx.strokeStyle = serie === 0 ? '#ffb347' : 'rgba(120,220,140,.8)'; ctx.lineWidth = serie === 0 ? 1.2 : 1;
        ctx.beginPath();
        var primo = true, yPrec = 0;
        for (x = 0; x < W; x += 2) {
          var tx = tDi(x);
          if (tx < s.t0 || tx > s.t1) { primo = true; continue; }
          i = s.indice(tx);
          if (serie === 0) y = gy0 + gh - Math.min(1, pose[i][16] / maxW) * gh;
          else { w = yawTesta(pose[i]); y = gy0 + gh / 2 - (w / 180) * gh / 2; if (!primo && Math.abs(y - yPrec) > gh * 0.6) primo = true; }
          if (primo) { ctx.moveTo(x, y); primo = false; } else ctx.lineTo(x, y);
          yPrec = y;
        }
        ctx.stroke();
      }
    }

    /* eventi e patch */
    for (i = 0; i < s.eventi.length; i++) {
      var ev = s.eventi[i]; x = xDi(ev.t);
      if (x < -2 || x > W + 2 || ev.e === 'pong') continue;
      ctx.fillStyle = ev.e === 'marca' ? '#ff5d8f' : ev.e === 'sim_gesto' ? '#9d8cff' : '#e8eef5';
      ctx.fillRect(Math.round(x), 2, ev.e === 'marca' ? 2 : 1, ev.e === 'marca' ? H - 16 : 11);
    }
    ctx.fillStyle = '#ffd43b';
    for (i = 0; i < s.patch.length; i++) {
      x = xDi(s.patch[i].t);
      if (x < -2 || x > W + 2) continue;
      ctx.beginPath(); ctx.moveTo(x, H - 22); ctx.lineTo(x + 3, H - 18); ctx.lineTo(x, H - 14); ctx.lineTo(x - 3, H - 18); ctx.fill();
    }

    /* fine della sessione e testina */
    x = xDi(s.t1);
    if (x < W) { ctx.fillStyle = 'rgba(255,255,255,.04)'; ctx.fillRect(x, 0, W - x, H); }
    x = Math.round(xDi(tPlay)) + 0.5;
    ctx.strokeStyle = diretta ? '#ff4d4d' : '#ffffff'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();

    ctx.textBaseline = 'top'; ctx.fillStyle = '#28a0e6'; ctx.fillText('punta m/s (max 25)', 6, 3);
    ctx.fillStyle = '#ffb347'; ctx.fillText('spada gradi/s (max 1500)', 130, 3);
    ctx.fillStyle = '#78dc8c'; ctx.fillText('testa: imbardata', 290, 3);
    if (sopra) {
      var txt = sopra.k === 'p' ? ('patch ' + sopra.p + ' = ' + JSON.stringify(sopra.v).slice(0, 40) + ' (' + (sopra.da || '') + ')')
                                : (sopra.e + ' ' + JSON.stringify(sopra).slice(0, 70));
      var lx = Math.min(W - ctx.measureText(txt).width - 10, Math.max(4, xDi(sopra.t) + 6));
      ctx.fillStyle = 'rgba(0,0,0,.8)'; ctx.fillRect(lx - 3, 15, ctx.measureText(txt).width + 6, 14);
      ctx.fillStyle = '#fff'; ctx.fillText(txt, lx, 17);
    }
  };

  T.tempo = tempo;
}

VT.Timeline = Timeline;
})();
