/* ==========================================================================
   fusion.js - da gyro+accel al quaternione che si applica al gruppo `saber`
   del Trainer.

   Qui c'e' tutta la matematica dell'orientamento, e nient'altro: niente DOM,
   niente BLE, niente three.js. Si prova da console con numeri finti.

   ---------------------------------------------------------------------------
   I QUATTRO SISTEMI DI RIFERIMENTO, E PERCHE' SONO QUATTRO
   ---------------------------------------------------------------------------
   B  corpo (sensore).   +Y = lama, dall'elsa verso la punta. Destrorso.
                         Confermato dall'utente e coerente col firmware
                         (clashsensor.h, _bladeAxisIndex=1, sign=+1).
   W  mondo.             +Z = alto (opposto alla gravita'). Azimut arbitrario:
                         senza magnetometro lo yaw non ha uno zero assoluto e
                         deriva. E' la STESSA convenzione della fusione di
                         bordo (lsm6ds3::_updateFusion), cosi' il quaternione
                         del firmware e quello calcolato qui sono
                         intercambiabili.
   M  modello.           +Y = lama (i cilindri di three.js sono nativamente su
                         Y). +Z scelto in modo che il re-zero dia l'IDENTITA':
                         vedi costruisciQMB().
   C  giocatore.         +X destra, +Y alto, -Z in avanti, dove "avanti" e'
                         quello fissato dall'ultimo re-zero o ricentraggio.
                         NON e' il frame della testa: la testa ruota, questo
                         no. E' il Trainer a portare l'uscita nella scena
                         (con lo yaw che la testa aveva al re-zero) e poi nel
                         frame di `head`, di cui `saber` e' figlio: vedi
                         aggiornaSpada() in index.html. Copiare l'uscita
                         direttamente su `saber` faceva girare la spada
                         INSIEME alla testa (errore di 28 gradi a 30 gradi
                         di rotazione, fendente invertito a 90).

   La catena e':   qSaber = qWC * qBW * qMB*
   dove R(qBW): B->W (la fusione), R(qMB): B->M (la calibrazione della spada),
   R(qWC): W->C (dove guarda il giocatore). La derivazione sta nel commento
   sopra aggiornaUscita().

   Convenzione dei quaternioni in questo file: {w,x,y,z}, R(q) porta le
   coordinate DAL frame di partenza a quello d'arrivo, v' = q (x) v (x) q*.
   L'uscita pubblica e' {x,y,z,w}, cioe' l'ordine di THREE.Quaternion.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};

var DEG2RAD = Math.PI / 180;

/* ==========================================================================
   ALGEBRA
   ========================================================================== */
function v3(x, y, z) { return { x: x, y: y, z: z }; }
function vAdd(a, b) { return v3(a.x + b.x, a.y + b.y, a.z + b.z); }
function vSub(a, b) { return v3(a.x - b.x, a.y - b.y, a.z - b.z); }
function vScale(a, s) { return v3(a.x * s, a.y * s, a.z * s); }
function vDot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
function vCross(a, b) {
  return v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}
function vLen(a) { return Math.sqrt(vDot(a, a)); }
function vNorm(a) {
  var n = vLen(a);
  return n > 1e-9 ? vScale(a, 1 / n) : v3(0, 0, 0);
}

function qId() { return { w: 1, x: 0, y: 0, z: 0 }; }
function qConj(q) { return { w: q.w, x: -q.x, y: -q.y, z: -q.z }; }
function qMul(a, b) {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w
  };
}
function qNorm(q) {
  var n = Math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z);
  if (n < 1e-9) return qId();
  n = 1 / n;
  return { w: q.w * n, x: q.x * n, y: q.y * n, z: q.z * n };
}
/* Ruota un vettore: v' = q (x) v (x) q*. Forma espansa, senza costruire il
   quaternione puro: e' il calcolo piu' frequente di tutto il ciclo. */
function qRot(q, v) {
  var tx = 2 * (q.y * v.z - q.z * v.y);
  var ty = 2 * (q.z * v.x - q.x * v.z);
  var tz = 2 * (q.x * v.y - q.y * v.x);
  return v3(
    v.x + q.w * tx + (q.y * tz - q.z * ty),
    v.y + q.w * ty + (q.z * tx - q.x * tz),
    v.z + q.w * tz + (q.x * ty - q.y * tx)
  );
}

/* Quaternione da una matrice di rotazione data per RIGHE: m0, m1, m2 sono i
   vettori tali che v' = (m0.v, m1.v, m2.v). Shepperd: si parte dalla
   componente piu' grande, cosi' non si divide mai per un numero vicino a
   zero (la formula "classica" con q.w al denominatore esplode a 180 gradi). */
function qFromRows(m0, m1, m2) {
  var t = m0.x + m1.y + m2.z, q, s;
  if (t > 0) {
    s = Math.sqrt(t + 1) * 2;
    q = { w: 0.25 * s, x: (m2.y - m1.z) / s, y: (m0.z - m2.x) / s, z: (m1.x - m0.y) / s };
  } else if (m0.x > m1.y && m0.x > m2.z) {
    s = Math.sqrt(1 + m0.x - m1.y - m2.z) * 2;
    q = { w: (m2.y - m1.z) / s, x: 0.25 * s, y: (m0.y + m1.x) / s, z: (m0.z + m2.x) / s };
  } else if (m1.y > m2.z) {
    s = Math.sqrt(1 + m1.y - m0.x - m2.z) * 2;
    q = { w: (m0.z - m2.x) / s, x: (m0.y + m1.x) / s, y: 0.25 * s, z: (m1.z + m2.y) / s };
  } else {
    s = Math.sqrt(1 + m2.z - m0.x - m1.y) * 2;
    q = { w: (m1.x - m0.y) / s, x: (m0.z + m2.x) / s, y: (m1.z + m2.y) / s, z: 0.25 * s };
  }
  return qNorm(q);
}

