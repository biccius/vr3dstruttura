/* ==========================================================================
   pose.js - la POSA: dove sono testa e spada nella stanza in un istante.

   Stanza: +X destra, +Y alto, -Z avanti, pavimento a y = 0, metri.
   Spada:  +Y del modello = lama (dall'elsa alla punta), origine nel palmo.

   Un fotogramma di posa viaggia (rete, log) come vettore di 18 numeri:
     0      t      ms dall'inizio della sessione
     1..4   hq     quaternione della testa (x,y,z,w)
     5..7   hp     posizione degli occhi
     8..11  sq     quaternione della spada, nella STANZA
     12..14 sp     posizione della mano
     15     ext    lama fuori, 0..1
     16     w      velocita' angolare della spada, gradi/s
     17     ty     imbardata del busto, radianti
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};
var N = 18;

function nuova() {
  return { t: 0, hq: new THREE.Quaternion(), hp: new THREE.Vector3(0, 1.62, 0),
           sq: new THREE.Quaternion(), sp: new THREE.Vector3(0.2, 1.1, -0.4),
           ext: 1, w: 0, ty: 0 };
}

function r(x, k) { return Math.round(x * k) / k; }

function codifica(P) {
  return [Math.round(P.t),
    r(P.hq.x, 1e5), r(P.hq.y, 1e5), r(P.hq.z, 1e5), r(P.hq.w, 1e5),
    r(P.hp.x, 1e4), r(P.hp.y, 1e4), r(P.hp.z, 1e4),
    r(P.sq.x, 1e5), r(P.sq.y, 1e5), r(P.sq.z, 1e5), r(P.sq.w, 1e5),
    r(P.sp.x, 1e4), r(P.sp.y, 1e4), r(P.sp.z, 1e4),
    r(P.ext, 100), Math.round(P.w), r(P.ty, 1e4)];
}

function decodifica(d, P) {
  P.t = d[0];
  P.hq.set(d[1], d[2], d[3], d[4]);
  P.hp.set(d[5], d[6], d[7]);
  P.sq.set(d[8], d[9], d[10], d[11]);
  P.sp.set(d[12], d[13], d[14]);
  P.ext = d[15]; P.w = d[16]; P.ty = d[17] || 0;
  return P;
}

/* Posa a meta' strada fra due fotogrammi (u in 0..1). I fotogrammi distano
   ~33 ms: l'interpolazione lineare normalizzata dei quaternioni e' piu' che
   sufficiente e non alloca niente. */
function nlerp(q, a, ia, b, ib, u) {
  var s = (a[ia] * b[ib] + a[ia + 1] * b[ib + 1] + a[ia + 2] * b[ib + 2] + a[ia + 3] * b[ib + 3]) < 0 ? -1 : 1;
  var v = 1 - u, x = a[ia] * v + s * b[ib] * u, y = a[ia + 1] * v + s * b[ib + 1] * u,
      z = a[ia + 2] * v + s * b[ib + 2] * u, w = a[ia + 3] * v + s * b[ib + 3] * u;
  var n = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
  q.set(x / n, y / n, z / n, w / n);
}
function interpola(a, b, u, P) {
  var v = 1 - u;
  P.t = a[0] * v + b[0] * u;
  nlerp(P.hq, a, 1, b, 1, u);
  P.hp.set(a[5] * v + b[5] * u, a[6] * v + b[6] * u, a[7] * v + b[7] * u);
  nlerp(P.sq, a, 8, b, 8, u);
  P.sp.set(a[12] * v + b[12] * u, a[13] * v + b[13] * u, a[14] * v + b[14] * u);
  P.ext = a[15] * v + b[15] * u;
  P.w = a[16] * v + b[16] * u;
  var dty = (b[17] || 0) - (a[17] || 0);
  while (dty > Math.PI) dty -= 2 * Math.PI;
  while (dty < -Math.PI) dty += 2 * Math.PI;
  P.ty = (a[17] || 0) + dty * u;
  return P;
}

