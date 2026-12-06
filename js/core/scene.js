/* ==========================================================================
   scene.js - la scena three.js, uguale sul telefono e in regia.

   Entra un documento mondo (applica) e una posa (posa); esce una scena da
   disegnare. Pensata per il telefono dentro il cardboard:
     - la stanza e' fatta di MeshBasicMaterial (nessun calcolo di luce);
     - manico, oggetti e manichino usano Lambert (luce per vertice);
     - niente ombre vere, niente post-processing, nessuna allocazione nel
       ciclo dei fotogrammi;
     - una patch ricostruisce solo la sezione toccata (stanza, spada, ...).
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

var ASSE_Y = new THREE.Vector3(0, 1, 0);
var TRAIL_N = 22, TRACE_MAX = 900;

function luminanza(hex) {
  var c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function svuota(g) {
  for (var i = g.children.length - 1; i >= 0; i--) {
    var o = g.children[i];
    g.remove(o);
    o.traverse(function (n) {
      if (n.geometry && !n.geometry.userData.condivisa) n.geometry.dispose();
      if (n.material) {
        if (n.material.map) n.material.map.dispose();
        n.material.dispose();
      }
    });
  }
}

function fermo(m) { m.matrixAutoUpdate = false; m.updateMatrix(); return m; }

function Scena(opz) {
  opz = opz || {};
  var S = this;
  var scene = S.scene = new THREE.Scene();
  var maxAniso = opz.maxAniso || 4;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a929c, 0.95));
  var sole = new THREE.DirectionalLight(0xffffff, 0.45);
  sole.position.set(0.4, 1, 0.6);
  scene.add(sole);

  /* la testa porta le camere: sinistra, destra, centrale (mono) */
  var head = S.head = new THREE.Object3D();
  S.camL = new THREE.PerspectiveCamera(95, 1, 0.03, 400);
  S.camR = new THREE.PerspectiveCamera(95, 1, 0.03, 400);
  S.camC = new THREE.PerspectiveCamera(95, 1, 0.03, 400);
  head.add(S.camL); head.add(S.camR); head.add(S.camC);
  scene.add(head);

  var gStanza = new THREE.Group(), gSegni = new THREE.Group(), gOggetti = new THREE.Group();
  scene.add(gStanza); scene.add(gSegni); scene.add(gOggetti);

  var saber = S.saber = new THREE.Group();
  scene.add(saber);

  var doc = null, chiaro = true;
  var lama = { parti: [], emit: 0.14, len: 0.86, ext: 1, doppia: false };
  S.lama = lama;

  /* ------------------------------------------------------------------ stanza */
  function texGriglia(sfondo, linee, attiva) {
    var c = document.createElement('canvas'); c.width = c.height = 128;
    var x = c.getContext('2d');
    x.fillStyle = sfondo; x.fillRect(0, 0, 128, 128);
    if (attiva) { x.strokeStyle = linee; x.lineWidth = 3; x.strokeRect(0, 0, 128, 128); }
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }

  function piano(w, h, sfondo, r, passo) {
    var t = texGriglia(sfondo, r.gridColor, r.grid === 1);
    t.repeat.set(w / passo, h / passo);
    t.offset.set(-(w / 2) / passo, -(h / 2) / passo);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t }));
  }

  function scurisci(hex, k) { return '#' + new THREE.Color(hex).multiplyScalar(k).getHexString(); }

  function costruisciStanza() {
    svuota(gStanza);
    var r = doc.room, passo = Math.max(0.05, r.gridStep);
    chiaro = luminanza(r.sky) > 0.5;
    scene.background = new THREE.Color(r.sky);
    scene.fog = r.fog > 0 ? new THREE.FogExp2(r.sky, r.fog) : null;

    var infinito = r.walls !== 1;
    var fw = infinito ? 300 : r.w, fd = infinito ? 300 : r.d;
    var pav = piano(fw, fd, r.floor, r, passo);
    pav.rotation.x = -Math.PI / 2;
    gStanza.add(fermo(pav));

    if (!infinito) {
      /* le quattro pareti hanno toni appena diversi: senza luci e' l'unico
         modo di leggere gli spigoli della stanza */
      var toni = [1, 0.93, 0.97, 0.90], i;
      for (i = 0; i < 4; i++) {
        var lungo = (i % 2 === 0) ? r.w : r.d, lontano = (i % 2 === 0) ? r.d : r.w;
        var m = piano(lungo, r.h, scurisci(r.wall, toni[i]), r, passo);
        m.material.map.offset.y = 0;
        m.position.set(0, r.h / 2, 0);
        m.rotation.y = -i * Math.PI / 2;
        m.translateZ(-lontano / 2);
        gStanza.add(fermo(m));
      }
      var sof = piano(r.w, r.d, scurisci(r.wall, 0.96), r, passo);
      sof.rotation.x = Math.PI / 2; sof.position.y = r.h;
      gStanza.add(fermo(sof));
    } else if (r.horizon === 1) {
      /* foschia all'orizzonte: nel bianco totale da' un "lontano" all'occhio */
      var c = document.createElement('canvas'); c.width = 4; c.height = 128;
      var x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 128);
      var tinta = chiaro ? '110,128,146' : '150,190,220';
      g.addColorStop(0, 'rgba(' + tinta + ',0)');
      g.addColorStop(0.26, 'rgba(' + tinta + ',0)');
      g.addColorStop(0.5, 'rgba(' + tinta + ',' + (chiaro ? 0.30 : 0.22) + ')');
      g.addColorStop(1, 'rgba(' + tinta + ',' + (chiaro ? 0.30 : 0.22) + ')');
      x.fillStyle = g; x.fillRect(0, 0, 4, 128);
      var or = new THREE.Mesh(new THREE.CylinderGeometry(140, 140, 70, 40, 1, true),
        new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, side: THREE.BackSide,
                                      fog: false, depthWrite: false }));
      or.position.y = doc.player.eye;
      gStanza.add(fermo(or));
    }
  }

  /* segni a terra: croce sotto il giocatore e quadrante orario (il 12 e'
     l'"avanti" della stanza). Servono a leggere i giri di 360 gradi. */
  function costruisciSegni() {
    svuota(gSegni);
    S.assiStanza = null;
    if (doc.debug.marks === 1) {
      var p = [], px = doc.player.x, pz = doc.player.z, i;
      p.push(px - 0.25, 0, pz, px + 0.25, 0, pz, px, 0, pz - 0.25, px, 0, pz + 0.25);
      for (i = 0; i < 12; i++) {
        var a = i * Math.PI / 6, r0 = i === 0 ? 1.0 : (i % 3 === 0 ? 1.15 : 1.25), r1 = 1.4;
        p.push(px + Math.sin(a) * r0, 0, pz - Math.cos(a) * r0, px + Math.sin(a) * r1, 0, pz - Math.cos(a) * r1);
      }
      for (i = 0; i < 48; i++) {
        var a0 = i * Math.PI / 24, a1 = (i + 1) * Math.PI / 24;
        p.push(px + Math.sin(a0) * 1.4, 0, pz - Math.cos(a0) * 1.4, px + Math.sin(a1) * 1.4, 0, pz - Math.cos(a1) * 1.4);
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      var col = new THREE.Color(doc.room.gridColor).lerp(new THREE.Color(chiaro ? 0x203040 : 0xffffff), 0.45);
      var l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: col }));
      l.position.y = 0.004;
      gSegni.add(fermo(l));
    }
    if (doc.debug.axes === 1) {
      var ax = new THREE.AxesHelper(1);
      ax.position.set(0, 0.006, 0);
      gSegni.add(fermo(ax));
    }
    assiSpada.visible = doc.debug.axes === 1;
    traccia.visible = doc.debug.trace === 1;
    if (!traccia.visible) tracciaN = 0;
  }

  /* ----------------------------------------------------------------- oggetti */
  var GEO = {
    cubo: new THREE.BoxGeometry(1, 1, 1),
    colonna: new THREE.CylinderGeometry(0.5, 0.5, 1, 18),
    sfera: new THREE.SphereGeometry(0.5, 18, 12),
    bersaglio: new THREE.CylinderGeometry(0.5, 0.5, 1, 28)
  };
  GEO.pannello = GEO.cubo;
  GEO.bersaglio.rotateX(Math.PI / 2);
  for (var kg in GEO) GEO[kg].userData.condivisa = true;

  function texBersaglio(col) {
    var c = document.createElement('canvas'); c.width = c.height = 128;
    var x = c.getContext('2d'), i;
    for (i = 0; i < 4; i++) {
      x.fillStyle = i % 2 ? '#ffffff' : col;
      x.beginPath(); x.arc(64, 64, 64 - i * 16, 0, 6.2832); x.fill();
    }
    return new THREE.CanvasTexture(c);
  }

  function costruisciOggetti() {
    svuota(gOggetti);
    (doc.objs || []).forEach(function (o) {
      var geo = GEO[o.type] || GEO.cubo, mat;
      if (o.type === 'bersaglio') mat = new THREE.MeshBasicMaterial({ map: texBersaglio(o.color) });
      else mat = new THREE.MeshLambertMaterial({ color: o.color });
      var m = new THREE.Mesh(geo, mat);
      m.scale.set(o.sx, o.sy, o.sz);
      var aTerra = (o.type === 'cubo' || o.type === 'colonna' || o.type === 'pannello');
      m.position.set(o.x, o.y + (aTerra ? o.sy / 2 : 0), o.z);
      m.rotation.y = (o.ry || 0) * Math.PI / 180;
      m.userData.id = o.id;
      gOggetti.add(fermo(m));
    });
  }
  S.oggetti = gOggetti;

  /* ------------------------------------------------------------------- spada */
  function cilindroLama(raggio, colore, opac, additivo) {
    var g = new THREE.CylinderGeometry(raggio, raggio, 1, 10, 1, false);
    g.translate(0, 0.5, 0);                       /* cresce dall'emettitore verso la punta */
    var m = new THREE.MeshBasicMaterial({ color: colore, fog: false });
    if (opac < 1) {
      m.transparent = true; m.opacity = opac; m.depthWrite = false;
      if (additivo) m.blending = THREE.AdditiveBlending;
    }
    return new THREE.Mesh(g, m);
  }

  /* --- mano che impugna: figlia della spada, cosi' la presa non scivola mai.
     Costruita per la mano destra; la sinistra e' la stessa specchiata in X.
     Frame della spada: +Y elsa (mignolo -> indice), -Z nocche, +X dorso.
     Angolo attorno all'elsa: 0 = dorso, 90 = nocche, 180 = dita, 270 = palmo.

     La mano e' UNA superficie sola, non pezzi accostati: ogni parte (dorso,
     palmo, polso, monte del pollice, dita, pollice) e' una funzione distanza
     (ellissoide o catena di capsule), le parti si fondono con un minimo
     morbido (MANO_FUSIONE) e la superficie si ricava una volta sola con
     "surface nets" su una griglia di passo MANO_PASSO. Niente bordi fra le
     parti, solo pieghe arrotondate. La geometria non dipende dal documento:
     si costruisce al primo uso e poi si riusa. */
  var GEO_MANO = null, MANO_PASSO = 0.0027, MANO_FUSIONE = 0.010, RACCORDO_POLLICE = 0.022;

  function partiMano() {
    var a = VT.Pose.PRESA_GRADI * Math.PI / 180, sa = Math.sin(a), ca = Math.cos(a);
    var parti = [], i, j, d;
    /* ellissoide lungo l'asse della mano (ruotato di PRESA attorno a X):
       l = verso le nocche, x = verso il dorso, t = verso il mignolo */
    function ellissoide(x, l, t, rx, rl, rt) {
      parti.push({ e: 1, c: [x, l * sa - t * ca, -l * ca - t * sa], r: [rx, rt, rl], cs: ca, sn: sa });
    }
    function dritto(c, r) { parti.push({ e: 1, c: c, r: r, cs: 1, sn: 0 }); }
    /* catena di capsule con raggio che va da r0 a r1 */
    function catena(punti, r0, r1) {
      for (var n = 0; n < punti.length - 1; n++) {
        var u0 = n / (punti.length - 1), u1 = (n + 1) / (punti.length - 1);
        parti.push({ e: 0, a: punti[n], b: punti[n + 1], r0: r0 + (r1 - r0) * u0, r1: r0 + (r1 - r0) * u1 });
      }
    }
    ellissoide(0.031, -0.020, 0.000, 0.017, 0.056, 0.043);     /* dorso */
    ellissoide(0.010, -0.040, 0.010, 0.021, 0.034, 0.036);     /* palmo, lato polso */
    ellissoide(0.026, -0.078, 0.004, 0.022, 0.026, 0.030);     /* polso */
    /* dita: archi attorno all'elsa da 20 gradi (nocche, vicino al dorso) a
       250 (punte contro il palmo), un po' piu' sottili verso la punta */
    var dita = [0.031, 0.0105, -0.0105, -0.030], R = 0.0335;
    for (i = 0; i < 4; i++) {
      var pd = [], k = i === 3 ? 0.9 : 1;
      for (j = 0; j <= 12; j++) {
        var ang = (20 + 230.4 * j / 12) * Math.PI / 180;
        pd.push([R * Math.cos(ang), dita[i], -R * Math.sin(ang)]);
      }
      catena(pd, 0.0112 * k, 0.0098 * k);
    }
    /* pollice: dal monte sale all'altezza dell'indice e si chiude sopra di
       esso, con la punta sulla falange media */
    var curva = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.014, 0.020, 0.050),
      new THREE.Vector3(-0.040, 0.036, 0.038),
      new THREE.Vector3(-0.054, 0.036, 0.010),
      new THREE.Vector3(-0.047, 0.030, -0.005)
    ]), pp = [];
    for (j = 0; j <= 12; j++) { var q = curva.getPointAt(j / 12); pp.push([q.x, q.y, q.z]); }
    var nP = parti.length;
    catena(pp, 0.0160, 0.0112);
    /* il pollice si fonde con la mano con un raccordo piu' morbido: tra la
       radice del pollice e il dorso c'e' la "membrana" carnosa, non un solco */
    for (j = nP; j < parti.length; j++) parti[j].k = RACCORDO_POLLICE * 0.75;
    /* base e monte del pollice per ultimi, con un raccordo piu' largo
       (RACCORDO_POLLICE): col raccordo normale fra la radice del pollice e
       il palmo restava un solco, che in luce faceva una riga scura. Il
       monte accoglie anche i polpastrelli di indice e medio. */
    var n0 = parti.length;
    ellissoide(0.004, -0.030, -0.026, 0.020, 0.032, 0.020);    /* base del pollice */
    dritto([-0.014, 0.012, 0.046], [0.024, 0.030, 0.021]);     /* monte del pollice */
    for (j = n0; j < parti.length; j++) parti[j].k = RACCORDO_POLLICE;
    /* ingombro di ogni parte (lo0/hi0) e lo stesso allargato (lo/hi): fuori
       da quest'ultimo la parte non conta e si salta */
    var M0 = 0.003;
    parti.forEach(function (p) {
      var lo = [], hi = [];
      for (d = 0; d < 3; d++) {
        if (p.e) {
          var rm = Math.max(p.r[0], p.r[1], p.r[2]);
          lo[d] = p.c[d] - rm; hi[d] = p.c[d] + rm;
        } else {
          var rr = Math.max(p.r0, p.r1);
          lo[d] = Math.min(p.a[d], p.b[d]) - rr; hi[d] = Math.max(p.a[d], p.b[d]) + rr;
        }
      }
      p.lo0 = lo; p.hi0 = hi;
      /* oltre il raccordo k la parte non cambia il minimo morbido */
      var M = M0 + (p.k || MANO_FUSIONE);
      p.lo = [lo[0] - M, lo[1] - M, lo[2] - M]; p.hi = [hi[0] + M, hi[1] + M, hi[2] + M];
    });
    return parti;
  }

  function distanzaMano(parti, x, y, z) {
    var dm = 1, k, i, n = parti.length, d;
    for (i = 0; i < n; i++) {
      var p = parti[i];
      if (x < p.lo[0] || x > p.hi[0] || y < p.lo[1] || y > p.hi[1] || z < p.lo[2] || z > p.hi[2]) continue;
      if (p.e) {
        /* nel frame dell'ellissoide (Rx(-a)), distanza approssimata */
        var qx = x - p.c[0], qy0 = y - p.c[1], qz0 = z - p.c[2];
        var qy = qy0 * p.cs + qz0 * p.sn, qz = -qy0 * p.sn + qz0 * p.cs;
        var ax = qx / p.r[0], ay = qy / p.r[1], az = qz / p.r[2];
        var bx = ax / p.r[0], by = ay / p.r[1], bz = az / p.r[2];
        var k0 = Math.sqrt(ax * ax + ay * ay + az * az), k1 = Math.sqrt(bx * bx + by * by + bz * bz);
        d = k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(p.r[0], p.r[1], p.r[2]);
      } else {
        var px = x - p.a[0], py = y - p.a[1], pz = z - p.a[2];
        var ex = p.b[0] - p.a[0], ey = p.b[1] - p.a[1], ez = p.b[2] - p.a[2];
        var h = (px * ex + py * ey + pz * ez) / (ex * ex + ey * ey + ez * ez);
        h = h < 0 ? 0 : h > 1 ? 1 : h;
        px -= ex * h; py -= ey * h; pz -= ez * h;
        d = Math.sqrt(px * px + py * py + pz * pz) - (p.r0 + (p.r1 - p.r0) * h);
      }
      /* minimo morbido polinomiale: raccorda le parti senza spigoli */
      k = p.k || MANO_FUSIONE;
      var hh = k - Math.abs(dm - d);
      dm = (d < dm ? d : dm) - (hh > 0 ? hh * hh * 0.25 / k : 0);
    }
    return dm;
  }

  function geoMano() {
    if (GEO_MANO) return GEO_MANO;
    var t0 = performance.now();
    var parti = partiMano(), s = MANO_PASSO, lo = [1, 1, 1], hi = [-1, -1, -1], d, i, j, k, v;
    parti.forEach(function (p) {
      for (d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], p.lo0[d]); hi[d] = Math.max(hi[d], p.hi0[d]); }
    });
    /* margine: i raccordi gonfiano la superficie oltre le parti (fino a k/4) */
    var marg = 2 * s + RACCORDO_POLLICE / 4 + 0.002;
    for (d = 0; d < 3; d++) { lo[d] -= marg; hi[d] += marg; }
    var nx = Math.ceil((hi[0] - lo[0]) / s), ny = Math.ceil((hi[1] - lo[1]) / s), nz = Math.ceil((hi[2] - lo[2]) / s);
    var sx = nx + 1, sxy = (nx + 1) * (ny + 1);
    /* campo sui nodi della griglia */
    var f = new Float32Array(sxy * (nz + 1));
    for (k = 0; k <= nz; k++) for (j = 0; j <= ny; j++) for (i = 0; i <= nx; i++)
      f[i + sx * j + sxy * k] = distanzaMano(parti, lo[0] + i * s, lo[1] + j * s, lo[2] + k * s);
    /* un vertice per ogni cella attraversata dalla superficie: media dei
       punti in cui la superficie taglia gli spigoli della cella */
    var cella = new Int32Array(nx * ny * nz).fill(-1), V = [];
    var SP = [[0, 0, 0, 1, 0, 0], [0, 1, 0, 1, 1, 0], [0, 0, 1, 1, 0, 1], [0, 1, 1, 1, 1, 1],
              [0, 0, 0, 0, 1, 0], [1, 0, 0, 1, 1, 0], [0, 0, 1, 0, 1, 1], [1, 0, 1, 1, 1, 1],
              [0, 0, 0, 0, 0, 1], [1, 0, 0, 1, 0, 1], [0, 1, 0, 0, 1, 1], [1, 1, 0, 1, 1, 1]];
    for (k = 0; k < nz; k++) for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      var cx = 0, cy = 0, cz = 0, n = 0;
      for (var e = 0; e < 12; e++) {
        var E = SP[e];
        var f0 = f[(i + E[0]) + sx * (j + E[1]) + sxy * (k + E[2])];
        var f1 = f[(i + E[3]) + sx * (j + E[4]) + sxy * (k + E[5])];
        if ((f0 < 0) === (f1 < 0)) continue;
        var t = f0 / (f0 - f1);
        cx += E[0] + (E[3] - E[0]) * t; cy += E[1] + (E[4] - E[1]) * t; cz += E[2] + (E[5] - E[2]) * t; n++;
      }
      if (!n) continue;
      cella[i + nx * j + nx * ny * k] = V.length / 3;
      V.push(lo[0] + (i + cx / n) * s, lo[1] + (j + cy / n) * s, lo[2] + (k + cz / n) * s);
    }
    /* due passi di Newton portano ogni vertice sulla superficie vera; la
       normale e' il gradiente del campo, liscia per costruzione */
    var nV = V.length / 3, N = new Float32Array(V.length), h = 0.0006;
    for (v = 0; v < nV; v++) {
      var X = V[3 * v], Y = V[3 * v + 1], Z = V[3 * v + 2], gx = 0, gy = 1, gz = 0;
      for (var it = 0; it < 3; it++) {
        gx = distanzaMano(parti, X + h, Y, Z) - distanzaMano(parti, X - h, Y, Z);
        gy = distanzaMano(parti, X, Y + h, Z) - distanzaMano(parti, X, Y - h, Z);
        gz = distanzaMano(parti, X, Y, Z + h) - distanzaMano(parti, X, Y, Z - h);
        var gl = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
        gx /= gl; gy /= gl; gz /= gl;
        if (it === 2) break;
        var dd = distanzaMano(parti, X, Y, Z);
        if (dd > s) dd = s; else if (dd < -s) dd = -s;
        X -= gx * dd; Y -= gy * dd; Z -= gz * dd;
      }
      V[3 * v] = X; V[3 * v + 1] = Y; V[3 * v + 2] = Z;
      N[3 * v] = gx; N[3 * v + 1] = gy; N[3 * v + 2] = gz;
    }
    /* un quadrilatero per ogni spigolo della griglia che attraversa la
       superficie, fra le quattro celle che lo condividono; il verso dei
       triangoli si allinea alla normale del campo */
    var I = [];
    function C(a, b, c) { return (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) ? -1 : cella[a + nx * b + nx * ny * c]; }
    function tri(a, b, c) {
      var ux = V[3 * b] - V[3 * a], uy = V[3 * b + 1] - V[3 * a + 1], uz = V[3 * b + 2] - V[3 * a + 2];
      var wx = V[3 * c] - V[3 * a], wy = V[3 * c + 1] - V[3 * a + 1], wz = V[3 * c + 2] - V[3 * a + 2];
      var fx = uy * wz - uz * wy, fy = uz * wx - ux * wz, fz = ux * wy - uy * wx;
      var mx = N[3 * a] + N[3 * b] + N[3 * c], my = N[3 * a + 1] + N[3 * b + 1] + N[3 * c + 1], mz = N[3 * a + 2] + N[3 * b + 2] + N[3 * c + 2];
      if (fx * mx + fy * my + fz * mz < 0) I.push(a, c, b); else I.push(a, b, c);
    }
    function quad(a, b, c, q) {
      if (a < 0 || b < 0 || c < 0 || q < 0) return;
      tri(a, b, c); tri(a, c, q);
    }
    for (k = 0; k < nz; k++) for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      var dentro = f[i + sx * j + sxy * k] < 0;
      if ((f[i + 1 + sx * j + sxy * k] < 0) !== dentro)
        quad(C(i, j - 1, k - 1), C(i, j, k - 1), C(i, j, k), C(i, j - 1, k));
      if ((f[i + sx * (j + 1) + sxy * k] < 0) !== dentro)
        quad(C(i - 1, j, k - 1), C(i, j, k - 1), C(i, j, k), C(i - 1, j, k));
      if ((f[i + sx * j + sxy * (k + 1)] < 0) !== dentro)
        quad(C(i - 1, j - 1, k), C(i, j - 1, k), C(i, j, k), C(i - 1, j, k));
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    g.setIndex(nV > 65535 ? new THREE.Uint32BufferAttribute(I, 1) : new THREE.Uint16BufferAttribute(I, 1));
    g.computeBoundingSphere();
    g.userData.condivisa = true;
    g.userData.ms = Math.round(performance.now() - t0);
    GEO_MANO = g;
    return g;
  }

  function costruisciMano(pelle) {
    var g = new THREE.Group();
    g.add(new THREE.Mesh(geoMano(), pelle));
    return g;
  }

  function costruisciSpada() {
    saber.remove(assiSpada);
    svuota(saber);
    saber.add(assiSpada);
    var s = doc.saber, hl = s.hiltLen;
    var colLama = new THREE.Color(s.blade), bianco = new THREE.Color(0xffffff);
    var matManico = new THREE.MeshLambertMaterial({ color: s.hilt });
    var matPresa = new THREE.MeshLambertMaterial({ color: new THREE.Color(s.hilt).multiplyScalar(0.5) });
    var matAnelli = new THREE.MeshLambertMaterial({ color: 0xb4bac2 });

    lama.parti = []; lama.len = s.len; lama.doppia = s.style === 'doppia';
    lama.emit = hl * 0.55;

    function manico(su) {
      var g = new THREE.Group();
      var corpo = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.021, hl, 14), matManico);
      corpo.position.y = hl * 0.05; g.add(corpo);
      var presa = new THREE.Mesh(new THREE.CylinderGeometry(0.0225, 0.0225, hl * 0.42, 14), matPresa);
      presa.position.y = -hl * 0.12; g.add(presa);
      var emit = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.0225, 0.028, 14), matAnelli);
      emit.position.y = hl * 0.55 - 0.014; g.add(emit);
      if (su) {
        var pomo = new THREE.Mesh(new THREE.CylinderGeometry(0.0235, 0.019, 0.024, 14), matAnelli);
        pomo.position.y = -hl * 0.45; g.add(pomo);
      }
      return g;
    }

    function lamaLuce(verso) {
      /* Su sfondo chiaro la miscela additiva non si vede (bianco + colore =
         bianco): li' la lama e' colore pieno con alone in trasparenza. */
      var nucleo = cilindroLama(s.radius, colLama.clone().lerp(bianco, chiaro ? 0.18 : 0.78), 1, false);
      var a1 = cilindroLama(s.radius * 2.3, colLama, (chiaro ? 0.34 : 0.75) * s.glow, !chiaro);
      var a2 = cilindroLama(s.radius * 4.6, colLama, (chiaro ? 0.13 : 0.34) * s.glow, !chiaro);
      [nucleo, a1, a2].forEach(function (m) {
        if (m.material.opacity <= 0.001) return;
        m.position.y = verso * lama.emit;
        if (verso < 0) m.rotation.x = Math.PI;
        saber.add(m); lama.parti.push(m);
      });
    }

    if (s.style === 'katana') {
      saber.add(manico(true));
      var tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.008, 20), matAnelli);
      tsuba.position.y = lama.emit; saber.add(tsuba);
      var gl = new THREE.BoxGeometry(0.006, 1, 0.03); gl.translate(0, 0.5, 0);
      var acciaio = new THREE.Mesh(gl, new THREE.MeshLambertMaterial({ color: 0xdfe6ee }));
      acciaio.position.y = lama.emit; saber.add(acciaio); lama.parti.push(acciaio);
      var gf = new THREE.BoxGeometry(0.0065, 1, 0.006); gf.translate(0, 0.5, 0.0125);
      var filo = new THREE.Mesh(gf, new THREE.MeshBasicMaterial({ color: colLama }));
      filo.position.y = lama.emit; saber.add(filo); lama.parti.push(filo);
    } else if (lama.doppia) {
      saber.add(manico(false));
      var sotto = manico(false); sotto.rotation.x = Math.PI; saber.add(sotto);
      lamaLuce(1); lamaLuce(-1);
    } else {
      saber.add(manico(true));
      lamaLuce(1);
    }

    scia.material.uniforms.col.value.copy(colLama);
    scia.material.blending = chiaro ? THREE.NormalBlending : THREE.AdditiveBlending;
    scia.material.needsUpdate = true;
    traccia.material.color.set(chiaro ? 0xd6336c : 0xffe066);
    var pl = doc.player;
    mostraMani = pl.hands === 1;
    if (mostraMani) {
      var mano = costruisciMano(new THREE.MeshPhongMaterial({ color: pl.skin || '#d6a07c', specular: 0x1a1410, shininess: 12 }));
      mano.scale.x = pl.hand;
      saber.add(mano);
    }
    avambraccio.visible = omero.visible = gomito.visible = spallaM.visible = mostraMani;
    corpo.visible = mostraMani && pl.body !== 0;
    matManica.color.set(pl.sleeve || '#2b3038');
    costruisciCorpo(pl);
    ombra.visible = s.shadow === 1;
    ombraBr.visible = ombra.visible && mostraMani;
    matOmbra.opacity = chiaro ? 0.16 : 0.45;
    stendiLama();
  }

  function stendiLama() {
    var L = Math.max(1e-4, lama.len * lama.ext), vis = lama.ext > 0.004;
    for (var i = 0; i < lama.parti.length; i++) { lama.parti[i].scale.y = L; lama.parti[i].visible = vis; }
  }

  var assiSpada = new THREE.AxesHelper(0.22);

  /* --- braccio: un pezzo solo dalla spalla al polso, senza tagli piatti da
     nessuna parte. I due tronchi sono aperti alle estremita' e le giunture
     sono sfere (spalla, gomito) piu' larghe dei tronchi: da qualunque
     angolo si vede una manica arrotondata, mai la sezione del cilindro.
     Dagli occhi la spalla sta in basso di lato, fuori dal campo visivo
     guardando avanti: il braccio entra dal bordo della vista. (Prima il
     braccio veniva tagliato a 34 cm dagli occhi e il taglio, nero, si
     vedeva angolando il braccio per un fendente.) */
  var mostraMani = false;
  /* luce per pixel (Phong): con Lambert, calcolata sui vertici, le facce
     dei cilindri si vedono; l'area a schermo e' piccola, il costo pure */
  var matManica = new THREE.MeshPhongMaterial({ color: 0x2b3038, specular: 0x111111, shininess: 6 });
  function tronco(r0, r1, aperto) {
    var m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 1, 28, 1, !!aperto), matManica);
    m.frustumCulled = false; m.visible = false;
    scene.add(m);
    return m;
  }
  /* omero dal gomito (0.042) alla spalla (0.046); avambraccio dal gomito al
     polso: al polso resta chiuso, e' il polsino della manica attorno alla mano */
  var omero = tronco(0.042, 0.046, true), avambraccio = tronco(0.041, 0.029);
  var gomito = new THREE.Mesh(new THREE.SphereGeometry(0.0435, 24, 16), matManica);
  gomito.visible = false; scene.add(gomito);
  var spallaM = new THREE.Mesh(new THREE.SphereGeometry(0.05, 24, 16), matManica);
  spallaM.visible = false; scene.add(spallaM);
  /* il corpo a cui il braccio e' attaccato: spalle e petto arrotondati, del
     colore della manica. Guardando in basso si vede il proprio petto e la
     spalla non e' una palla sospesa nel vuoto. Segue la posizione della
     testa e la rotazione del busto (P.ty), non l'inclinazione della testa. */
  var corpo = new THREE.Group(), geoCorpo = new THREE.SphereGeometry(1, 28, 18);
  function pezzoCorpo(x, y, z, rx, ry, rz) {
    var m = new THREE.Mesh(geoCorpo, matManica);
    m.position.set(x, y, z); m.scale.set(rx, ry, rz);
    corpo.add(m);
  }
  corpo.visible = false; scene.add(corpo);
  function costruisciCorpo(pl) {
    while (corpo.children.length) corpo.remove(corpo.children[0]);
    var sy = pl.shoulderY, sx = pl.shoulderX;
    pezzoCorpo(0, sy - 0.015, 0.03, sx + 0.035, 0.065, 0.10);          /* spalle */
    pezzoCorpo(0, sy - 0.20, 0.035, sx - 0.02, 0.21, 0.115);           /* petto */
    pezzoCorpo(0, sy - 0.45, 0.04, sx - 0.04, 0.16, 0.105);            /* vita */
  }
  var vSeg = new THREE.Vector3();
  function stendi(m, a, b) {
    vSeg.copy(b).sub(a);
    var l = vSeg.length();
    if (l < 1e-4) { m.scale.y = 1e-4; return; }
    m.position.copy(a).addScaledVector(vSeg, 0.5);
    m.quaternion.setFromUnitVectors(ASSE_Y, vSeg.multiplyScalar(1 / l));
    m.scale.y = l;
  }
  var pSpalla = new THREE.Vector3(), pGomito = new THREE.Vector3(), pPolso = new THREE.Vector3();

  /* --- anello del riallineamento: davanti allo sguardo, si riempie mentre la
     lama resta puntata in avanti. Figlio della testa: si vede in entrambi gli occhi. */
  var anello = new THREE.Group();
  var matAnello = new THREE.MeshBasicMaterial({ color: 0x2fd67b, transparent: true, opacity: 0.9, fog: false, depthTest: false });
  var anelloBordo = new THREE.Mesh(new THREE.RingGeometry(0.040, 0.045, 40), matAnello);
  var anelloPieno = new THREE.Mesh(new THREE.CircleGeometry(0.036, 40), matAnello);
  anelloBordo.renderOrder = anelloPieno.renderOrder = 20;
  anello.add(anelloBordo); anello.add(anelloPieno);
  anello.position.set(0, -0.16, -0.9);
  anello.visible = false;
  head.add(anello);
  /* fr = 0 nasconde, 0..1 riempie, lampo = conferma (anello piu' grande e bianco) */
  S.anello = function (fr, lampo) {
    anello.visible = fr > 0;
    if (!anello.visible) return;
    var k = Math.max(0.02, Math.min(1, fr));
    anelloPieno.scale.set(k, k, 1);
    anello.scale.setScalar(lampo ? 1.5 : 1);
    matAnello.color.set(lampo ? 0xffffff : 0x2fd67b);
  };

  /* --- ombre a terra (luce dall'alto): proiezioni verticali sul pavimento.
     Lama: un nastro fra le proiezioni di mano e punta. Braccio: nastri per
     braccio e avambraccio, dischi per spalla, gomito e mano, un'ellisse per
     il busto. Tutti sullo stesso piano e con lo stesso materiale, che scrive
     la profondita' e passa solo se STRETTAMENTE piu' vicino: dove due pezzi
     si sovrappongono il secondo non passa, e l'ombra resta di una scurezza
     sola invece di fare macchie piu' scure sulle giunture. */
  var OMBRA_Y = 0.006;
  var matOmbra = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.16,
    depthWrite: true, depthFunc: THREE.LessDepth, side: THREE.DoubleSide, fog: false });
  var ombraPos = new Float32Array(12);
  var ombraGeo = new THREE.BufferGeometry();
  ombraGeo.setAttribute('position', new THREE.BufferAttribute(ombraPos, 3).setUsage(THREE.DynamicDrawUsage));
  ombraGeo.setIndex([0, 1, 2, 2, 1, 3]);
  var ombra = new THREE.Mesh(ombraGeo, matOmbra);
  ombra.frustumCulled = false; ombra.renderOrder = 1;
  scene.add(ombra);

  /* ombra del braccio: 2 nastri (4 vertici) + 4 poligoni (centro + OMBRA_LATI) */
  var OMBRA_LATI = 16, OMBRA_POLI = 4, NV_POLI = OMBRA_LATI + 1;
  var ombraBrPos = new Float32Array((8 + OMBRA_POLI * NV_POLI) * 3);
  var ombraBrGeo = new THREE.BufferGeometry();
  ombraBrGeo.setAttribute('position', new THREE.BufferAttribute(ombraBrPos, 3).setUsage(THREE.DynamicDrawUsage));
  (function () {
    var idx = [0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7], k, j;
    for (k = 0; k < OMBRA_POLI; k++) {
      var c = 8 + k * NV_POLI;
      for (j = 0; j < OMBRA_LATI; j++) idx.push(c, c + 1 + j, c + 1 + (j + 1) % OMBRA_LATI);
    }
    ombraBrGeo.setIndex(idx);
  })();
  var ombraBr = new THREE.Mesh(ombraBrGeo, matOmbra);
  ombraBr.frustumCulled = false; ombraBr.renderOrder = 1; ombraBr.visible = false;
  scene.add(ombraBr);
  /* nastro da (ax,az) a (bx,bz) largo 2*r, ai vertici v..v+3 */
  function nastroOmbra(v, ax, az, bx, bz, r) {
    var dx = bx - ax, dz = bz - az, n = Math.sqrt(dx * dx + dz * dz);
    var ox, oz;
    if (n < 1e-4) { ox = r; oz = 0; } else { ox = -dz / n * r; oz = dx / n * r; }
    var a = ombraBrPos, i = v * 3;
    a[i] = ax + ox; a[i + 1] = OMBRA_Y; a[i + 2] = az + oz;
    a[i + 3] = ax - ox; a[i + 4] = OMBRA_Y; a[i + 5] = az - oz;
    a[i + 6] = bx + ox; a[i + 7] = OMBRA_Y; a[i + 8] = bz + oz;
    a[i + 9] = bx - ox; a[i + 10] = OMBRA_Y; a[i + 11] = bz - oz;
  }
  /* ellisse di semiassi rx, rz ruotata di `rot` attorno a (cx,cz); poligono k.
     rx = 0 la nasconde (tutti i vertici nel centro) */
  function ellisseOmbra(k, cx, cz, rx, rz, rot) {
    var a = ombraBrPos, i = (8 + k * NV_POLI) * 3, c = Math.cos(rot), s = Math.sin(rot);
    a[i] = cx; a[i + 1] = OMBRA_Y; a[i + 2] = cz;
    for (var j = 0; j < OMBRA_LATI; j++) {
      var t = j / OMBRA_LATI * Math.PI * 2, x = Math.cos(t) * rx, z = Math.sin(t) * rz;
      i += 3;
      a[i] = cx + x * c + z * s; a[i + 1] = OMBRA_Y; a[i + 2] = cz - x * s + z * c;
    }
  }

  /* --- scia dei fendenti: nastro fra il 35% della lama e la punta ---------- */
  var sciaPos = new Float32Array(TRAIL_N * 2 * 3), sciaA = new Float32Array(TRAIL_N * 2);
  var sciaGeo = new THREE.BufferGeometry();
  sciaGeo.setAttribute('position', new THREE.BufferAttribute(sciaPos, 3).setUsage(THREE.DynamicDrawUsage));
  sciaGeo.setAttribute('a', new THREE.BufferAttribute(sciaA, 1).setUsage(THREE.DynamicDrawUsage));
  (function () {
    var idx = [];
    for (var i = 0; i < TRAIL_N - 1; i++) { var k = i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
    sciaGeo.setIndex(idx);
  })();
  var scia = new THREE.Mesh(sciaGeo, new THREE.ShaderMaterial({
    uniforms: { col: { value: new THREE.Color(0x18b9ff) } },
    vertexShader: 'attribute float a; varying float vA; void main(){ vA = a; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 col; varying float vA; void main(){ gl_FragColor = vec4(col, vA); }',
    transparent: true, depthWrite: false, side: THREE.DoubleSide
  }));
  scia.frustumCulled = false; scia.renderOrder = 2;
  scene.add(scia);
  /* campioni della scia: anello di TRAIL_N elementi [bx,by,bz, px,py,pz, t, forza] */
  var camp = new Float32Array(TRAIL_N * 8), campTesta = 0, campN = 0;

  /* --- traccia della punta (debug) ----------------------------------------- */
  var tracciaPos = new Float32Array(TRACE_MAX * 3), tracciaT = new Float64Array(TRACE_MAX), tracciaN = 0;
  var tracciaGeo = new THREE.BufferGeometry();
  tracciaGeo.setAttribute('position', new THREE.BufferAttribute(tracciaPos, 3).setUsage(THREE.DynamicDrawUsage));
  var traccia = new THREE.Line(tracciaGeo, new THREE.LineBasicMaterial({ color: 0xd6336c, fog: false }));
  traccia.frustumCulled = false; traccia.visible = false;
  scene.add(traccia);

  /* --- manichino del giocatore (solo in regia) ------------------------------ */
  var av = null;
  if (opz.avatar) {
    av = S.avatar = { g: new THREE.Group() };
    var grigio = new THREE.MeshLambertMaterial({ color: 0x7d8894 });
    var scuro = new THREE.MeshLambertMaterial({ color: 0x23272d });
    av.testa = new THREE.Group();
    av.testa.add(new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), grigio));
    var visore = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.095, 0.11), scuro);
    visore.position.set(0, 0, -0.085); av.testa.add(visore);
    /* piramide di vista: fa vedere dove sta guardando anche dall'alto */
    var fp = [], dz = -0.6, dx = 0.42, dy = 0.26;
    [[-dx, dy], [dx, dy], [dx, -dy], [-dx, -dy]].forEach(function (c, i, a) {
      var n = a[(i + 1) % 4];
      fp.push(0, 0, 0, c[0], c[1], dz, c[0], c[1], dz, n[0], n[1], dz);
    });
    var fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    av.vista = new THREE.LineSegments(fg, new THREE.LineBasicMaterial({ color: 0x2f9e44 }));
    av.testa.add(av.vista);
    av.busto = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.55, 14), grigio);
    av.gambe = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.09, 1, 12), grigio);
    av.spalle = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.07, 0.14), grigio);
    av.mano = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), scuro);
    var bg = new THREE.BufferGeometry();
    av.braccioPos = new Float32Array(9);
    bg.setAttribute('position', new THREE.BufferAttribute(av.braccioPos, 3).setUsage(THREE.DynamicDrawUsage));
    av.braccio = new THREE.Line(bg, new THREE.LineBasicMaterial({ color: 0x555d66 }));
    av.braccio.frustumCulled = false;
    [av.testa, av.busto, av.gambe, av.spalle, av.mano, av.braccio].forEach(function (m) { av.g.add(m); });
    scene.add(av.g);
  }

  /* ------------------------------------------------------------- applicazione */
  S.applica = function (d, sezioni) {
    doc = S.doc = d;
    var tutto = !sezioni, ha = function (s) { return tutto || sezioni.indexOf(s) >= 0; };
    if (ha('room')) costruisciStanza();
    if (ha('room') || ha('saber') || ha('player')) costruisciSpada();
    if (ha('room') || ha('player') || ha('debug')) costruisciSegni();
    if (ha('objs')) costruisciOggetti();
  };

  /* ------------------------------------------------------------------- posa */
  var vBase = new THREE.Vector3(), vPunta = new THREE.Vector3(), vDir = new THREE.Vector3();
  var precPunta = new THREE.Vector3(), precT = -1;
  var vSpalla = new THREE.Vector3();
  S.vPunta = 0;                    /* m/s, velocita' della punta */
  S.punta = vPunta; S.dirLama = vDir;

  /* `salto` = true quando la posa non segue la precedente (scrub della
     timeline, cambio sessione): scia e traccia ripartono da zero. */
  /* "lama accesa" in regia: la lunghezza della lama arriva con le pose del
     giocatore, ma quando il giocatore non c'e' (o si guarda una
     registrazione) la casella deve valere lo stesso. La regia tiene una sua
     uscita/rientro della lama dal documento e prende la minore delle due. */
  var extRegia = 1, tExtRegia = 0;
  S.posa = function (P, salto) {
    head.position.copy(P.hp); head.quaternion.copy(P.hq);
    saber.position.copy(P.sp); saber.quaternion.copy(P.sq);
    var ext = P.ext;
    if (opz.avatar) {
      var oraMs = performance.now(), dtE = tExtRegia ? Math.min(0.1, (oraMs - tExtRegia) / 1000) : 1;
      tExtRegia = oraMs;
      var vuole = doc.saber.on === 1 ? 1 : 0;
      extRegia = vuole > extRegia ? Math.min(1, extRegia + dtE * 4) : Math.max(0, extRegia - dtE * 4);
      ext = Math.min(ext, extRegia);
    }
    if (Math.abs(lama.ext - ext) > 0.002) { lama.ext = ext; stendiLama(); }

    vDir.copy(ASSE_Y).applyQuaternion(P.sq);
    var tot = lama.emit + lama.len * lama.ext;
    vPunta.copy(P.sp).addScaledVector(vDir, tot);
    vBase.copy(P.sp).addScaledVector(vDir, lama.emit + lama.len * lama.ext * 0.35);

    var dt = (P.t - precT) / 1000;
    if (salto || precT < 0 || dt <= 0 || dt > 0.25) { S.vPunta = 0; campN = 0; if (salto) tracciaN = 0; }
    else S.vPunta = S.vPunta * 0.5 + (vPunta.distanceTo(precPunta) / dt) * 0.5;
    precPunta.copy(vPunta); precT = P.t;

    var s = doc.saber;

    ombra.visible = doc.saber.shadow === 1 && lama.ext > 0.004;
    if (ombra.visible) {
      var ox = vDir.z, oz = -vDir.x, n = Math.sqrt(ox * ox + oz * oz);
      if (n < 1e-4) { ox = 1; oz = 0; n = 1; }
      var mz = 0.014 / n; ox *= mz; oz *= mz;
      var ax = P.sp.x - vDir.x * lama.emit * 0.8, az = P.sp.z - vDir.z * lama.emit * 0.8;
      ombraPos[0] = ax + ox; ombraPos[1] = 0.006; ombraPos[2] = az + oz;
      ombraPos[3] = ax - ox; ombraPos[4] = 0.006; ombraPos[5] = az - oz;
      ombraPos[6] = vPunta.x + ox; ombraPos[7] = 0.006; ombraPos[8] = vPunta.z + oz;
      ombraPos[9] = vPunta.x - ox; ombraPos[10] = 0.006; ombraPos[11] = vPunta.z - oz;
      ombraGeo.attributes.position.needsUpdate = true;
    }

    /* scia */
    var attiva = s.trail === 1 && lama.ext > 0.5;
    scia.visible = attiva;
    if (attiva) {
      var forza = Math.max(0, Math.min(1, (S.vPunta - s.trailMinMps) / (s.trailMinMps * 1.5 + 0.01)));
      var k = campTesta * 8;
      camp[k] = vBase.x; camp[k + 1] = vBase.y; camp[k + 2] = vBase.z;
      camp[k + 3] = vPunta.x; camp[k + 4] = vPunta.y; camp[k + 5] = vPunta.z;
      camp[k + 6] = P.t; camp[k + 7] = forza;
      campTesta = (campTesta + 1) % TRAIL_N;
      if (campN < TRAIL_N) campN++;
      var acceso = false;
      for (var i = 0; i < TRAIL_N; i++) {
        var j = i < campN ? ((campTesta - 1 - i + TRAIL_N * 2) % TRAIL_N) * 8 : ((campTesta - 1 + TRAIL_N) % TRAIL_N) * 8;
        var eta = (P.t - camp[j + 6]) / s.trailMs;
        var alfa = (i < campN && eta < 1) ? (1 - eta) * camp[j + 7] * (chiaro ? 0.55 : 0.8) : 0;
        if (alfa > 0.01) acceso = true;
        var q = i * 6;
        sciaPos[q] = camp[j]; sciaPos[q + 1] = camp[j + 1]; sciaPos[q + 2] = camp[j + 2];
        sciaPos[q + 3] = camp[j + 3]; sciaPos[q + 4] = camp[j + 4]; sciaPos[q + 5] = camp[j + 5];
        sciaA[i * 2] = alfa * 0.25; sciaA[i * 2 + 1] = alfa;
      }
      scia.visible = acceso;
      if (acceso) { sciaGeo.attributes.position.needsUpdate = true; sciaGeo.attributes.a.needsUpdate = true; }
    }

    /* traccia della punta */
    if (traccia.visible) {
      var maxEta = doc.debug.traceSec * 1000, via = 0;
      while (via < tracciaN && P.t - tracciaT[via] > maxEta) via++;
      if (tracciaN >= TRACE_MAX && via === 0) via = 1;
      if (via > 0) {
        tracciaPos.copyWithin(0, via * 3, tracciaN * 3);
        tracciaT.copyWithin(0, via, tracciaN);
        tracciaN -= via;
      }
      tracciaPos[tracciaN * 3] = vPunta.x; tracciaPos[tracciaN * 3 + 1] = vPunta.y; tracciaPos[tracciaN * 3 + 2] = vPunta.z;
      tracciaT[tracciaN] = P.t; tracciaN++;
      tracciaGeo.setDrawRange(0, tracciaN);
      tracciaGeo.attributes.position.needsUpdate = true;
    }

    if (mostraMani || av) VT.Pose.arto(P, doc.player, pSpalla, pGomito, pPolso);
    if (mostraMani) {
      stendi(avambraccio, pGomito, pPolso);
      stendi(omero, pGomito, pSpalla);
      gomito.position.copy(pGomito);
      spallaM.position.copy(pSpalla);
      corpo.position.copy(P.hp); corpo.rotation.y = P.ty;
      if (ombraBr.visible) {
        nastroOmbra(0, pSpalla.x, pSpalla.z, pGomito.x, pGomito.z, 0.045);
        nastroOmbra(4, pGomito.x, pGomito.z, pPolso.x, pPolso.z, 0.037);
        ellisseOmbra(0, pSpalla.x, pSpalla.z, 0.05, 0.05, 0);
        ellisseOmbra(1, pGomito.x, pGomito.z, 0.043, 0.043, 0);
        /* mano: il pugno attorno all'elsa, un po' allungato lungo la mano */
        ellisseOmbra(2, (pPolso.x + P.sp.x) / 2, (pPolso.z + P.sp.z) / 2, 0.055, 0.05, 0);
        /* busto, se disegnato: ellisse sotto spalle e petto */
        if (corpo.visible) {
          vSpalla.set(0, 0, 0.03).applyAxisAngle(ASSE_Y, P.ty).add(P.hp);
          ellisseOmbra(3, vSpalla.x, vSpalla.z, doc.player.shoulderX + 0.035, 0.11, P.ty);
        } else ellisseOmbra(3, P.hp.x, P.hp.z, 0, 0, 0);
        ombraBrGeo.attributes.position.needsUpdate = true;
      }
    }

    if (av) {
      var pl = doc.player;
      av.testa.position.copy(P.hp); av.testa.quaternion.copy(P.hq);
      av.busto.position.set(P.hp.x, P.hp.y - 0.47, P.hp.z); av.busto.rotation.y = P.ty;
      av.spalle.position.set(P.hp.x, P.hp.y + pl.shoulderY + 0.02, P.hp.z); av.spalle.rotation.y = P.ty;
      var hg = Math.max(0.1, P.hp.y - 0.75);
      av.gambe.scale.y = hg; av.gambe.position.set(P.hp.x, hg / 2, P.hp.z);
      av.mano.position.copy(P.sp);
      /* con mano e braccio disegnati il pallino non serve */
      av.mano.visible = !mostraMani;
      /* con spalle e petto disegnati, busto e spalle grigi del manichino si sovrapporrebbero */
      av.busto.visible = av.spalle.visible = !corpo.visible;
      av.braccioPos[0] = pSpalla.x; av.braccioPos[1] = pSpalla.y; av.braccioPos[2] = pSpalla.z;
      av.braccioPos[3] = pGomito.x; av.braccioPos[4] = pGomito.y; av.braccioPos[5] = pGomito.z;
      av.braccioPos[6] = pPolso.x; av.braccioPos[7] = pPolso.y; av.braccioPos[8] = pPolso.z;
      av.braccio.geometry.attributes.position.needsUpdate = true;
    }
  };
}

VT.Scena = Scena;
})();