/* Rotazione di arco minimo che porta a su b (entrambi unitari). */
function qFromTo(a, b) {
  var d = vDot(a, b);
  if (d > 0.999999) return qId();
  if (d < -0.999999) {
    /* Opposti: l'asse non e' definito, una perpendicolare qualsiasi va bene. */
    var ax = vCross(v3(1, 0, 0), a);
    if (vLen(ax) < 1e-6) ax = vCross(v3(0, 1, 0), a);
    ax = vNorm(ax);
    return { w: 0, x: ax.x, y: ax.y, z: ax.z };
  }
  var c = vCross(a, b);
  return qNorm({ w: 1 + d, x: c.x, y: c.y, z: c.z });
}

function qSlerp(a, b, t) {
  var cos = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
  var bb = b;
  if (cos < 0) { cos = -cos; bb = { w: -b.w, x: -b.x, y: -b.y, z: -b.z }; }
  if (cos > 0.9995) {
    return qNorm({
      w: a.w + (bb.w - a.w) * t, x: a.x + (bb.x - a.x) * t,
      y: a.y + (bb.y - a.y) * t, z: a.z + (bb.z - a.z) * t
    });
  }
  var th = Math.acos(cos), s = Math.sin(th);
  var k0 = Math.sin((1 - t) * th) / s, k1 = Math.sin(t * th) / s;
  return {
    w: a.w * k0 + bb.w * k1, x: a.x * k0 + bb.x * k1,
    y: a.y * k0 + bb.y * k1, z: a.z * k0 + bb.z * k1
  };
}

/* ==========================================================================
   RILEVATORE DI QUIETE
   Finestra mobile su cui si calcola la deviazione standard per asse. Usato
   sia dalla calibrazione (per convalidare le pose) sia dall'aggiornamento
   silenzioso del bias. Sta qui perche' i due usi devono misurare la stessa
   cosa allo stesso modo.
   ========================================================================== */
function Stillness(windowMs) {
  this.windowMs = windowMs;
  this.buf = [];
}
Stillness.prototype.setWindow = function (ms) {
  if (ms !== this.windowMs) { this.windowMs = ms; this.buf.length = 0; }
};
Stillness.prototype.push = function (tMs, p) {
  this.buf.push({ t: tMs, gx: p.gx, gy: p.gy, gz: p.gz, ax: p.ax, ay: p.ay, az: p.az });
  var limite = tMs - this.windowMs;
  while (this.buf.length && this.buf[0].t < limite) this.buf.shift();
};
/* Ritorna null finche' la finestra non e' piena abbastanza: con due campioni
   la deviazione standard e' quasi sempre minuscola e convaliderebbe una posa
   che non e' mai stata ferma. */
Stillness.prototype.stats = function () {
  var n = this.buf.length;
  if (n < 8) return null;
  var k, s, m, d, i, r = {};
  var campi = ['gx', 'gy', 'gz', 'ax', 'ay', 'az'];
  for (k = 0; k < campi.length; k++) {
    var c = campi[k];
    s = 0; for (i = 0; i < n; i++) s += this.buf[i][c];
    m = s / n;
    d = 0; for (i = 0; i < n; i++) { var e = this.buf[i][c] - m; d += e * e; }
    r[c + 'Std'] = Math.sqrt(d / n);
    r[c + 'Mean'] = m;
  }
  r.gyroStd = Math.max(r.gxStd, r.gyStd, r.gzStd);
  r.accStd  = Math.max(r.axStd, r.ayStd, r.azStd);
  r.n = n;
  /* Quanto tempo REALE copre la finestra. Serve a distinguere "spada ferma"
     da "dati che non arrivano": se lo stream si interrompe, gli ultimi
     campioni restano nel buffer e la loro deviazione standard e' bassissima -
     una posa verrebbe convalidata proprio mentre la connessione muore. */
  r.span = this.buf[n - 1].t - this.buf[0].t;
  return r;
};
Stillness.prototype.reset = function () { this.buf.length = 0; };

/* ==========================================================================
   STATO
   ========================================================================== */
var st = {
  /* fusione */
  q: qId(),                 /* qBW: corpo -> mondo */
  inizializzata: false,
  bias: v3(0, 0, 0),        /* dps, sottratto al gyro: = base + termico + auto */
  /* Le tre parti del bias (2026-09-26):
       base    misurato dalla calibrazione a terra, alla sua temperatura
       termico pendenza della prova termica x (T - T della calibrazione)
       auto    quello che l'aggiornamento da fermi ha imparato in piu'
     Tenerle separate permette di rifare la parte termica a ogni lettura
     della temperatura senza buttare via quello che si e' imparato da fermi. */
  biasBase: v3(0, 0, 0), biasTerm: v3(0, 0, 0), biasAuto: v3(0, 0, 0),
  biasCalibrato: false,     /* c'e' una calibrazione: vale il controllo sui salti */
  biasRifiutati: 0,         /* aggiornamenti da fermi scartati perche' troppo lontani */
  yawCorr: 0,               /* rad, compensazione della deriva dello yaw di bordo */
  biasYawDps: 0,            /* deriva prevista dello yaw di bordo, dps (diagnostica) */
  /* Errore di scala del giroscopio sulle rotazioni attorno alla verticale
     (test scala): rapporto rotazione misurata / vera, separato per i due
     versi visti dall'alto. 1 = nessun errore. */
  scala: { orario: 1, antiorario: 1 },

  /* predizione al fotogramma */
  omegaB: v3(0, 0, 0),      /* rad/s nel corpo, bias tolto, dell'ultimo campione */
  offOrologio: null,        /* ms: ora pagina - ora spada, la minima vista */
  tCampione: 0,             /* ms, ora pagina stimata dell'ultimo campione */

  /* calibrazione (frame della spada) */
  bladeB: v3(0, 1, 0),      /* asse lama nel corpo */
  gripUpB: v3(0, 0, 1),     /* asse "alto della presa" nel corpo */
  qMB: qId(),               /* corpo -> modello */

  /* orientamento del giocatore */
  fwdW: v3(1, 0, 0),        /* avanti nel mondo, orizzontale unitario */
  qWC: qId(),               /* mondo -> giocatore */

  /* uscita */
  qOut: qId(),              /* quaternione fuso, nel frame del giocatore */
  qSmooth: qId(),           /* uscita smorzata, quella pubblica */
  vivo: false,

  /* diagnostica */
  dtUltimo: 0, accMag: 1, gyroMag: 0, peso: 1, beta: 0.1,
  fermaDaMs: 0, biasUpdates: 0,
  sorgente: 'firmware', sorgenteAttiva: 'firmware',
  quatNorma: 1, quatInvalidi: 0, dtScartati: 0,

  /* impatti e saturazione */
  cieco: false, saturo: false, saturazioni: 0,
  ultimoClashMs: 0, clashIntensita: 0, clashTot: 0,

  /* Stima grossolana di quanto l'assetto si e' sporcato: sale ad ogni colpo
     e ad ogni saturazione, scende piano quando la spada e' tranquilla. Non e'
     una covarianza, e' un promemoria: oltre una certa soglia conviene
     ricentrare, e l'app lo suggerisce invece di lasciare che ci si accorga
     da soli che la spada e' storta. */
  fiducia: 0
};

