/* ==========================================================================
   head.js - orientamento della testa: sensori del telefono oppure simulato.

   Sensori: scomposizione ZXY della specifica W3C, -90 gradi attorno a X per
   passare dal dispositivo alla camera (che guarda lungo -Z), poi la rotazione
   dello schermo. Uguale a vr3dtrainer_web, con in piu' `yawRif`: l'imbardata
   che i sensori avevano all'ingresso diventa l'"avanti" della stanza.
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};
var DEG = Math.PI / 180;

function Testa() {
  var T = this;
  T.modo = 'sensori';              /* sensori | sim */
  T.ok = false;                    /* e' arrivato almeno un evento dei sensori */
  T.assoluto = false;
  T.ori = { a: 0, b: 0, g: 0 };
  T.sim = { yaw: 0, pitch: 0, roll: 0, x: 0, z: 0 };   /* gradi (yaw + = destra), metri */
  T.yawRif = 0;
  T.onGrezzo = null;               /* function (a, b, g, assoluto): per il log */

  var zee = new THREE.Vector3(0, 0, 1), asseY = new THREE.Vector3(0, 1, 0);
  var eul = new THREE.Euler(), qTmp = new THREE.Quaternion(), qRif = new THREE.Quaternion(), qRic = new THREE.Quaternion();
  var qMeno90 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
  var angoloSchermo = 0;

  function leggiAngolo() {
    var a = 0;
    if (window.screen && screen.orientation && typeof screen.orientation.angle === 'number') a = screen.orientation.angle;
    else if (typeof window.orientation === 'number') a = window.orientation;
    angoloSchermo = a;
  }

  /* Su Chrome Android arrivano ENTRAMBI gli eventi e il loro alpha ha zero
     diverso: se c'e' l'assoluto comanda lui e il relativo viene ignorato. */
  function onOri(e, ass) {
    if (e.alpha === null && e.beta === null && e.gamma === null) return;
    if (T.assoluto && !ass) return;
    if (ass) T.assoluto = true;
    T.ori.a = e.alpha || 0; T.ori.b = e.beta || 0; T.ori.g = e.gamma || 0;
    T.ok = true;
    if (T.onGrezzo) T.onGrezzo(T.ori.a, T.ori.b, T.ori.g, ass);
  }
  function onAss(e) { onOri(e, true); }
  function onRel(e) { onOri(e, false); }

  function ascolta() {
    window.addEventListener('deviceorientationabsolute', onAss);
    window.addEventListener('deviceorientation', onRel);
  }

  /* Da chiamare DENTRO un gesto dell'utente: iOS concede il permesso solo li'. */
  T.avvia = function () {
    leggiAngolo();
    window.addEventListener('orientationchange', function () { setTimeout(leggiAngolo, 200); });
    if (window.screen && screen.orientation && screen.orientation.addEventListener) {
      screen.orientation.addEventListener('change', leggiAngolo);
    }
    ascolta();
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      return DeviceOrientationEvent.requestPermission().then(function (r) { if (r === 'granted') ascolta(); return r; })
        .catch(function () { return 'negato'; });
    }
    return Promise.resolve('ok');
  };

  function dispositivo(q) {
    eul.set(T.ori.b * DEG, T.ori.a * DEG, -T.ori.g * DEG, 'YXZ');
    q.setFromEuler(eul);
    q.multiply(qMeno90);
    q.multiply(qTmp.setFromAxisAngle(zee, -angoloSchermo * DEG));
  }

  /* Quaternione della testa nella STANZA. */
  T.leggi = function (q) {
    if (T.modo === 'sim') {
      eul.set(T.sim.pitch * DEG, -T.sim.yaw * DEG, -T.sim.roll * DEG, 'YXZ');
      q.setFromEuler(eul);
      return q;
    }
    if (!T.ok) { q.identity(); return q; }       /* sensori muti: si guarda l'orizzonte */
    dispositivo(q);
    q.premultiply(qRif.setFromAxisAngle(asseY, -T.yawRif));
    return q;
  };

  /* La direzione in cui si guarda ADESSO diventa l'avanti della stanza. */
  T.ricentra = function () {
    if (T.modo === 'sim') { T.sim.yaw = 0; return; }
    if (!T.ok) return;
    /* NON qTmp: dispositivo() lo usa come appoggio e si sovrascriveva,
       e il ricentraggio della testa non faceva nulla */
    dispositivo(qRic);
    eul.setFromQuaternion(qRic, 'YXZ');
    T.yawRif = eul.y;
  };
}

VT.Testa = Testa;
})();