/* --- modello del braccio ---------------------------------------------------
   La spada manda solo l'ORIENTAMENTO: dov'e' la mano va ricavato da come un
   braccio vero terrebbe la spada in quella posizione.

   PRESA. Pugno chiuso sull'elsa, nel frame della spada (mano destra):
     +Y  l'elsa, dal mignolo verso l'indice (la lama esce sopra l'indice)
     -Z  le nocche (a lama verticale: in avanti)
     +X  il dorso della mano (il palmo guarda verso -X, cioe' verso il corpo)
   La presa e' DIAGONALE, come nella foto: l'elsa attraversa il palmo dal
   mignolo, vicino al polso, alla base dell'indice. Per questo l'asse della
   mano (polso -> nocche) non e' perpendicolare all'elsa ma inclinato di
   PRESA_GRADI verso l'indice: e' `L`, e a polso dritto l'avambraccio sta
   sulla stessa retta.

   POLSO. Si piega in due modi indipendenti, ognuno con i suoi limiti veri:
     flessione / estensione  (verso il palmo / verso il dorso)  60 / 50 gradi
     deviazione radiale / ulnare (verso il pollice / il mignolo) 18 / 32 gradi
   Il braccio cerca la sua posizione comoda (avambraccio avanti, gomito
   basso); il polso si piega per tenere la spada dove la si vuole, e quando
   arriva al limite e' l'avambraccio a girare. Il risultato rispetta sempre
   i limiti del polso: niente mani girate in modi impossibili.

   GOMITO. E' una cerniera, e lo si tratta come in un gioco VR: spalla e
   polso fissati, braccio e avambraccio di lunghezza fissa, il gomito sta su
   un cerchio e se ne sceglie il punto con la punta del gomito dalla parte
   naturale (gomitoIK): fuori, in basso e un po' indietro; in avanti e in
   fuori quando la mano sale sopra la spalla. La piega non supera
   GOMITO_MAX gradi (il polso non si avvicina alla spalla piu' di cosi').
   Il polso viene da una stima comoda (braccio che pende dalla spalla,
   avambraccio in avanti che segue la mano); poi gomito e polso si
   aggiustano a vicenda per qualche passo: gomito sul cerchio, avambraccio
   riportato nei limiti del polso, polso di nuovo in fondo all'avambraccio.
   2026-11-14: prima, col gomito della sola stima, su 1296 orientamenti
   della spada 91 gomiti puntavano verso il corpo, 63 in avanti col braccio
   basso, 2 dentro il busto. */
var eul = new THREE.Euler(), vTmp = new THREE.Vector3();
var ASSE_Y = new THREE.Vector3(0, 1, 0);
var vC = new THREE.Vector3(), vF = new THREE.Vector3(), vU = new THREE.Vector3(), vS = new THREE.Vector3();
var vW = new THREE.Vector3(), vE = new THREE.Vector3();
var vD = new THREE.Vector3(), vK = new THREE.Vector3(), vN = new THREE.Vector3();
var hL = new THREE.Vector3(), hX = new THREE.Vector3(), hT = new THREE.Vector3();
var PRESA_GRADI = 22;
var PRESA_S = Math.sin(PRESA_GRADI * Math.PI / 180), PRESA_C = Math.cos(PRESA_GRADI * Math.PI / 180);
/* polso: 0.075 m dal centro dell'elsa indietro lungo la mano, 0.028 m verso il dorso */
var POLSO_L = 0.075, POLSO_X = 0.028;
var GR = Math.PI / 180;
var GOMITO_MAX = 145;            /* gradi di piega massima del gomito */
var PASSI_IK = 6;                /* aggiustamenti gomito <-> polso */

function imbardata(q) {            /* radianti, positivo verso SINISTRA (convenzione three) */
  eul.setFromQuaternion(q, 'YXZ');
  return eul.y;
}