var still = new Stillness(500);
var cfg = {};   /* impostato da applyConfig */

/* Parametri con un default sensato, cosi' il modulo funziona anche prima
   della prima lettura di config.txt. I valori veri arrivano dallo schema. */
function P(k, def) { return (cfg && cfg[k] !== undefined) ? cfg[k] : def; }

function applyConfig(c) { cfg = c || {}; still.setWindow(P('lightsaber_calib_still_window_ms', 500)); }

/* ==========================================================================
   FILTRI
   Entrambi lavorano con la STESSA convenzione: la verticale stimata nel frame
   corpo e' la terza riga di R(q), cioe' v = R(q)^T [0,0,1]. E' la formula che
   usa anche il Mahony di bordo (lsm6ds3.cpp), quindi i due quaternioni sono
   confrontabili.
   ========================================================================== */
var mahonyInt = v3(0, 0, 0);

/* Conversione beta(Madgwick) -> 2Kp(Mahony): vedi il commento nel punto in
   cui viene usata. 15 e' scelto perche' a beta = 0.1 riproduce il
   FUSION_TWO_KP = 1.5 del firmware. */
var MAHONY_KP_RATIO = 15;

function aggiornaMadgwick(gx, gy, gz, ax, ay, az, dt, beta) {
  var q0 = st.q.w, q1 = st.q.x, q2 = st.q.y, q3 = st.q.z;

  var qDot0 = 0.5 * (-q1 * gx - q2 * gy - q3 * gz);
  var qDot1 = 0.5 * ( q0 * gx + q2 * gz - q3 * gy);
  var qDot2 = 0.5 * ( q0 * gy - q1 * gz + q3 * gx);
  var qDot3 = 0.5 * ( q0 * gz + q1 * gy - q2 * gx);

  if (beta > 0 && (ax !== 0 || ay !== 0 || az !== 0)) {
    var n = 1 / Math.sqrt(ax * ax + ay * ay + az * az);
    ax *= n; ay *= n; az *= n;

    var _2q0 = 2 * q0, _2q1 = 2 * q1, _2q2 = 2 * q2, _2q3 = 2 * q3;
    var _4q0 = 4 * q0, _4q1 = 4 * q1, _4q2 = 4 * q2;
    var _8q1 = 8 * q1, _8q2 = 8 * q2;
    var q0q0 = q0 * q0, q1q1 = q1 * q1, q2q2 = q2 * q2, q3q3 = q3 * q3;

    var s0 = _4q0 * q2q2 + _2q2 * ax + _4q0 * q1q1 - _2q1 * ay;
    var s1 = _4q1 * q3q3 - _2q3 * ax + 4 * q0q0 * q1 - _2q0 * ay - _4q1 +
             _8q1 * q1q1 + _8q1 * q2q2 + _4q1 * az;
    var s2 = 4 * q0q0 * q2 + _2q0 * ax + _4q2 * q3q3 - _2q3 * ay - _4q2 +
             _8q2 * q1q1 + _8q2 * q2q2 + _4q2 * az;
    var s3 = 4 * q1q1 * q3 - _2q1 * ax + 4 * q2q2 * q3 - _2q2 * ay;

    var ns = Math.sqrt(s0 * s0 + s1 * s1 + s2 * s2 + s3 * s3);
    if (ns > 1e-9) {
      ns = 1 / ns;
      qDot0 -= beta * s0 * ns;
      qDot1 -= beta * s1 * ns;
      qDot2 -= beta * s2 * ns;
      qDot3 -= beta * s3 * ns;
    }
  }

  st.q = qNorm({ w: q0 + qDot0 * dt, x: q1 + qDot1 * dt, y: q2 + qDot2 * dt, z: q3 + qDot3 * dt });
}

function aggiornaMahony(gx, gy, gz, ax, ay, az, dt, kp, ferma) {
  var q0 = st.q.w, q1 = st.q.x, q2 = st.q.y, q3 = st.q.z;
  var KI = 0.02;

  if (kp > 0 && (ax !== 0 || ay !== 0 || az !== 0)) {
    var n = 1 / Math.sqrt(ax * ax + ay * ay + az * az);
    var rx = ax * n, ry = ay * n, rz = az * n;

    var hx = q1 * q3 - q0 * q2;
    var hy = q0 * q1 + q2 * q3;
    var hz = q0 * q0 - 0.5 + q3 * q3;

    var ex = ry * hz - rz * hy;
    var ey = rz * hx - rx * hz;
    var ez = rx * hy - ry * hx;

    /* L'integrale stima il bias del gyro, e un bias si stima solo da fermi:
       durante uno swing l'accelerometro non misura la verticale e quello che
       si accumulerebbe e' spazzatura. Stessa scelta del firmware. */
    if (ferma) {
      mahonyInt.x += KI * ex * dt;
      mahonyInt.y += KI * ey * dt;
      mahonyInt.z += KI * ez * dt;
      /* Si toglie la componente parallela alla gravita' misurata: e'
         esattamente quella che produce deriva di yaw, e che l'accelerometro
         non vede e quindi non correggerebbe mai piu'. */
      var par = mahonyInt.x * rx + mahonyInt.y * ry + mahonyInt.z * rz;
      mahonyInt.x -= par * rx; mahonyInt.y -= par * ry; mahonyInt.z -= par * rz;
    }

    gx += 2 * kp * ex + mahonyInt.x;
    gy += 2 * kp * ey + mahonyInt.y;
    gz += 2 * kp * ez + mahonyInt.z;
  }

  gx *= 0.5 * dt; gy *= 0.5 * dt; gz *= 0.5 * dt;
  var qa = q0, qb = q1, qc = q2;
  q0 += -qb * gx - qc * gy - q3 * gz;
  q1 +=  qa * gx + qc * gz - q3 * gy;
  q2 +=  qa * gy - qb * gz + q3 * gx;
  q3 +=  qa * gz + qb * gy - qc * gx;
  st.q = qNorm({ w: q0, x: q1, y: q2, z: q3 });
}

