/* ==========================================================================
   ludo.js - ALLENAMENTO: un percorso di esercizi ispirato alla Forma 1 di
   LudoSport, dentro la Struttura. Niente tastiera ne' tocco: si comanda tutto
   con la spada.

     MENU        caselle davanti al giocatore; si sceglie TOCCANDOLE con la
                 spada virtuale (la lama e' spenta: se ne vede la traccia).
                 Spada puntata a terra per game.holdSec secondi = FINE.
     PRONTO      l'esercizio scelto e' descritto sul cartello; un ROLL della
                 spada (giro attorno al suo asse) accende la lama e lo avvia.
     IN CORSO    l'esercizio. Le scelte interne (quale croce, attacco o
                 difesa...) si fanno colpendo o toccando i riquadri.
     ESITO       risultato; RIPETI o MENU, sempre con la spada.
     Spada BASSA per game.holdSec secondi, fuori dal menu = torna al MENU.

   Tutto e' ancorato a dove il giocatore guarda quando si apre il menu: x a
   destra, y in alto, -z in avanti. Il telefono non misura gli spostamenti,
   quindi bersagli e avversario stanno a distanza fissa (game.dist).

   Questo file e' il telaio: gesti, cartelli, caselle, bersagli, attacchi in
   arrivo. Gli esercizi stanno in ludo-esercizi.js e usano solo quello che
   qui e' esposto su L.
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};
var GR = Math.PI / 180;
var ASSE_Y = new THREE.Vector3(0, 1, 0);

var PREDEF = { on: 1, holdSec: 10, rollDeg: 140, dist: 1.05, minVel: 1.6, guida: 1, suoni: 1 };

/* ------------------------------------------------------------- geometria */
var gA = new THREE.Vector3(), gB = new THREE.Vector3(), gC = new THREE.Vector3();
function distPuntoSeg(p, a, b) {
  gA.copy(b).sub(a);
  var l2 = gA.lengthSq(), t = l2 > 1e-9 ? gB.copy(p).sub(a).dot(gA) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return gB.copy(a).addScaledVector(gA, t).distanceTo(p);
}
/* distanza minima fra due segmenti (p1-q1, p2-q2) */
function distSegSeg(p1, q1, p2, q2) {
  var d1 = gA.copy(q1).sub(p1), d2 = gB.copy(q2).sub(p2), r = gC.copy(p1).sub(p2);
  var a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r), s, t;
  if (a < 1e-9 && e < 1e-9) return r.length();
  if (a < 1e-9) { s = 0; t = Math.max(0, Math.min(1, f / e)); }
  else {
    var c = d1.dot(r);
    if (e < 1e-9) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
    else {
      var b = d1.dot(d2), den = a * e - b * b;
      s = den > 1e-9 ? Math.max(0, Math.min(1, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
      else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (b - c) / a)); }
    }
  }
  var x = p1.x + d1.x * s - p2.x - d2.x * t, y = p1.y + d1.y * s - p2.y - d2.y * t, z = p1.z + d1.z * s - p2.z - d2.z * t;
  return Math.sqrt(x * x + y * y + z * z);
}

/* ---------------------------------------------------------------- cartelli
   Un piano con un canvas: righe = [[testo, altezza px, colore], ...]. Si
   ridisegna solo se il contenuto cambia. */
function Pannello(w, h, px) {
  var c = document.createElement('canvas');
  c.width = px; c.height = Math.max(16, Math.round(px * h / w));
  var x = c.getContext('2d');
  var tx = new THREE.CanvasTexture(c);
  tx.minFilter = THREE.LinearFilter; tx.generateMipmaps = false;
  var m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tx, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }));
  m.renderOrder = 6;
  m.userData.w = w; m.userData.h = h;
  var ultimo = null;
  m.scrivi = function (righe, sfondo, bordo) {
    var chiave = JSON.stringify([righe, sfondo, bordo]);
    if (chiave === ultimo) return;
    ultimo = chiave;
    var W = c.width, H = c.height, r = Math.min(W, H) * 0.12, i;
    x.clearRect(0, 0, W, H);
    x.beginPath();
    x.moveTo(r, 2); x.arcTo(W - 2, 2, W - 2, H - 2, r); x.arcTo(W - 2, H - 2, 2, H - 2, r);
    x.arcTo(2, H - 2, 2, 2, r); x.arcTo(2, 2, W - 2, 2, r); x.closePath();
    x.fillStyle = sfondo || 'rgba(10,18,28,0.84)'; x.fill();
    if (bordo) { x.lineWidth = Math.max(3, W / 90); x.strokeStyle = bordo; x.stroke(); }
    var tot = 0;
    for (i = 0; i < righe.length; i++) tot += righe[i][1] * 1.28;
    var y = (H - tot) / 2;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    for (i = 0; i < righe.length; i++) {
      var t = String(righe[i][0]), p = righe[i][1];
      x.font = '700 ' + p + 'px system-ui, "Segoe UI", Roboto, sans-serif';
      var lw = x.measureText(t).width, max = W - W * 0.08;
      if (lw > max) { p = Math.floor(p * max / lw); x.font = '700 ' + p + 'px system-ui, "Segoe UI", Roboto, sans-serif'; }
      x.fillStyle = righe[i][2] || '#ffffff';
      x.fillText(t, W / 2, y + righe[i][1] * 0.64);
      y += righe[i][1] * 1.28;
    }
    tx.needsUpdate = true;
  };
  m.libera = function () { tx.dispose(); m.geometry.dispose(); m.material.dispose(); };
  return m;
}

