/* ==========================================================================
   config.js - lettura di config.txt con la STESSA semantica del Trainer.

   Il Trainer non ha un endpoint di configurazione: legge il file statico con
   un fetch e lo analizza con SPEC. Questa app fa esattamente la stessa cosa,
   sullo stesso file, perche' dopo la fusione ci sara' un solo config.txt e un
   solo parser. Se le due semantiche divergessero, lo stesso file darebbe
   risultati diversi nelle due meta' della stessa pagina.

   Regola per singolo parametro, copiata da parseConfig() del Trainer:
   valore malformato -> default DI QUEL parametro; fuori intervallo ->
   default, oppure limitato se clamp: true. Il resto del file resta valido.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};

/* --- parser dei tipi: le stesse cinque funzioni del Trainer ---------------
   Vanno ricreate qui e non importate perche' in modalita' standalone il
   Trainer non c'e'. Dopo la fusione questi doppioni restano inerti: SPEC
   resta uno solo, e' quello del Trainer, e Object.assign ci versa dentro
   solo le chiavi nuove. */
function pInt(s) { return /^[+-]?\d+$/.test(s) ? parseInt(s, 10) : null; }
function pNum(s) { return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s) ? parseFloat(s) : null; }
function pB01(s) { return s === '0' ? 0 : (s === '1' ? 1 : null); }
function pHex(s) { return /^#?[0-9a-fA-F]{6}$/.test(s) ? ('#' + s.replace('#', '')) : null; }
function pStr(s) { return s; }

var PARSER = { int: pInt, num: pNum, b01: pB01, hex: pHex, str: pStr };

/* Un enum e' una stringa ristretta a un elenco. Il Trainer non ha questo
   tipo, quindi si degrada a pStr con un controllo in piu': cosi' la funzione
   che finisce dentro SPEC ha la stessa firma di tutte le altre e il Trainer
   non si accorge della differenza. */
function makeEnumParser(values) {
  return function (s) { return values.indexOf(s) >= 0 ? s : null; };
}

/* --- schema ---------------------------------------------------------------
   Sta in index.html dentro <script type="application/json"
   id="param-schema">. Un solo posto: lo leggono questa app (dal DOM), la GUI
   di tuning (con fetch + DOMParser) e il server (leggendo il file). */
var schema = null;      /* oggetto grezzo dal JSON */
var specAll = null;     /* tutte le chiavi, formato SPEC */
var specNew = null;     /* solo owner=lightsaber-ble, formato SPEC */
var ordine = [];

function buildSpecEntry(def) {
  var p = (def.type === 'enum') ? makeEnumParser(def.values || []) : PARSER[def.type];
  if (!p) throw new Error('tipo sconosciuto nello schema: ' + def.type);
  var e = { def: def.def, p: p };
  if (def.min !== undefined) e.min = def.min;
  if (def.max !== undefined) e.max = def.max;
  if (def.clamp) e.clamp = true;
  return e;
}

function loadSchema() {
  if (schema) return schema;
  var el = document.getElementById('param-schema');
  if (!el) throw new Error('blocco #param-schema non trovato nella pagina');
  schema = JSON.parse(el.textContent);

  specAll = {}; specNew = {}; ordine = [];
  Object.keys(schema).forEach(function (k) {
    var e = buildSpecEntry(schema[k]);
    specAll[k] = e;
    ordine.push(k);
    /* Tutto quello che il blocco SPEC del Trainer non ha: le chiavi della
       spada e quelle del gioco (owner "game"). */
    if (schema[k].owner !== 'trainer') specNew[k] = e;
  });
  return schema;
}

/* Le chiavi nuove, pronte per Object.assign(SPEC, SaberBLE.spec()) nel
   Trainer. Volutamente NON contiene le chiavi owner="trainer": quelle il
   Trainer ce le ha gia', e riscriverle vorrebbe dire avere due sorgenti di
   verita' per gli stessi min/max. */
function spec() { loadSchema(); return specNew; }

/* Tutte le chiavi: serve solo in modalita' standalone, dove SPEC non esiste
   e questa app deve conoscere anche i parametri del Trainer che usa. */
function specFull() { loadSchema(); return specAll; }

function ordineChiavi() { loadSchema(); return ordine; }

/* --- parseConfig: identica a quella del Trainer, su specFull() ----------- */
function parseConfig(txt) {
  var SPEC = specFull();
  var out = {}, warn = [], k;
  for (k in SPEC) out[k] = SPEC[k].def;

  txt.split(/\r?\n/).forEach(function (raw, i) {
    var line = raw.trim();
    if (!line || line.charAt(0) === '#') return;

    var eq = line.indexOf('=');
    if (eq < 0) { warn.push('riga ' + (i + 1) + ': manca "=" -> ignorata'); return; }

    var key = line.slice(0, eq).trim();
    var val = line.slice(eq + 1).trim();
    var sp  = SPEC[key];
    /* Le chiavi che non conosciamo NON sono un errore: sono del Trainer
       (scenario, musica, distorsione...) e vanno lasciate stare. Il Trainer
       fa il contrario e segnala le nostre: vedi la nota di compatibilita' nel
       README. Dopo la fusione nessuna delle due ha piu' chiavi sconosciute. */
    if (!sp) return;

    var v = sp.p(val);
    if (v === null) {
      warn.push(key + ': "' + val + '" non valido -> default ' + sp.def);
      return;
    }
    if (sp.min !== undefined && (v < sp.min || v > sp.max)) {
      if (sp.clamp) {
        var c = Math.min(sp.max, Math.max(sp.min, v));
        warn.push(key + ': ' + v + ' fuori intervallo -> limitato a ' + c);
        v = c;
      } else {
        warn.push(key + ': ' + v + ' fuori [' + sp.min + ',' + sp.max + '] -> default ' + sp.def);
        return;
      }
    }
    out[key] = v;
  });

  return { cfg: out, warn: warn };
}

/* --- stato della configurazione ------------------------------------------ */
var stato = {
  cfg: null,
  status: 'mai letto',
  warn: [],
  pollT: null
};

var consumatori = [];   /* funzioni chiamate ad ogni applyConfig */

function ora() { return new Date().toLocaleTimeString(); }

/* Cache-busting sia dall'header sia dalla query string: non tutti i browser
   onorano il primo su una richiesta gia' in cache. Identico al Trainer. */
function loadConfig(motivo) {
  /* vr3dsaber_web: stessa fonte del Trainer (copia del telefono, se no il
     config.txt pubblicato). Nel Trainer questo poll e' comunque spento. */
  return WebStore.testoConfig()
    .then(function (txt) {
      var res = parseConfig(txt);
      stato.warn = res.warn;
      stato.status = ora() + ' [' + motivo + '] letto, ' + res.warn.length + ' avvisi';
      res.warn.forEach(function (w) { console.warn('[sb-config] ' + w); });
      applyConfig(res.cfg);
    })
    .catch(function (e) {
      var msg = (e && e.message) || String(e);
      stato.status = ora() + ' [' + motivo + '] NON letto (' + msg + ')';
      console.warn('[sb-config] ' + stato.status);
      /* Primo avvio senza file: si parte tutto a default. Rilettura fallita:
         restano attivi i valori correnti, come vuole la specifica. */
      if (!stato.cfg) {
        stato.warn = ['configurazione non raggiungibile: valori predefiniti'];
        applyConfig(parseConfig('').cfg);
      }
    });
}

function applyConfig(next) {
  var old = stato.cfg;
  stato.cfg = next;
  applyPoll(old);
  consumatori.forEach(function (fn) {
    try { fn(next, old); } catch (e) { console.warn('[sb-config] consumatore: ' + e); }
  });
}

/* refresh_poll_sec e' del Trainer: qui lo si RILEGGE, non lo si duplica.
   Dopo la fusione questo timer va spento (il Trainer ne ha gia' uno che
   chiamera' SaberBLE.applyConfig): vedi docs/INTEGRAZIONE_TRAINER.md. */
var pollAbilitato = true;
function applyPoll(old) {
  if (!pollAbilitato) return;
  var s = stato.cfg.refresh_poll_sec;
  if (old && old.refresh_poll_sec === s) return;
  if (stato.pollT) { clearInterval(stato.pollT); stato.pollT = null; }
  if (s > 0) stato.pollT = setInterval(function () { loadConfig('poll ' + s + 's'); }, s * 1000);
}

function disabilitaPoll() {
  pollAbilitato = false;
  if (stato.pollT) { clearInterval(stato.pollT); stato.pollT = null; }
}

function onConfig(fn) { consumatori.push(fn); if (stato.cfg) fn(stato.cfg, null); }

function cfg() { return stato.cfg; }
function get(k) { return stato.cfg ? stato.cfg[k] : specFull()[k].def; }

NS._config = {
  spec: spec,
  specFull: specFull,
  ordine: ordineChiavi,
  schema: function () { return loadSchema(); },
  parseConfig: parseConfig,
  loadConfig: loadConfig,
  applyConfig: applyConfig,
  disabilitaPoll: disabilitaPoll,
  onConfig: onConfig,
  cfg: cfg,
  get: get,
  stato: stato
};

})();