/* Seed iniziale dall'accelerometro: invece di partire dall'identita' e farsi
   qualche secondo di convergenza a video, l'assetto di partenza e' quello che
   l'accelerometro dice gia'. Rotazione di arco minimo che porta la gravita'
   misurata (in corpo) su +Z del mondo; lo yaw resta arbitrario. */
function seed(ax, ay, az) {
  var r = vNorm(v3(ax, ay, az));
  if (vLen(r) < 0.3) return false;
  st.q = qFromTo(r, v3(0, 0, 1));
  mahonyInt = v3(0, 0, 0);
  st.inizializzata = true;
  return true;
}

/* ==========================================================================
   FRAME DELLA SPADA E DEL GIOCATORE
   ========================================================================== */

/* B -> M.
   e_y = lama. e_z = l'asse "alto della presa": con questo segno il re-zero
   da' l'IDENTITA' invece di una rotazione di 180 gradi attorno alla lama.

   Perche': allo scadere del countdown la spada e' verticale con la presa
   naturale. Alzare la punta da "lama avanti" a "lama su" e' una rotazione di
   +90 gradi attorno all'asse DESTRA, che porta avanti -> alto e alto ->
   INDIETRO: l'asse "alto della presa", che con la lama in avanti puntava in
   alto, a lama verticale punta verso il GIOCATORE, cioe' +Z della camera.
   Quindi +Z del modello = alto della presa, e a re-zero fatto il modello ha
   +Y su +Y e +Z su +Z: identita'.

   ATTENZIONE, errore gia' commesso qui: la prima versione diceva che in quella
   posa la presa punta in AVANTI, e ne derivava sia questo segno sia quello
   di rezeroVerticale(). Il re-zero metteva l'avanti a 180 gradi: ore 3 e ore
   9 scambiate finche' il giocatore non ricentrava a mano. Verificato con
   test/sim_orientamento.js, calibrazione a 4 pose compresa. */
function costruisciQMB() {
  var ey = vNorm(st.bladeB);
  if (vLen(ey) < 0.5) ey = v3(0, 1, 0);

  /* Ortogonalizzazione di Gram-Schmidt: la presa misurata non e' mai
     esattamente perpendicolare alla lama, e una base non ortogonale darebbe
     un quaternione che non e' una rotazione. */
  var g = vSub(st.gripUpB, vScale(ey, vDot(st.gripUpB, ey)));
  if (vLen(g) < 1e-3) {
    /* Presa degenere (parallela alla lama): una perpendicolare qualsiasi. */
    g = vCross(ey, v3(1, 0, 0));
    if (vLen(g) < 1e-3) g = vCross(ey, v3(0, 0, 1));
  }
  var ez = vNorm(g);
  var ex = vCross(ey, ez);

  st.qMB = qFromRows(ex, ey, ez);
}

/* W -> C. up = +Z del mondo per costruzione; fwd e' orizzontale e unitario.
   Righe: destra, alto, -avanti. Con fwd=+X e up=+Z viene destra=-Y, e il
   determinante e' +1: terna destrorsa, come vuole three.js. */
function costruisciQWC() {
  var up = v3(0, 0, 1);
  var f = vNorm(v3(st.fwdW.x, st.fwdW.y, 0));
  if (vLen(f) < 1e-6) f = v3(1, 0, 0);
  st.fwdW = f;
  var right = vCross(f, up);
  st.qWC = qFromRows(right, up, vScale(f, -1));
}

/* ==========================================================================
   CICLO
   ========================================================================== */
