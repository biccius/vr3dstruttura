/* I moduli js/vendor/saber-ble/ (copiati da vr3dtrainer_web) chiedono a
   window.WebStore due cose soltanto: il testo della configurazione e la
   lettura di un file accanto alla pagina. Qui la configurazione della spada
   e' saber_config.txt, oppure la copia salvata nel browser. */
(function () {
'use strict';
var CHIAVE = 'vr3dtest.saber_config.txt';

function leggiFile(percorso) {
  return fetch(percorso + (percorso.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
}

function testoConfig() {
  var locale = null;
  try { locale = localStorage.getItem(CHIAVE); } catch (e) {}
  if (locale !== null) return Promise.resolve(locale);
  return leggiFile('saber_config.txt').catch(function () { return ''; });
}

window.WebStore = {
  leggiFile: leggiFile,
  testoConfig: testoConfig,
  salvaConfig: function (testo) { try { localStorage.setItem(CHIAVE, testo); } catch (e) {} },
  ripristinaConfig: function () { try { localStorage.removeItem(CHIAVE); } catch (e) {} }
};
})();