/* ------------------------------------------------------------------ suoni */
function Suoni() {
  var ac = null;
  this.sblocca = function () {
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch (e) { ac = null; }
  };
  function nota(f, dur, tipo, vol, quando, f2) {
    if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + (quando || 0);
    o.type = tipo || 'sine'; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.15, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  this.fai = function (tipo) {
    if (!ac) return;
    if (tipo === 'tocco') nota(660, 0.08, 'sine', 0.12);
    else if (tipo === 'scelta') { nota(520, 0.09, 'triangle', 0.14); nota(780, 0.12, 'triangle', 0.14, 0.09); }
    else if (tipo === 'accendi') nota(90, 0.55, 'sawtooth', 0.12, 0, 320);
    else if (tipo === 'spegni') nota(300, 0.45, 'sawtooth', 0.10, 0, 70);
    else if (tipo === 'colpo') { nota(880, 0.07, 'square', 0.10); nota(1320, 0.12, 'sine', 0.12, 0.05); }
    else if (tipo === 'parata') nota(1500, 0.16, 'square', 0.10, 0, 500);
    else if (tipo === 'errore') nota(170, 0.25, 'sawtooth', 0.13, 0, 110);
    else if (tipo === 'via') { nota(440, 0.1, 'sine', 0.12); nota(880, 0.25, 'sine', 0.14, 0.12); }
    else if (tipo === 'fine') { nota(660, 0.12, 'triangle', 0.13); nota(880, 0.12, 'triangle', 0.13, 0.13); nota(1100, 0.3, 'triangle', 0.14, 0.26); }
  };
}

/* ====================================================================== gioco
   opz: { sc, evento(nome, dati), fine(), doc() } */
function Ludo(opz) {
  var L = this, sc = opz.sc;
  var g = new THREE.Group(); g.visible = false; sc.scene.add(g);     /* tutto, ancorato */
  var gd = new THREE.Group(); g.add(gd);                              /* oggetti dell'esercizio */
  var O = new THREE.Vector3(), yaw = 0;
  var suoni = new Suoni();

  L.g = g; L.gd = gd; L.H = 1.62;
  L.stato = 'spento';              /* spento | menu | pronto | corso | esito */
  L.lama = false;                  /* la lama deve essere accesa? (lo legge play.js) */
  L.esercizi = VT.LudoEsercizi ? VT.LudoEsercizi(L) : [];
  L.distPuntoSeg = distPuntoSeg; L.distSegSeg = distSegSeg; L.Pannello = Pannello;

  function par(k) { var d = opz.doc().game; return d && d[k] !== undefined ? d[k] : PREDEF[k]; }
  L.par = par;
  L.suono = function (t) { if (par('suoni') === 1) suoni.fai(t); };
  L.sbloccaAudio = function () { suoni.sblocca(); };
  L.evento = function (a, dati) { opz.evento('ludo', Object.assign({ a: a }, dati || {})); };
  function vibra(p) { if (navigator.vibrate) { try { navigator.vibrate(p); } catch (e) {} } }
  L.vibra = vibra;

  /* ------------------------------------------------------- la lama, in locale */
  var dirW = new THREE.Vector3(), b1Prec = new THREE.Vector3(), haPrec = false;
  var qPrec = new THREE.Quaternion(), qD = new THREE.Quaternion(), dirPrec = new THREE.Vector3();
  var vGrezza = new THREE.Vector3(), vOm = new THREE.Vector3();
  L.b0 = new THREE.Vector3();      /* base della lama (uscita dall'elsa) */
  L.b1 = new THREE.Vector3();      /* punta, a lama intera anche se spenta */
  L.bm = new THREE.Vector3();      /* 30% della lama: sotto non conta come colpo */
  L.mano = new THREE.Vector3();
  L.dir = new THREE.Vector3();     /* direzione della lama */
  L.vTip = new THREE.Vector3();    /* velocita' della punta, m/s */
  L.omega = new THREE.Vector3();   /* velocita' angolare della lama, rad/s */
  L.vel = 0; L.el = 0; L.lamaOn = false; L.torsione = 0; L.oscilla = 0;

  function inLocale(v) { return v.sub(O).applyAxisAngle(ASSE_Y, -yaw); }
  function leggiLama(P, dt) {
    dirW.set(0, 1, 0).applyQuaternion(P.sq);
    var em = sc.lama.emit, len = sc.lama.len;
    inLocale(L.mano.copy(P.sp));
    inLocale(L.b0.copy(P.sp).addScaledVector(dirW, em));
    inLocale(L.b1.copy(P.sp).addScaledVector(dirW, em + len));
    L.bm.copy(L.b0).lerp(L.b1, 0.3);
    L.dir.copy(dirW).applyAxisAngle(ASSE_Y, -yaw);
    L.el = Math.asin(Math.max(-1, Math.min(1, dirW.y))) / GR;
    L.lamaOn = P.ext > 0.9;
    L.torsione = 0; L.oscilla = 0;
    if (haPrec && dt > 0) {
      vGrezza.copy(L.b1).sub(b1Prec).multiplyScalar(1 / dt);
      L.vTip.lerp(vGrezza, 0.6);
      /* rotazione dal fotogramma prima, nel frame della spada: la parte
         attorno a Y e' la torsione (roll), il resto e' l'oscillazione */
      qD.copy(qPrec).invert().multiply(P.sq);
      if (qD.w < 0) { qD.x = -qD.x; qD.y = -qD.y; qD.z = -qD.z; qD.w = -qD.w; }
      L.torsione = 2 * Math.atan2(qD.y, qD.w) / GR;
      vOm.crossVectors(dirPrec, L.dir);
      L.oscilla = Math.asin(Math.min(1, vOm.length())) / GR;
      L.omega.copy(vOm).multiplyScalar(1 / dt);
    } else { L.vTip.set(0, 0, 0); L.omega.set(0, 0, 0); }
    L.vel = L.vTip.length();
    b1Prec.copy(L.b1); qPrec.copy(P.sq); dirPrec.copy(L.dir); haPrec = true;
  }

  /* traccia della lama spenta: la "spada virtuale" con cui si tocca */
  var traccia = new THREE.Group();
  (function () {
    var mt = new THREE.MeshBasicMaterial({ color: 0x35c8ff, transparent: true, opacity: 0.38, depthWrite: false, fog: false });
    var asta = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 8), mt);
    asta.position.y = 0.5; traccia.add(asta);
    var punta = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 8), new THREE.MeshBasicMaterial({ color: 0x35c8ff, fog: false }));
    punta.position.y = 1; traccia.add(punta);
    traccia.visible = false;
    sc.saber.add(traccia);
  })();

  /* --------------------------------------------------------------- cartello */
  /* grande e con righe corte (max ~28 caratteri): nel visore ogni occhio ha
     pochi pixel per grado, un testo fitto non si legge */
  var cartello = Pannello(2.2, 0.9, 1024);
  g.add(cartello);
  var cart = { titolo: '', righe: [], piede: '', colPiede: '#9fb4c8' };
  function disegnaCartello() {
    var r = [[cart.titolo, 84, '#ffffff']], i;
    for (i = 0; i < cart.righe.length; i++) r.push([cart.righe[i], 58, '#d5e2ee']);
    if (cart.piede) r.push([cart.piede, 44, cart.colPiede]);
    cartello.scrivi(r);
  }
  L.cartello = function (titolo, righe, piede) {
    cart.titolo = titolo; cart.righe = righe || []; cart.piede = piede || ''; cart.colPiede = '#9fb4c8';
    disegnaCartello();
  };
  L.piede = function (t, col) { if (cart.piede === t) return; cart.piede = t; cart.colPiede = col || '#9fb4c8'; disegnaCartello(); };
  /* titolo e righe, lasciando il piede (le istruzioni per uscire) com'e' */
  L.testo = function (titolo, righe) { cart.titolo = titolo; cart.righe = righe || []; disegnaCartello(); };

  /* fumetti: giudizi che compaiono dove e' successo qualcosa e svaniscono */
  var fumetti = [];
  L.fumetto = function (testo, col, pos) {
    var f = null, i;
    for (i = 0; i < fumetti.length; i++) if (fumetti[i].t <= 0) { f = fumetti[i]; break; }
    if (!f) {
      if (fumetti.length >= 3) f = fumetti[0];
      else { f = { m: Pannello(0.62, 0.14, 384), t: 0 }; g.add(f.m); fumetti.push(f); }
    }
    f.m.scrivi([[testo, 54, col || '#ffffff']], 'rgba(10,18,28,0.78)');
    f.m.position.set(pos ? pos.x : 0, pos ? pos.y + 0.2 : L.H + 0.05, pos ? pos.z + 0.08 : -0.9);
    f.m.visible = true; f.m.material.opacity = 1; f.t = 0.9;
  };
  function aggiornaFumetti(dt) {
    for (var i = 0; i < fumetti.length; i++) {
      var f = fumetti[i];
      if (f.t <= 0) continue;
      f.t -= dt; f.m.position.y += dt * 0.12;
      f.m.material.opacity = Math.max(0, Math.min(1, f.t / 0.35));
      if (f.t <= 0) f.m.visible = false;
    }
  }

  /* ---------------------------------------------------------------- caselle
   Riquadri che si scelgono con la spada: TENENDOCI dentro la punta per
   TOCCO_S secondi, oppure (a lama accesa) attraversandoli con un colpo. */
  var TOCCO_S = 0.7, ARMO_S = 0.5;
  var vT = new THREE.Vector3(), vT0 = new THREE.Vector3();
  function casella(testi, w, h, x, y, z, rotY, colore) {
    var m = Pannello(w, h, 320);
    m.position.set(x, y, z); m.rotation.y = rotY || 0;
    var barra = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.022),
      new THREE.MeshBasicMaterial({ color: 0x2fd67b, fog: false, depthWrite: false, transparent: true }));
    barra.position.set(0, -h / 2 - 0.022, 0.002); barra.scale.x = 0.001; barra.renderOrder = 7;
    m.add(barra);
    var c = { m: m, barra: barra, t: 0, testi: testi, colore: colore || '#35c8ff', acceso: null, nata: 0, fuori: false };
    disegnaCasella(c, false);
    return c;
  }
  function disegnaCasella(c, acceso) {
    if (c.acceso === acceso) return;
    c.acceso = acceso;
    var r = [[c.testi[0], 58, '#ffffff']];
    if (c.testi[1]) r.push([c.testi[1], 34, '#b9cbdc']);
    c.m.scrivi(r, acceso ? 'rgba(16,58,84,0.94)' : 'rgba(10,18,28,0.84)', acceso ? '#7fe0ff' : c.colore);
  }
  /* ritorna l'indice della casella scelta in questo fotogramma, o -1 */
  function provaCaselle(lista, dt, nowS) {
    var scelta = -1;
    for (var i = 0; i < lista.length; i++) {
      var c = lista[i], m = c.m;
      if (!c.nata) c.nata = nowS;
      /* la lama (dal 30% alla punta) nel frame della casella: la tocca se
         la attraversa, o se la punta le sta a meno di 10 cm. Cosi' non conta
         a che distanza si tiene la mano. */
      vT.copy(L.b1).sub(m.position).applyAxisAngle(ASSE_Y, -m.rotation.y);
      vT0.copy(L.bm).sub(m.position).applyAxisAngle(ASSE_Y, -m.rotation.y);
      var hw = m.userData.w / 2 + 0.02, hh = m.userData.h / 2 + 0.02, dentro = false;
      if (vT.z * vT0.z < 0) {
        var u = vT0.z / (vT0.z - vT.z);
        dentro = Math.abs(vT0.x + (vT.x - vT0.x) * u) < hw && Math.abs(vT0.y + (vT.y - vT0.y) * u) < hh;
      } else dentro = Math.abs(vT.z) < 0.10 && Math.abs(vT.x) < hw && Math.abs(vT.y) < hh;
      /* vale solo se la punta ci ENTRA: una casella che compare gia' sotto
         la punta non deve scegliersi da sola */
      if (!dentro) c.fuori = true;
      var armata = c.fuori && nowS - c.nata > ARMO_S;
      if (dentro && armata) { if (c.t === 0) L.suono('tocco'); c.t += dt; } else c.t = Math.max(0, c.t - dt * 2);
      disegnaCasella(c, dentro);
      c.barra.scale.x = Math.max(0.001, Math.min(1, c.t / TOCCO_S));
      var colpo = armata && L.lamaOn && L.vel > par('minVel') && distPuntoSeg(m.position, L.bm, L.b1) < 0.13;
      if (scelta < 0 && (c.t >= TOCCO_S || colpo)) scelta = i;
    }
    return scelta;
  }
  function liberaCaselle(lista) {
    for (var i = 0; i < lista.length; i++) {
      var m = lista[i].m;
      if (m.parent) m.parent.remove(m);
      lista[i].barra.geometry.dispose(); lista[i].barra.material.dispose(); m.libera();
    }
    lista.length = 0;
  }

  /* una domanda dentro un esercizio: riquadri da colpire o toccare */
  var domanda = null;
  L.chiedi = function (titolo, opzioni, fatto) {
    var n = opzioni.length, w = n > 3 ? 0.36 : 0.44, passo = n > 3 ? 20 : 25, i;
    domanda = { caselle: [], fatto: fatto, opzioni: opzioni };
    for (i = 0; i < n; i++) {
      var a = (i - (n - 1) / 2) * passo * GR, r = 1.15;
      var c = casella(Array.isArray(opzioni[i]) ? opzioni[i] : [opzioni[i]], w, 0.2, r * Math.sin(a), L.H + 0.12, -r * Math.cos(a), -a, '#ffd43b');
      g.add(c.m); domanda.caselle.push(c);
    }
    L.cartello(titolo, ['Colpisci o tocca un riquadro'], cart.piede);
  };
  function chiudiDomanda() { if (domanda) { liberaCaselle(domanda.caselle); domanda = null; } }

  /* ------------------------------------------------------- oggetti condivisi */
  function svuota(gr) {
    while (gr.children.length) {
      var o = gr.children[0];
      gr.remove(o);
      o.traverse(function (k) {
        if (k.libera) k.libera();
        else { if (k.geometry) k.geometry.dispose(); if (k.material) k.material.dispose(); }
      });
    }
  }
  L.pulisci = function () { svuota(gd); L.bersagli.length = 0; L.attacchi.length = 0; };

  /* la sagoma su cui si portano i colpi (e che, negli esercizi di difesa e
     nell'assalto, attacca) */
  L.sagoma = function (colore) {
    var s = new THREE.Group(), H = L.H;
    var mt = new THREE.MeshLambertMaterial({ color: colore || 0x56657a, transparent: true, opacity: 0.6 });
    var testa = new THREE.Mesh(new THREE.SphereGeometry(0.11, 18, 14), mt); testa.position.y = H; s.add(testa);
    var busto = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.14, 0.62, 18), mt); busto.position.y = H - 0.48; s.add(busto);
    var gambe = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.10, Math.max(0.2, H - 0.82), 14), mt);
    gambe.position.y = (H - 0.82) / 2; s.add(gambe);
    s.position.set(0, 0, -par('dist') - 0.14);
    gd.add(s);
    return s;
  };

  /* ------------------------------------------------------------- bersagli
   Un colpo da portare: un disco sulla sagoma con la freccia che dice da che
   parte deve passare la lama. def: { nome, T:[x, dy], d:[dx, dy] | null }.
   dy e' rispetto all'altezza degli occhi. */
  L.bersagli = [];
  var RAGGIO = 0.17;
  L.bersaglio = function (def, opz2) {
    opz2 = opz2 || {};
    var col = opz2.colore || 0xffb000;
    var b = { def: def, g: new THREE.Group(), dentro: false, pos: new THREE.Vector3(def.T[0], L.H + def.T[1], -par('dist')),
              dir: def.d ? new THREE.Vector2(def.d[0], def.d[1]).normalize() : null, nato: 0, vivo: true };
    var disco = new THREE.Mesh(new THREE.RingGeometry(opz2.raggio ? opz2.raggio * 0.55 : 0.07, opz2.raggio || 0.12, 28),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, side: THREE.DoubleSide, fog: false, depthWrite: false }));
    b.g.add(disco); b.disco = disco;
    if (b.dir) {
      /* freccia lungo la direzione del taglio, centrata sul bersaglio */
      var fr = new THREE.Group(), mf = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
      var asta = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.022, 0.006), mf);
      var punta = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.1, 12), mf);
      punta.rotation.z = -Math.PI / 2; punta.position.x = 0.26;
      fr.add(asta); fr.add(punta);
      fr.rotation.z = Math.atan2(b.dir.y, b.dir.x); fr.position.z = 0.012;
      b.g.add(fr);
    }
    if (opz2.etichetta !== false) {
      var et = Pannello(0.42, 0.085, 320);
      et.scrivi([[opz2.testo || def.nome, 50, '#ffffff']], 'rgba(10,18,28,0.8)');
      et.position.set(0, 0.2, 0.01);
      b.g.add(et);
    }
    b.g.position.copy(b.pos);
    if (opz2.spento) { disco.material.opacity = 0.28; }
    gd.add(b.g); L.bersagli.push(b);
    return b;
  };
  L.togliBersaglio = function (b) {
    b.vivo = false;
    var i = L.bersagli.indexOf(b); if (i >= 0) L.bersagli.splice(i, 1);
    gd.remove(b.g);
    b.g.traverse(function (k) { if (k.libera) k.libera(); else { if (k.geometry) k.geometry.dispose(); if (k.material) k.material.dispose(); } });
  };
  /* null = niente; altrimenti { ok, motivo, vel, qual } nel fotogramma in cui
     la lama entra nel bersaglio */
  var v2 = new THREE.Vector2();
  L.provaColpo = function (b) {
    if (!L.lamaOn || !b.vivo) return null;
    var d = distPuntoSeg(b.pos, L.bm, L.b1);
    if (d > RAGGIO + 0.08) { b.dentro = false; return null; }
    if (d > RAGGIO || b.dentro) return null;
    b.dentro = true;
    if (L.vel < par('minVel')) return { ok: false, motivo: 'PIU\' DECISO', vel: L.vel, qual: 0 };
    var q = 1;
    if (b.dir) {
      v2.set(L.vTip.x, L.vTip.y);
      var n = v2.length();
      q = n > 1e-3 ? v2.dot(b.dir) / n : 0;
      if (q < 0.5) return { ok: false, motivo: 'DIREZIONE', vel: L.vel, qual: q };
    }
    return { ok: true, vel: L.vel, qual: q };
  };

  /* ---------------------------------------------------- attacchi in arrivo
   La lama dell'avversario: parte caricata e cala sul giocatore in durMs.
   def: { nome, parata, B:[x, dy, z] punta all'impatto, P:[x, dy, z] mano
   dell'avversario, W:[x, y, z] direzione della lama caricata,
   guida:[[x,dy,z] mano, [x,dy,z] punta] }.
   La parata riesce se, nell'ultimo tratto, la lama accesa del giocatore
   incrocia la linea d'impatto entro PARATA_M. */
  L.attacchi = [];
  var PARATA_M = 0.15;
  var mLame = {}, mGuida = null;
  function matLama(colore) {
    var k = colore === undefined ? 0xff3b30 : colore;
    return mLame[k] || (mLame[k] = new THREE.MeshBasicMaterial({ color: k, fog: false }));
  }
  function cilindro(mat, raggio) {
    var c = new THREE.Mesh(new THREE.CylinderGeometry(raggio, raggio, 1, 10), mat);
    c.frustumCulled = false; return c;
  }
  var vS = new THREE.Vector3();
  function stendi(m, a, b) {
    vS.copy(b).sub(a);
    var l = vS.length() || 1e-4;
    m.position.copy(a).addScaledVector(vS, 0.5);
    m.quaternion.setFromUnitVectors(ASSE_Y, vS.multiplyScalar(1 / l));
    m.scale.y = l;
  }
  /* un'asta libera per gli esercizi (la lama dell'avversario in guardia) */
  L.asta = function (colore, raggio) { var m = cilindro(matLama(colore), raggio || 0.013); gd.add(m); return m; };
  L.stendi = stendi;
  /* opz3: { colore, doppia } - doppia = bastone a due lame: la seconda esce
     dalla mano dalla parte opposta */
  L.attacco = function (def, durMs, conGuida, nowMs, opz3) {
    opz3 = opz3 || {};
    mGuida = mGuida || new THREE.MeshBasicMaterial({ color: 0x35c8ff, transparent: true, opacity: 0.42, fog: false, depthWrite: false });
    var H = L.H, dz = -(par('dist') - 1.05);
    var a = { def: def, t0: nowMs, dur: durMs, dmin: 9, esito: null, g: new THREE.Group(),
              piv: new THREE.Vector3(def.P ? def.P[0] : 0, H + (def.P ? def.P[1] : -0.30), (def.P ? def.P[2] : -1.15) + dz),
              B: new THREE.Vector3(def.B[0], H + def.B[1], def.B[2]) };
    a.lung = a.B.distanceTo(a.piv);
    a.dirB = a.B.clone().sub(a.piv).normalize();
    a.dirW = new THREE.Vector3(def.W[0], def.W[1], def.W[2]).normalize();
    a.qW = new THREE.Quaternion().setFromUnitVectors(ASSE_Y, a.dirW);
    a.qB = new THREE.Quaternion().setFromUnitVectors(ASSE_Y, a.dirB);
    a.imp0 = a.B.clone().addScaledVector(a.dirB, -Math.min(0.75, a.lung));   /* linea d'impatto */
    a.lama = cilindro(matLama(opz3.colore), 0.013); a.g.add(a.lama);
    a.punta = new THREE.Vector3();
    if (opz3.doppia) { a.lama2 = cilindro(matLama(opz3.colore), 0.013); a.g.add(a.lama2); a.coda = new THREE.Vector3(); }
    if (conGuida && def.guida) {
      var gm = cilindro(mGuida, 0.016);
      stendi(gm, new THREE.Vector3(def.guida[0][0], H + def.guida[0][1], def.guida[0][2]),
                 new THREE.Vector3(def.guida[1][0], H + def.guida[1][1], def.guida[1][2]));
      a.g.add(gm);
    }
    gd.add(a.g); L.attacchi.push(a);
    return a;
  };
  var qA = new THREE.Quaternion();
  /* avanza l'attacco; ritorna null finche' e' in volo, poi 'parata' | 'colpito' */
  L.avanzaAttacco = function (a, nowMs) {
    if (a.esito) return a.esito;
    var u = Math.max(0, (nowMs - a.t0) / a.dur);
    /* carica (55% del tempo, quasi ferma) poi il colpo, che accelera */
    var s = u < 0.55 ? 0.06 * (u / 0.55) : 0.06 + 0.94 * Math.pow((Math.min(1, u) - 0.55) / 0.45, 2);
    qA.copy(a.qW).slerp(a.qB, s);
    a.punta.set(0, 1, 0).applyQuaternion(qA).multiplyScalar(a.lung).add(a.piv);
    stendi(a.lama, a.piv, a.punta);
    if (a.lama2) { a.coda.copy(a.piv).multiplyScalar(2).sub(a.punta).lerp(a.piv, 0.22); stendi(a.lama2, a.piv, a.coda); }
    if (u > 0.72 && L.lamaOn) a.dmin = Math.min(a.dmin, distSegSeg(L.b0, L.b1, a.imp0, a.B));
    if (u >= 1) a.esito = a.dmin < PARATA_M ? 'parata' : 'colpito';
    return a.esito;
  };
  L.togliAttacco = function (a) {
    var i = L.attacchi.indexOf(a); if (i >= 0) L.attacchi.splice(i, 1);
    gd.remove(a.g);
    a.g.traverse(function (k) { if (k.libera) k.libera(); else if (k.geometry) k.geometry.dispose(); });
  };

  /* ------------------------------------------------------------------ menu */
  var caselleMenu = [], corrente = null, tBasso = 0, rollSomma = 0, rollOsc = 0, tStato = 0, ultimoPiede = -1;
  var ROLL_TAU = 0.8, ROLL_MORTO = 60, ROLL_RAPPORTO = 1.5;

  function ancora(P) {
    O.set(P.hp.x, 0, P.hp.z);
    yaw = VT.Pose.imbardata(P.hq);
    g.position.copy(O); g.rotation.y = yaw;
    L.H = P.hp.y;
    cartelloLato = null; mettiCartello(false);
    haPrec = false;
  }
  /* durante l'esercizio il cartello sta di lato, girato verso il giocatore:
     al centro coprirebbe i colpi alti e la lama-guida delle parate */
  var cartelloLato = null;
  function mettiCartello(lato) {
    if (lato === cartelloLato) return;
    cartelloLato = lato;
    if (lato) { cartello.position.set(-1.15, L.H + 0.42, -1.55); cartello.rotation.y = 36 * GR; cartello.scale.setScalar(0.62); }
    else { cartello.position.set(0, L.H + 0.88, -1.9); cartello.rotation.y = 0; cartello.scale.setScalar(1); }
  }

  function vaiMenu(P, motivo) {
    chiudiDomanda(); L.pulisci(); liberaCaselle(caselleMenu);
    if (corrente && corrente.fine) corrente.fine(L);
    corrente = null;
    if (L.lama) L.suono('spegni');
    L.lama = false; L.stato = 'menu'; tBasso = 0; tStato = 0; ultimoPiede = -1;
    ancora(P);
    g.visible = true;
    var n = L.esercizi.length, perRiga = 4, i;
    for (i = 0; i < n; i++) {
      var riga = Math.floor(i / perRiga), col = i % perRiga, inRiga = Math.min(perRiga, n - riga * perRiga);
      /* piu' in alto della posa di riposo della spada: per toccare una
         casella bisogna alzare la punta apposta */
      var a = (col - (inRiga - 1) / 2) * 23 * GR, r = 1.15;
      var c = casella([L.esercizi[i].nome, L.esercizi[i].sotto], 0.42, 0.26, r * Math.sin(a), L.H + 0.14 - riga * 0.34, -r * Math.cos(a), -a, L.esercizi[i].colore);
      g.add(c.m); caselleMenu.push(c);
    }
    L.cartello('FORMA 1', ['Tocca una casella', 'con la punta della spada'], piedeMenu());
    L.evento('menu', { da: motivo || '' });
  }

  function scegli(i) {
    liberaCaselle(caselleMenu);
    corrente = L.esercizi[i];
    L.stato = 'pronto'; tBasso = 0; rollSomma = 0; rollOsc = 0; tStato = 0; ultimoPiede = -1;
    L.cartello(corrente.titolo || corrente.nome, corrente.descr.concat(['RUOTA LA SPADA: si accende']), piedeFuori());
    L.suono('scelta'); vibra(30);
    L.evento('scelto', { es: corrente.id });
  }

  function inizia(nowMs) {
    L.lama = true; L.stato = 'corso'; tBasso = 0; tStato = 0; ultimoPiede = -1;
    L.suono('accendi'); vibra([30, 40, 60]);
    L.evento('inizio', { es: corrente.id });
    L.piede(piedeFuori());
    corrente.avvia(L, nowMs);
  }

  /* fine dell'esercizio: righe = il risultato */
  L.esito = function (righe, dati) {
    L.pulisci(); chiudiDomanda();
    L.stato = 'esito'; tStato = 0;
    L.suono('fine'); vibra([40, 60, 40, 60, 80]);
    L.evento('fine', Object.assign({ es: corrente.id }, dati || {}));
    var titolo = 'RISULTATO';
    L.chiedi(titolo, ['RIPETI', 'MENU'], function (k, P, nowMs) {
      if (k === 0) { L.stato = 'corso'; L.piede(piedeFuori()); corrente.avvia(L, nowMs); }
      else vaiMenu(P, 'esito');
    });
    L.cartello(titolo, righe, cart.piede);
  };

  function piedeMenu() { return 'Spada a terra ' + par('holdSec') + ' s: fine'; }
  function piedeFuori() { return 'Spada bassa ' + par('holdSec') + ' s: menu'; }

  /* spada tenuta sotto `soglia` gradi: secondi accumulati */
  function tenuta(dt, soglia) {
    if (L.el < soglia) tBasso += dt;
    else if (L.el > soglia + 6) tBasso = 0;
    return tBasso;
  }
  function contoPiede(resta, testo) {
    var s = Math.ceil(resta);
    if (s === ultimoPiede) return;
    ultimoPiede = s;
    L.piede(testo + ' ' + s + '…', '#ffd43b');
    L.suono('tocco');
  }

  /* -------------------------------------------------------------- ciclo
   pronto = il giocatore e' dentro e la spada e' affidabile (countdown
   finito, eventuale riallineamento fatto). */
  L.attivo = function () { return L.stato !== 'spento'; };

  L.spegni = function () {
    if (L.stato === 'spento') return;
    chiudiDomanda(); L.pulisci(); liberaCaselle(caselleMenu);
    if (corrente && corrente.fine) corrente.fine(L);
    corrente = null; L.stato = 'spento'; L.lama = false;
    g.visible = false; traccia.visible = false;
  };

  L.aggiorna = function (P, dt, nowMs, pronto) {
    if (par('on') !== 1) { L.spegni(); return; }
    if (!(dt > 0)) dt = 0;
    if (!pronto) { if (L.stato === 'spento') return; leggiLama(P, 0); return; }
    if (L.stato === 'spento') vaiMenu(P, 'ingresso');
    leggiLama(P, dt);
    aggiornaFumetti(dt);
    tStato += dt;
    mettiCartello(L.stato === 'corso' && !domanda);
    /* la scena ricostruisce la spada a ogni modifica: la traccia va rimessa */
    if (traccia.parent !== sc.saber) sc.saber.add(traccia);
    traccia.visible = !L.lamaOn && P.ext < 0.5;
    traccia.scale.y = sc.lama.emit + sc.lama.len;

    var tieni = par('holdSec'), t;

    if (L.stato === 'menu') {
      t = tenuta(dt, -55);
      if (t > 1.5) contoPiede(tieni - t, 'FINE TRA');
      else if (ultimoPiede >= 0) { ultimoPiede = -1; L.piede(piedeMenu()); }
      if (t >= tieni) { L.evento('termina'); L.suono('spegni'); L.spegni(); opz.fine(); return; }
      var k = provaCaselle(caselleMenu, dt, nowMs / 1000);
      if (k >= 0) scegli(k);
      return;
    }

    /* fuori dal menu: spada bassa = si torna al menu */
    t = tenuta(dt, -40);
    if (t > 1.5) contoPiede(tieni - t, 'MENU TRA');
    else if (ultimoPiede >= 0) { ultimoPiede = -1; L.piede(piedeFuori()); }
    if (t >= tieni) { L.evento('esce', { es: corrente ? corrente.id : '' }); vaiMenu(P, 'spada bassa'); return; }

    if (L.stato === 'pronto') {
      /* ROLL: torsione attorno all'asse della spada accumulata nell'ultimo
         secondo, SENZA segno (il polso gira e torna: col segno si
         annullava), contro l'oscillazione della lama nello stesso tempo.
         Vale se la torsione raggiunge game.rollDeg e prevale sull'oscillazione:
         un fendente oscilla molto e torce poco. Sotto ROLL_MORTO gradi/s
         e' tremolio e non si conta.
         (Sessione 20261116_221323: i roll veri erano ~150 gradi in 0,1 s con
         la lama che intanto sbandava a 350 gradi/s; la vecchia regola
         azzerava tutto oltre 260 gradi/s di oscillazione e non partiva mai.) */
      if (dt > 0) {
        var kR = Math.exp(-dt / ROLL_TAU), tors = Math.abs(L.torsione);
        rollSomma = rollSomma * kR + (tors / dt > ROLL_MORTO ? tors : 0);
        rollOsc = rollOsc * kR + L.oscilla;
      }
      if (tStato > 0.6 && rollSomma >= par('rollDeg') && rollSomma >= ROLL_RAPPORTO * rollOsc) inizia(nowMs);
      return;
    }

    if (domanda) {
      var s = provaCaselle(domanda.caselle, dt, nowMs / 1000);
      if (s >= 0) {
        var fatto = domanda.fatto;
        chiudiDomanda(); L.suono('scelta'); vibra(30);
        fatto(s, P, nowMs);
      }
      return;
    }
    if (L.stato === 'corso' && corrente) corrente.aggiorna(L, dt, nowMs);
  };
}

VT.Ludo = Ludo;
VT.LudoPredef = PREDEF;
})();