function push(p, tMs) {
  var algo = P('lightsaber_fusion_algo', 'madgwick');
  var sorgente = P('lightsaber_orientation_source', 'firmware');

  st.accMag = Math.sqrt(p.ax * p.ax + p.ay * p.ay + p.az * p.az);
  st.gyroMag = Math.sqrt(p.gx * p.gx + p.gy * p.gy + p.gz * p.gz);

  /* --- saturazione del giroscopio ---------------------------------------
     Il fondo scala e' 2000 dps (CTRL2_G = 0x6C) e un fendente ci arriva
     davvero. Un campione troncato non e' rumore: e' una velocita' angolare
     SOTTOSTIMATA, e integrarla ruota il modello di meno di quanto si sia
     ruotata la spada - l'errore non si media via, si accumula. Qui non si
     puo' recuperare il valore vero, ma si puo' smettere di fingere che
     l'assetto sia affidabile. */
  var satDps = P('lightsaber_gyro_saturation_dps', 1900);
  st.saturo = (Math.abs(p.gx) >= satDps || Math.abs(p.gy) >= satDps || Math.abs(p.gz) >= satDps);
  if (st.saturo) { st.saturazioni++; st.fiducia = Math.min(1, st.fiducia + 0.25); }

  /* --- finestra cieca dopo un impatto -----------------------------------
     Il bit 0 di flags dice che in QUESTO campione c'e' stato un clash: e' un
     segnale esplicito del firmware, molto meglio che dedurlo dal modulo
     dell'accelerazione. Nei millisecondi successivi l'accelerometro misura
     l'urto, non la verticale: correggere con quei campioni inclina il
     modello nel verso del colpo. Per lo stesso motivo quei campioni non
     devono contare per la quiete ne' per le pose della calibrazione. */
  if (p.clash) {
    st.ultimoClashMs = tMs;
    st.clashIntensita = p.intensity;
    st.clashTot++;
    st.fiducia = Math.min(1, st.fiducia + 0.35);
  }
  var blank = P('lightsaber_clash_blank_ms', 150);
  st.cieco = st.saturo ||
             (st.ultimoClashMs > 0 && (tMs - st.ultimoClashMs) < blank);

  still.setWindow(P('lightsaber_calib_still_window_ms', 500));
  still.push(tMs, p);

  /* --- dt: si usa l'orologio DELLA SPADA quando c'e' ---------------------
     t_us e' il timestamp del campione di assetto, preso a bordo. L'orologio
     del browser misura invece quando la notify e' stata consegnata, e le
     notify si accodano e poi arrivano a raffica: un dt preso li' sarebbe a
     volte 2 ms e a volte 60, con lo stesso intervallo vero fra i campioni.
     Integrare su quel dt produce scatti. */
  var dt;
  if (p.v2 && st._lastUs !== undefined) {
    dt = ((p.tUs - st._lastUs) >>> 0) / 1e6;
  } else if (st._lastMs !== undefined) {
    dt = (tMs - st._lastMs) / 1000;
  } else {
    dt = 0;
  }
  if (p.v2) st._lastUs = p.tUs;
  st._lastMs = tMs;
  /* Un buco lungo (loop della spada bloccato, riconnessione, riavvolgimento
     di t_us gestito male da qualche parte) non va integrato: darebbe una
     rotazione enorme in un colpo solo. Fuori dall'intervallo plausibile si
     salta la correzione invece di fare un passo gigante. */
  var dtMax = P('lightsaber_max_dt_ms', 200) / 1000;
  if (!(dt > 0.0005) || dt > dtMax) { st.dtScartati++; dt = 0.01; }
  st.dtUltimo = dt;

  /* --- da dove viene l'assetto -----------------------------------------
     firmware: il quaternione arriva gia' fuso da bordo, dove il dt e' esatto
       (task IMU a rate fisso) e nessun campione si perde. Il browser vede
       solo i pacchetti CONSEGNATI, quindi in linea di principio e' sempre
       una sorgente peggiore.
     browser: il filtro locale, con i parametri lightsaber_fusion_*.
     auto: firmware finche' il quaternione e' valido, altrimenti si scende al
       filtro locale e lo si dice nel debug - copre il firmware v1 (che il
       quaternione non ce l'ha) e la fusione non ancora avviata.
     In tutti i casi i dati GREZZI servono comunque: quiete, pose della
     calibrazione, saturazione e clash si leggono solo da li'. */
  var usaFirmware = false;
  if (sorgente === 'firmware') usaFirmware = true;
  else if (sorgente === 'auto') usaFirmware = NS._protocol.quatValido(p.quat);
  st.sorgente = sorgente;
  st.sorgenteAttiva = usaFirmware ? 'firmware' : 'browser';

  /* Velocita' angolare dell'ultimo campione, bias tolto, e l'istante in cui
     e' stato preso, in ora della PAGINA. L'orologio della spada e quello del
     browser hanno zeri diversi: la loro differenza minima (il pacchetto
     arrivato con meno ritardo) da' lo zero, e la si lascia risalire piano
     perche' i due orologi non vanno esattamente alla stessa velocita'. */
  st.omegaB = v3((p.gx - st.bias.x) * DEG2RAD, (p.gy - st.bias.y) * DEG2RAD,
                 (p.gz - st.bias.z) * DEG2RAD);
  if (p.v2) {
    var off = tMs - p.tUs / 1000;
    if (st.offOrologio === null || off < st.offOrologio) st.offOrologio = off;
    else st.offOrologio += 0.02;
    st.tCampione = p.tUs / 1000 + st.offOrologio;
  } else {
    st.tCampione = tMs;
  }

  if (usaFirmware) {
    if (NS._protocol.quatValido(p.quat)) {
      var qFw = qNorm({ w: p.quat.w, x: p.quat.x, y: p.quat.y, z: p.quat.z });
      /* DERIVA DELLO YAW DI BORDO. La spada integra il giroscopio con il suo
         bias residuo dentro: beccheggio e rollio li rimette a posto
         l'accelerometro, lo yaw no (non c'e' magnetometro). Il bias pero' lo
         conosciamo - calibrazione della pagina piu' aggiornamento da fermi -
         e la deriva che produce e' la sua componente VERTICALE nel mondo.
         Misurato sulla spada vera (2026-09-26): bias (-1.0, -1.3, 0) dps,
         deriva prevista 0.40 gradi/s, osservata 0.39-0.42 a spada ferma.
         Si toglie ruotando attorno alla verticale del mondo di bordo. */
      if (P('lightsaber_firmware_yaw_bias_comp', 1) === 1) {
        var bW = qRot(qFw, st.bias);
        st.biasYawDps = bW.z;
        st.yawCorr -= bW.z * DEG2RAD * dt;
      } else {
        st.biasYawDps = 0;
      }
      /* ERRORE DI SCALA (test scala giroscopio): se la spada misura s gradi
         per ogni grado vero attorno alla verticale, la sua rotazione di yaw
         dpsi contiene dpsi*(1 - 1/s) di troppo, e lo si toglie. Il verso
         conta: il test lo misura separato. Z del mondo di bordo verso l'alto,
         quindi rotazione positiva = antioraria vista dall'alto. */
      if (P('lightsaber_gyro_scale_comp', 1) === 1 &&
          (st.scala.orario !== 1 || st.scala.antiorario !== 1)) {
        var wW = qRot(qFw, v3(p.gx - st.bias.x, p.gy - st.bias.y, p.gz - st.bias.z));
        var s = wW.z >= 0 ? st.scala.antiorario : st.scala.orario;
        if (s > 0.5 && s < 1.5) st.yawCorr -= wW.z * (1 - 1 / s) * DEG2RAD * dt;
      }
      var h = st.yawCorr / 2;
      st.q = qNorm(qMul({ w: Math.cos(h), x: 0, y: 0, z: Math.sin(h) }, qFw));
      st.inizializzata = true;
      st.quatNorma = Math.sqrt(p.quat.w * p.quat.w + p.quat.x * p.quat.x +
                               p.quat.y * p.quat.y + p.quat.z * p.quat.z);
    } else {
      st.quatInvalidi++;
    }
  } else {
    if (!st.inizializzata) { if (!seed(p.ax, p.ay, p.az)) return; }

    /* Peso dell'accelerometro: scende a zero quando il modulo si discosta da
       1 g piu' di lightsaber_fusion_acc_gate_g. Durante un colpo
       l'accelerometro misura l'accelerazione del braccio, non la verticale:
       dargli retta la' e' il modo piu' rapido di ribaltare il modello. */
    var gate = P('lightsaber_fusion_acc_gate_g', 0.15);
    var w = 1 - Math.abs(st.accMag - 1) / (gate > 1e-6 ? gate : 1e-6);
    if (w < 0) w = 0;
    if (w > 1) w = 1;
    /* Impatto in corso o giroscopio saturo: l'accelerometro non sta misurando
       la verticale. Si spegne del tutto la correzione e si resta in
       integrazione pura, che per qualche decina di millisecondi e' precisa. */
    if (st.cieco) w = 0;
    st.peso = w;

    var bMin = P('lightsaber_fusion_beta_min', 0.01);
    var bMax = P('lightsaber_fusion_beta_max', 0.1);
    st.beta = bMin + (bMax - bMin) * w;

    var gx = (p.gx - st.bias.x) * DEG2RAD;
    var gy = (p.gy - st.bias.y) * DEG2RAD;
    var gz = (p.gz - st.bias.z) * DEG2RAD;

    if (algo === 'mahony') {
      /* I due filtri hanno gain di natura diversa e non confrontabili: beta di
         Madgwick e' un passo di discesa, 2Kp di Mahony un guadagno
         proporzionale in rad/s per unita' di errore. Perche' cambiare
         algoritmo non costringa a ritarare i parametri, si converte con un
         rapporto fisso, ancorato al firmware: a lightsaber_fusion_beta_max di
         default (0.1) questo da' 2Kp = 1.5, cioe' esattamente FUSION_TWO_KP
         di lsm6ds3.h. Il Mahony di questa app parte quindi tarato come quello
         di bordo. */
      aggiornaMahony(gx, gy, gz, p.ax, p.ay, p.az, dt, st.beta * MAHONY_KP_RATIO / 2, w > 0.9);
    } else {
      aggiornaMadgwick(gx, gy, gz, p.ax, p.ay, p.az, dt, st.beta);
    }
  }

  /* La fiducia scende piano quando non succede niente: dopo qualche secondo
     di spada tranquilla l'accelerometro ha gia' rimesso a posto beccheggio e
     rollio, e quello che resta sporco e' solo lo yaw. */
  if (!st.cieco) st.fiducia = Math.max(0, st.fiducia - dt * 0.15);

  aggiornaBias(tMs);
  aggiornaUscita();
  st.vivo = true;
}