function avvolgi(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function spalla(P, pl, out) {
  return out.set(pl.hand * pl.shoulderX, pl.shoulderY, 0).applyAxisAngle(ASSE_Y, P.ty).add(P.hp);
}

/* gli assi della mano nella STANZA: L (polso -> nocche), X (dorso), T (verso il mignolo) */
function assiMano(q, mano) {
  hL.set(0, PRESA_S, -PRESA_C).applyQuaternion(q);
  hX.set(mano, 0, 0).applyQuaternion(q);
  hT.set(0, -PRESA_C, -PRESA_S).applyQuaternion(q);
}

function lim(v, def) { return (v === undefined ? def : v) * GR; }

/* Riporta la direzione dell'avambraccio `out` (gomito -> polso, normalizzata)
   nei limiti del polso. Vuole gli assi della mano gia' calcolati (assiMano). */
function limitaPolso(pl, out) {
  /* l'avambraccio espresso nella mano: a lungo l'asse, b verso il dorso, d verso il mignolo */
  var a = out.dot(hL), b = out.dot(hX), d = out.dot(hT);
  if (a < 0.05) a = 0.05;                          /* mai oltre i 90 gradi */
  /* avambraccio inclinato verso il dorso = mano piegata verso il palmo (flessione) */
  var fe = Math.atan2(b, a), ru = Math.atan2(d, a);
  fe = Math.max(-lim(pl.wristExt, 50), Math.min(lim(pl.wristFlex, 60), fe));
  /* avambraccio verso il mignolo = mano piegata verso il pollice (radiale) */
  ru = Math.max(-lim(pl.wristUln, 32), Math.min(lim(pl.wristRad, 18), ru));
  return out.copy(hL).addScaledVector(hX, Math.tan(fe)).addScaledVector(hT, Math.tan(ru)).normalize();
}

/* Direzione comoda dell'avambraccio (dal gomito al polso) nella stanza, in `out`. */
function avambraccio(P, pl, out) {
  assiMano(P.sq, pl.hand);
  /* posizione comoda: avambraccio in avanti, appena in basso e verso il centro */
  vC.set(-0.05 * pl.hand, -0.25, -1).normalize().applyAxisAngle(ASSE_Y, P.ty);
  /* quanto l'avambraccio segue comunque la mano (un braccio vero non resta fermo) */
  var segui = pl.armFollow === undefined ? 0.45 : pl.armFollow;
  out.copy(vC).multiplyScalar(1 - segui).addScaledVector(hL, segui);
  if (out.lengthSq() < 1e-6) out.copy(hL);
  out.normalize();
  return limitaPolso(pl, out);
}

/* punto del polso (dove la mano si attacca all'avambraccio) nella stanza */
function polso(P, pl, out) {
  out.set(pl.hand * POLSO_X, -POLSO_L * PRESA_S, POLSO_L * PRESA_C).applyQuaternion(P.sq);
  return out.add(P.sp);
}

/* stima comoda del braccio: pende dalla spalla, un po' in fuori e in
   avanti, e segue l'avambraccio */
function gomitoDir(P, pl, F, out) {
  return out.set(0.14 * pl.hand, -1, -0.60).applyAxisAngle(ASSE_Y, P.ty).addScaledVector(F, 0.85).normalize();
}

/* distanza minima spalla-polso: quella col gomito piegato di GOMITO_MAX */
function distMin(L1, L2) {
  return Math.sqrt(L1 * L1 + L2 * L2 - 2 * L1 * L2 * Math.cos((180 - GOMITO_MAX) * GR));
}

/* Gomito sulla cerniera fra la spalla S e il polso W (vedi sopra), in `out`. */
function gomitoIK(S, W, L1, L2, pl, ty, out, P) {
  vD.copy(W).sub(S);
  var d = vD.length();
  if (d < 1e-6) { vD.set(0, -1, 0); d = 1e-6; } else vD.multiplyScalar(1 / d);
  d = Math.max(distMin(L1, L2), Math.min(L1 + L2 - 1e-6, d));
  var a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  var r = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  vK.copy(S).addScaledVector(vD, a);                    /* centro del cerchio */
  /* punta naturale del gomito, nel frame del busto */
  var su = Math.max(0, Math.min(1, (W.y - S.y) / 0.25)); /* mano sopra la spalla */
  vN.set(0.55 * pl.hand, -1 + 0.6 * su, 0.35 - 1.3 * su).applyAxisAngle(ASSE_Y, ty);
  vN.addScaledVector(vD, -vN.dot(vD));
  if (vN.lengthSq() < 1e-6) {                           /* polso proprio nella direzione naturale */
    vN.set(pl.hand, 0, 0).applyAxisAngle(ASSE_Y, ty);
    vN.addScaledVector(vD, -vN.dot(vD));
  }
  vN.normalize();
  out.copy(vK).addScaledVector(vN, r);
  /* gomito dentro il busto: la punta gira verso fuori e in avanti, tanto
     piu' quanto e' dentro (gradualmente, cosi' non scatta) */
  var k = P ? nelBusto(out, P, 0.04) : 0;
  if (k > 0) {
    vB.set(0.7 * pl.hand, -0.3, -0.65).applyAxisAngle(ASSE_Y, ty);
    vB.addScaledVector(vD, -vB.dot(vD));
    if (vB.lengthSq() > 1e-6) {
      vN.lerp(vB.normalize(), Math.min(1, k / 0.35));
      if (vN.lengthSq() > 1e-6) out.copy(vK).addScaledVector(vN.normalize(), r);
    }
  }
  return out;
}

/* BUSTO: un cilindro ellittico verticale nel frame del busto, rispetto
   agli occhi (x di lato, y in alto, z indietro). Mano e gomito non ci
   entrano: chi porta la mano destra a sinistra la porta DAVANTI al petto
   (2026-11-14: senza, in 363 orientamenti su 8064 il polso o il gomito
   finivano dentro il fianco). Ellittico e non una scatola: si esce verso il
   bordo piu' vicino con continuita', mentre la scatola faceva saltare la
   mano di colpo entrando da un lato. */
var BUSTO_X = 0.15, BUSTO_Z = 0.11, BUSTO_ZC = 0.01, BUSTO_SU = 0.05, BUSTO_GIU = -1.3;
var vB = new THREE.Vector3(), vB2 = new THREE.Vector3();
/* quanto V e' dentro il busto allargato di `m`: 0 fuori, fino a 1 al centro;
   in vB2 il punto nel frame del busto */
function nelBusto(V, P, m) {
  vB2.copy(V).sub(P.hp).applyAxisAngle(ASSE_Y, -P.ty);
  if (vB2.y > BUSTO_SU || vB2.y < BUSTO_GIU) return 0;
  var qx = vB2.x / (BUSTO_X + m), qz = (vB2.z - BUSTO_ZC) / (BUSTO_Z + m);
  var q = Math.sqrt(qx * qx + qz * qz);
  return q < 1 ? 1 - q : 0;
}
/* porta V sul bordo del busto, verso l'esterno piu' vicino */
function davantiAlBusto(V, P, m) {
  var k = nelBusto(V, P, m);
  if (!k) return false;
  var q = 1 - k;
  if (q < 1e-4) { vB2.x = 0; vB2.z = BUSTO_ZC - (BUSTO_Z + m); }
  else { vB2.x /= q; vB2.z = BUSTO_ZC + (vB2.z - BUSTO_ZC) / q; }
  V.copy(vB2).applyAxisAngle(ASSE_Y, P.ty).add(P.hp);
  return true;
}

/* polso W tenuto fra la distanza minima e il braccio teso */
function distanzaPolso(S, W, L1, L2) {
  vD.copy(W).sub(S);
  var d = vD.length(), dm = distMin(L1, L2), dx = L1 + L2 - 1e-4;
  if (d >= dm && d <= dx) return;
  if (d < 1e-6) vD.set(0, -1, 0); else vD.multiplyScalar(1 / d);
  W.copy(S).addScaledVector(vD, d < dm ? dm : dx);
}

function braccio(P, pl) {
  var yh = imbardata(P.hq);
  var limB = (pl.bodyFollow || 0) * GR;
  var d = avvolgi(yh - P.ty);
  if (d > limB) P.ty = avvolgi(yh - limB);
  else if (d < -limB) P.ty = avvolgi(yh + limB);

  var L1 = pl.upperArm || 0.30, L2 = pl.forearm || 0.26;
  avambraccio(P, pl, vF);
  gomitoDir(P, pl, vF, vU);
  spalla(P, pl, vS);
  /* polso stimato = spalla + braccio + avambraccio comodi */
  vW.copy(vS).addScaledVector(vU, L1).addScaledVector(vF, L2);
  for (var k = 0; k < PASSI_IK; k++) {
    davantiAlBusto(vW, P, 0.03);
    distanzaPolso(vS, vW, L1, L2);
    gomitoIK(vS, vW, L1, L2, pl, P.ty, vE, P);
    vF.copy(vW).sub(vE).normalize();
    limitaPolso(pl, vF);
    vW.copy(vE).addScaledVector(vF, L2);
  }
  /* elsa = polso meno l'offset della mano */
  vTmp.set(pl.hand * POLSO_X, -POLSO_L * PRESA_S, POLSO_L * PRESA_C).applyQuaternion(P.sq);
  P.sp.copy(vW).sub(vTmp);
  if (P.sp.y < 0.05) P.sp.y = 0.05;
}

/* Spalla, gomito e polso da una posa gia' fatta (anche letta da un log),
   con la stessa regola di braccio(): gomito sulla cerniera, poi avambraccio
   nei limiti del polso e gomito in fondo all'avambraccio. */
function arto(P, pl, oS, oE, oW) {
  var L1 = pl.upperArm || 0.30, L2 = pl.forearm || 0.26;
  spalla(P, pl, oS);
  polso(P, pl, oW);
  assiMano(P.sq, pl.hand);
  gomitoIK(oS, oW, L1, L2, pl, P.ty, oE, P);
  vF.copy(oW).sub(oE).normalize();
  limitaPolso(pl, vF);
  oE.copy(oW).addScaledVector(vF, -L2);
}

/* --- misure -----------------------------------------------------------------
   Angoli leggibili da un fotogramma: quello che serve a chi guarda la timeline. */
var qM = new THREE.Quaternion(), vM = new THREE.Vector3();
var GRADI = 180 / Math.PI;
function misure(d, lamaTot) {
  qM.set(d[1], d[2], d[3], d[4]);
  eul.setFromQuaternion(qM, 'YXZ');
  var m = { testaYaw: -eul.y * GRADI, testaPitch: eul.x * GRADI, testaRoll: -eul.z * GRADI };
  qM.set(d[8], d[9], d[10], d[11]);
  vM.set(0, 1, 0).applyQuaternion(qM);
  m.lamaAz = Math.atan2(vM.x, -vM.z) * GRADI;                 /* 0 = avanti, + destra */
  m.lamaEl = Math.asin(Math.max(-1, Math.min(1, vM.y))) * GRADI;
  m.punta = [d[12] + vM.x * lamaTot, d[13] + vM.y * lamaTot, d[14] + vM.z * lamaTot];
  m.mano = [d[12], d[13], d[14]];
  m.w = d[16];
  m.busto = -(d[17] || 0) * GRADI;
  return m;
}

VT.Pose = { N: N, nuova: nuova, codifica: codifica, decodifica: decodifica, interpola: interpola,
            braccio: braccio, arto: arto, spalla: spalla, PRESA_GRADI: PRESA_GRADI, imbardata: imbardata, avvolgi: avvolgi, misure: misure };
})();
