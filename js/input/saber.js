/* ==========================================================================
   saber.js - orientamento della spada nella STANZA, da tre sorgenti:
     fissa  tenuta davanti al busto (telefono senza spada)
     sim    angoli simulati (tastiera, mouse, gesti di sim.js)
     ble    la spada vera, attraverso i moduli js/vendor/saber-ble (copiati
            da vr3dtrainer_web: connessione, calibrazione, fusione, countdown)

   SaberBLE restituisce l'assetto nel frame del GIOCATORE (+X destra, +Y alto,
   -Z l'avanti fissato dall'ultimo ricentraggio). Per portarlo nella stanza
   basta ruotarlo dell'imbardata che la testa aveva in quel momento:
       qStanza = Ry(yawAvanti) * qSaberBLE
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};
var DEG = Math.PI / 180;

function Spada() {
  var Sp = this;
  Sp.modo = 'fissa';
  Sp.sim = { az: 0, el: 25, roll: 0 };      /* gradi: az + = destra, el + = punta in alto */
  Sp.yawAvanti = 0;                         /* radianti, convenzione three (+ = sinistra) */
  Sp.onEvento = null;                       /* function (nome, dati) */

  var asseY = new THREE.Vector3(0, 1, 0);
  var eul = new THREE.Euler(), qA = new THREE.Quaternion(), qB = new THREE.Quaternion();
  var vD = new THREE.Vector3();
  var qRiposo = new THREE.Quaternion().setFromEuler(new THREE.Euler(-35 * DEG, 0, -12 * DEG, 'YXZ'));

  Sp.viva = function () { return Sp.modo === 'ble' && window.SaberBLE && SaberBLE.isLive(); };

  /* q = orientamento nella stanza. P = la posa corrente (serve il busto). */
  Sp.leggi = function (q, P, nowMs) {
    if (Sp.viva()) {
      /* copy() e non multiply() diretto: getQuaternionAdesso() ritorna un
         oggetto semplice {x,y,z,w}, e multiply() di three legge _x, _y... */
      qB.copy(SaberBLE.getQuaternionAdesso(nowMs));
      q.setFromAxisAngle(asseY, Sp.yawAvanti).multiply(qB);
      return q;
    }
    if (Sp.modo === 'sim') {
      eul.set((Sp.sim.el - 90) * DEG, -Sp.sim.az * DEG, 0, 'YXZ');
      q.setFromEuler(eul);
      q.multiply(qA.setFromAxisAngle(asseY, Sp.sim.roll * DEG));
      return q;
    }
    q.setFromAxisAngle(asseY, P.ty).multiply(qRiposo);
    return q;
  };

  /* L'avanti della spada = dove guarda la testa adesso. */
  Sp.fissaAvanti = function (qTesta, motivo, extra) {
    Sp.yawAvanti = VT.Pose.imbardata(qTesta);
    if (Sp.onEvento) Sp.onEvento('avanti_spada', Object.assign({ motivo: motivo, yaw: +(Sp.yawAvanti / DEG).toFixed(1) }, extra || {}));
  };

  /* true finche' l'avanti della spada non e' affidabile: lo zero del
     countdown e' buono solo col metodo 'lama' (lama tenuta orizzontale,
     puntata avanti). Spada appoggiata = nessuno zero; lama verticale =
     zero ricavato dall'impugnatura, che basta girare il polso per sbagliare
     di 135-170 gradi: la lama disegnata finisce dietro e i colpi sembrano
     al contrario. Il primo riallineamento lo rimette a false. */
  Sp.daRiallineare = false;

  /* --- aggancio di SaberBLE -------------------------------------------------
     opz: { host, entra(), testa: function () -> quaternione della testa,
            posa: function () -> posa corrente, vista: function () -> doc.view } */
  Sp.montaBLE = function (opz) {
    if (!window.SaberBLE || !SaberBLE.mountStart) throw new Error('moduli saber-ble non caricati');
    Sp.modo = 'ble';
    SaberBLE._config.disabilitaPoll();

    function applicaConfig(txt) {
      var res = SaberBLE._config.parseConfig(txt || '');
      var v = opz.vista ? opz.vista() : null;
      if (v) { res.cfg.stereo_mode = v.stereo; res.cfg.stereo_shift_px = v.shift; }
      SaberBLE.applyConfig(res.cfg);
    }
    applicaConfig('');
    Sp.ricaricaConfig = function () { return WebStore.testoConfig().then(applicaConfig); };
    Sp.ricaricaConfig();

    SaberBLE.mountStart(opz.host);
    SaberBLE.onEnterVR(opz.entra);

    SaberBLE.addEventListener('state', function (e) {
      var s = e.detail.stato;
      if (Sp.onEvento) Sp.onEvento('spada_stato', { stato: s });
      /* fine del countdown: il re-zero e' appena avvenuto e si guarda avanti */
      if (s === 'live') {
        var rif = SaberBLE.riferimentoCountdown ? SaberBLE.riferimentoCountdown() : null;
        Sp.daRiallineare = rif !== 'lama';
        Sp.fissaAvanti(opz.testa(true), 'countdown', { zero: rif || 'nessuno' });
      }
    });
    /* ricentrare la spada non deve far girare la stanza: solo la spada */
    SaberBLE.addEventListener('recentered', function (e) {
      if (e.detail.fonte !== 'rezero') { Sp.daRiallineare = false; Sp.fissaAvanti(opz.testa(false), e.detail.fonte); }
    });

    /* Il gesto di ricentraggio vale solo con la lama verso il centro della
       VISTA: gradi fra lama e sguardo, + = lama a destra, null se verticale. */
    SaberBLE.setAzimutLamaVista(function () {
      if (!SaberBLE.isLive()) return null;
      var P = opz.posa();
      vD.set(0, 1, 0).applyQuaternion(P.sq);
      if (Math.hypot(vD.x, vD.z) < 0.2) return null;
      var d = (Math.atan2(vD.x, -vD.z) + VT.Pose.imbardata(P.hq)) / DEG;
      while (d > 180) d -= 360;
      while (d <= -180) d += 360;
      return d;
    });
  };
}

VT.Spada = Spada;
})();