/* --- le tre grandezze con cui si verificano i segni senza indovinare -----
   Direzione della lama NEL FRAME DEL GIOCATORE (non della testa), la sua elevazione e l'ora sul
   quadrante. Sono le uniche tre che dicono, guardandole, se un segno e'
   sbagliato: il quaternione grezzo no. */
function direzioneLamaCamera() {
  var q = st.qSmooth;
  return qRot(q, v3(0, 1, 0));
}

function elevazioneCameraGradi() {
  var d = vNorm(direzioneLamaCamera());
  return Math.asin(Math.max(-1, Math.min(1, d.y))) / DEG2RAD;
}

/* Ora sul quadrante come la disegna il Trainer: 12 in alto (+Y del giocatore),
   3 a destra (+X). La lama quasi frontale non ha un'ora definita, e dirlo e'
   piu' onesto che restituire un numero che salta. */
function oraQuadrante() {
  var d = direzioneLamaCamera();
  var r = Math.sqrt(d.x * d.x + d.y * d.y);
  if (r < 0.15) return null;
  var a = Math.atan2(d.x, d.y) / DEG2RAD;      /* 0 = ore 12, +90 = ore 3 */
  var ore = a / 30;
  /* Intervallo (0, 12]: sul quadrante si dice "ore 12", non "ore 0". */
  if (ore <= 0) ore += 12;
  return ore;
}

function ricalcolaBias() {
  st.bias = vAdd(vAdd(st.biasBase, st.biasTerm), st.biasAuto);
}

/* Parte termica del bias: pendenze della prova termica (dps/grado, per asse
   gx gy gz) per la differenza fra la temperatura attuale e quella della
   calibrazione. k null = nessuna correzione. */
function impostaTermico(k, dT) {
  if (!k || !isFinite(dT)) st.biasTerm = v3(0, 0, 0);
  else st.biasTerm = v3((k.gx || 0) * dT, (k.gy || 0) * dT, (k.gz || 0) * dT);
  ricalcolaBias();
}

function impostaScala(sc) {
  st.scala = {
    orario: (sc && sc.orario > 0.5 && sc.orario < 1.5) ? sc.orario : 1,
    antiorario: (sc && sc.antiorario > 0.5 && sc.antiorario < 1.5) ? sc.antiorario : 1
  };
}

/* Il bias del giroscopio deriva con la temperatura: quello misurato dalla
   calibrazione va bene per i primi minuti, poi non piu'. Ogni volta che la
   spada risulta perfettamente ferma per qualche secondo si corregge in
   silenzio, con una media esponenziale lenta. Gli altri parametri di
   calibrazione non si toccano: quelli sono geometria, non deriva. */
function aggiornaBias(tMs) {
  if (P('lightsaber_bias_autoupdate', 1) !== 1) { st.fermaDaMs = 0; return; }
  var s = still.stats();
  if (!s) return;

  /* Soglie "in mano", non quelle "a terra": durante l'uso la spada e' tenuta
     in mano, e con le soglie da terra il tremore naturale basterebbe a non
     far aggiornare mai il bias. */
  var fermo = s.gyroStd < P('lightsaber_calib_still_hand_gyro_dps', 3) &&
              s.accStd  < P('lightsaber_calib_still_hand_acc_g', 0.04) &&
              Math.abs(st.accMag - 1) < P('lightsaber_data_check_tol_g', 0.15);

  if (!fermo) { st._fermaDa = 0; st.fermaDaMs = 0; return; }
  if (!st._fermaDa) st._fermaDa = tMs;
  st.fermaDaMs = tMs - st._fermaDa;

  if (st.fermaDaMs < P('lightsaber_bias_autoupdate_still_sec', 3) * 1000) return;

  /* CONTROLLO SUI SALTI (2026-09-26). In mano una rotazione lenta e costante
     (girarsi con la spada) ha poco tremore e passa per "ferma", ma la sua
     media e' la velocita' di rotazione, non il bias: sulla spada vera un
     solo aggiornamento ha spostato il bias di 0.36 dps, con una media di
     circa +6 dps. Il bias vero cambia poco e piano (la prova termica misura
     centesimi di dps per grado), quindi una media lontana dalla stima
     attuale si scarta. Vale solo quando c'e' una calibrazione: senza, il
     bias parte da zero e non si saprebbe da cosa misurare la distanza. */
  var salto = P('lightsaber_bias_autoupdate_max_jump_dps', 0.25);
  if (st.biasCalibrato && salto > 0 &&
      (Math.abs(s.gxMean - st.bias.x) > salto || Math.abs(s.gyMean - st.bias.y) > salto ||
       Math.abs(s.gzMean - st.bias.z) > salto)) {
    st.biasRifiutati++;
    st._fermaDa = tMs;
    return;
  }

  var a = P('lightsaber_bias_autoupdate_alpha', 0.05);
  st.biasAuto = v3(
    st.biasAuto.x + a * (s.gxMean - st.bias.x),
    st.biasAuto.y + a * (s.gyMean - st.bias.y),
    st.biasAuto.z + a * (s.gzMean - st.bias.z)
  );
  ricalcolaBias();
  st.biasUpdates++;
  /* Si riparte a contare: senza, il bias verrebbe aggiornato ad ogni
     campione finche' la spada resta ferma, cioe' molto piu' in fretta di
     quanto la media esponenziale presuppone. */
  st._fermaDa = tMs;
}

var SMOOTH_FADE_DPS = 250;

/* PREDIZIONE AL FOTOGRAMMA. I pacchetti arrivano a raffiche (misurato
   2026-09-26: 4 insieme ogni ~40 ms) mentre si disegna a 40-60 fps: senza
   niente, il 38% dei fotogrammi rivedeva l'assetto del precedente e la lama
   avanzava a scatti proprio nei fendenti. Qui si porta l'assetto all'istante
   del fotogramma ruotandolo con la velocita' angolare dell'ultimo campione,
   per al massimo lightsaber_prediction_max_ms (0 = spenta).
   qOut = qWC qBW qMB*; ruotare il corpo di D da' qWC qBW D qMB*, cioe'
   qSmooth * (qMB D qMB*). */
function quaternioneAdesso(nowMs) {
  var q = st.qSmooth;
  var maxMs = P('lightsaber_prediction_max_ms', 50);
  var avanti = (nowMs - st.tCampione) / 1000;
  if (!(maxMs > 0) || !(avanti > 0)) return q;
  if (avanti > maxMs / 1000) avanti = maxMs / 1000;
  var w = st.omegaB;
  var ang = Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z) * avanti;
  if (ang < 1e-5) return q;
  var s = Math.sin(ang / 2) / (ang / avanti);
  var d = { w: Math.cos(ang / 2), x: w.x * s, y: w.y * s, z: w.z * s };
  return qNorm(qMul(q, qMul(st.qMB, qMul(d, qConj(st.qMB)))));
}

/* qSaber = qWC * qBW * qMB*

   Derivazione. Un vettore fisico v ha coordinate v_B nel corpo, v_W = R(qBW)
   v_B nel mondo, v_C = R(qWC) v_W nel frame del giocatore, e v_M = R(qMB) v_B nel
   modello. three.js applica saber.quaternion alle coordinate LOCALI per
   ottenere quelle del genitore, cioe' v_C = R(qSaber) v_M. Uguagliando:
   R(qSaber) R(qMB) = R(qWC) R(qBW), da cui la formula. */
function aggiornaUscita() {
  var q = qMul(st.qWC, qMul(st.q, qConj(st.qMB)));

  /* Il limite all'emisfero frontale (lightsaber_clamp_front_hemisphere) NON
     sta piu' qui: "davanti" vuol dire davanti agli OCCHI, e questo frame e'
     quello del giocatore, che non gira con la testa. Lo applica il Trainer
     dopo aver portato la spada nel frame della testa. */
  st.qOut = q;

  /* Smorzamento indipendente dal frame rate: `smoothing` e' la frazione
     TRATTENUTA in un frame a 60 Hz, e l'esponente la riporta al dt vero. Con
     una forma per-frame secca, a 120 Hz si smorzerebbe il doppio e la
     latenza cambierebbe col telefono. */
  var sm = P('lightsaber_fusion_smoothing', 0.3);
  /* Smorzamento ADATTIVO: serve a togliere il tremolio da fermi, ma su un
     fendente e' solo ritardo, ed e' li' che la lama sembrava "gommosa". Si
     riduce con la velocita' angolare fino a sparire a SMOOTH_FADE_DPS. */
  sm *= Math.max(0, 1 - st.gyroMag / SMOOTH_FADE_DPS);
  if (sm <= 0) { st.qSmooth = q; return; }
  if (sm > 0.99) sm = 0.99;
  var dt = st.dtUltimo > 0 ? st.dtUltimo : 1 / 60;
  var k = 1 - Math.pow(sm, dt * 60);
  st.qSmooth = qSlerp(st.qSmooth, q, k);
}

/* ==========================================================================
   RE-ZERO E RE-CENTERING
   ========================================================================== */

/* Re-zero con la spada VERTICALE (fine del countdown "INDOSSA IL VISORE").
   Pitch e roll vengono dalla gravita' e sono gia' giusti: qui si sistema solo
   lo yaw, che senza magnetometro non ha uno zero.

   Con la lama verticale la direzione della lama non dice dove guarda il
   giocatore: e' parallela alla gravita'. Si usa il riferimento della PRESA
   salvato allo step 2, che in questa posa e' orizzontale e punta verso il
   GIOCATORE (vedi costruisciQMB): l'avanti e' il suo OPPOSTO. */
function rezeroVerticale() {
  var g = qRot(st.q, st.gripUpB);
  var oriz = v3(-g.x, -g.y, 0);
  if (vLen(oriz) < 0.15) {
    /* La presa e' quasi verticale: la spada non e' nella posa richiesta.
       Meglio non toccare niente che ruotare il mondo a caso. */
    return false;
  }
  st.fwdW = vNorm(oriz);
  costruisciQWC();
  return true;
}

/* Re-centering con la lama ORIZZONTALE puntata avanti (gesto nel visore, o
   pulsante). Qui la lama stessa da' l'azimut. */
function recenterLamaAvanti() {
  var b = qRot(st.q, st.bladeB);
  var oriz = v3(b.x, b.y, 0);
  if (vLen(oriz) < 0.15) return false;
  st.fwdW = vNorm(oriz);
  costruisciQWC();
  return true;
}

/* Ruota l'avanti di `gradi` attorno alla verticale, positivo verso la DESTRA
   del giocatore: la lama DISEGNATA si sposta di altrettanto verso sinistra.
   E' la correzione morbida della deriva usata dal gioco (una frazione dello
   scarto per volta), non un ricentraggio: non chiede nessuna posa. */
function ruotaAvanti(gradi) {
  if (!isFinite(gradi) || gradi === 0) return;
  var a = gradi * DEG2RAD;
  var right = vCross(st.fwdW, v3(0, 0, 1));
  st.fwdW = vNorm(v3(st.fwdW.x * Math.cos(a) + right.x * Math.sin(a),
                     st.fwdW.y * Math.cos(a) + right.y * Math.sin(a), 0));
  costruisciQWC();
}

/* Angolo, in gradi, fra la proiezione orizzontale della lama e l'avanti
   corrente. Positivo verso la DESTRA del giocatore (ore 3). Serve allo step 3
   della calibrazione e al rilevamento del gesto di re-centering. */
function yawLamaGradi() {
  var b = qRot(st.q, st.bladeB);
  var oriz = v3(b.x, b.y, 0);
  if (vLen(oriz) < 1e-4) return null;
  oriz = vNorm(oriz);
  var right = vCross(st.fwdW, v3(0, 0, 1));
  return Math.atan2(vDot(oriz, right), vDot(oriz, st.fwdW)) / DEG2RAD;
}

/* Elevazione della lama sopra l'orizzonte, in gradi (+90 = verticale su). */
function elevazioneLamaGradi() {
  var b = qRot(st.q, st.bladeB);
  return Math.asin(Math.max(-1, Math.min(1, vNorm(b).z))) / DEG2RAD;
}

/* ==========================================================================
   CALIBRAZIONE
   ========================================================================== */
function applicaCalibrazione(cal) {
  if (!cal) return;
  if (cal.gyroBias) {
    st.biasBase = v3(cal.gyroBias.x, cal.gyroBias.y, cal.gyroBias.z);
    st.biasTerm = v3(0, 0, 0);
    st.biasAuto = v3(0, 0, 0);
    st.biasCalibrato = true;
    ricalcolaBias();
  }
  if (cal.bladeB)   st.bladeB = vNorm(v3(cal.bladeB.x, cal.bladeB.y, cal.bladeB.z));
  if (cal.gripUpB)  st.gripUpB = vNorm(v3(cal.gripUpB.x, cal.gripUpB.y, cal.gripUpB.z));
  if (cal.fwdW)     st.fwdW = vNorm(v3(cal.fwdW.x, cal.fwdW.y, 0));
  costruisciQMB();
  costruisciQWC();
}

function reset() {
  st.q = qId();
  st.qSmooth = qId();
  st.inizializzata = false;
  st.yawCorr = 0;
  st.offOrologio = null;
  st.vivo = false;
  st._lastUs = undefined;
  st._lastMs = undefined;
  st.ultimoClashMs = 0;
  st.cieco = false;
  st.saturo = false;
  st.fiducia = 0;
  mahonyInt = v3(0, 0, 0);
  still.reset();
}

NS._fusion = {
  /* algebra, esportata perche' la usano calibration.js e preview.js */
  v3: v3, vAdd: vAdd, vSub: vSub, vScale: vScale, vDot: vDot, vCross: vCross,
  vLen: vLen, vNorm: vNorm,
  qId: qId, qMul: qMul, qConj: qConj, qNorm: qNorm, qRot: qRot,
  qFromRows: qFromRows, qFromTo: qFromTo, qSlerp: qSlerp,
  Stillness: Stillness,

  applyConfig: applyConfig,
  push: push,
  reset: reset,
  applicaCalibrazione: applicaCalibrazione,
  rezeroVerticale: rezeroVerticale,
  recenterLamaAvanti: recenterLamaAvanti,
  ruotaAvanti: ruotaAvanti,
  impostaTermico: impostaTermico,
  impostaScala: impostaScala,
  yawLamaGradi: yawLamaGradi,
  elevazioneLamaGradi: elevazioneLamaGradi,
  direzioneLamaCamera: direzioneLamaCamera,
  elevazioneCameraGradi: elevazioneCameraGradi,
  oraQuadrante: oraQuadrante,
  /* uscita pubblica nell'ordine di THREE.Quaternion */
  quaternion: function () {
    var q = st.qSmooth;
    return { x: q.x, y: q.y, z: q.z, w: q.w };
  },
  qBW: function () { return st.q; },
  /* come quaternion(), ma portato all'istante nowMs (vedi quaternioneAdesso) */
  quaternionAdesso: function (nowMs) {
    var q = quaternioneAdesso(nowMs);
    return { x: q.x, y: q.y, z: q.z, w: q.w };
  },
  /* Rumore misurato sulla finestra mobile. Serve all'overlay di debug e, piu'
     in generale, a rispondere con un numero alla domanda "la spada e' ferma
     o no?" - che e' esattamente quella su cui la calibrazione si blocca. */
  quiete: function () { return still.stats(); },
  stato: st
};

})();
