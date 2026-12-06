/* ==========================================================================
   transport.js - il TRASPORTO fra giocatore e regia, dietro un'interfaccia.

   Chi lo usa vede solo questo:
     tr.pubblica(canale, riga, scartabile)   riga = una stringa JSON
     tr.ascolta(canale, fn(righe, reset), daInizio)
     tr.nuovaSessione(canale)                -> Promise
     tr.batti()                              da chiamare a ogni fotogramma
     tr.stato                                contatori per il debug
     tr.chiudi()
   Canali: 'st' = stato (giocatore -> regia), 'ct' = comandi (regia -> giocatore).

   Implementazioni:
     locale  BroadcastChannel: stesse schede/finestre dello stesso browser,
             nessun server. Latenza zero.
     http    api/relay.php: file in append + long-poll. Nessun processo
             persistente, si carica via FTP su un hosting cPanel + PHP.
             (in sviluppo dev/server.py risponde allo stesso indirizzo)
   Per cambiare trasporto in futuro (WebSocket, WebRTC) basta un terzo
   oggetto con gli stessi metodi: il resto del programma non lo sa.
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

/* ------------------------------------------------------------------ nessuno */
function Nessuno() {
  this.tipo = 'off'; this.stato = { inviati: 0, ricevuti: 0, errori: 0, scartati: 0, rtt: 0 };
  this.pubblica = this.batti = this.chiudi = function () {};
  this.ascolta = function () {};
  this.nuovaSessione = function () { return Promise.resolve(); };
}

/* ------------------------------------------------------------------- locale */
function Locale(opz) {
  var T = this, canali = {};
  T.tipo = 'locale';
  T.stato = { inviati: 0, ricevuti: 0, errori: 0, scartati: 0, rtt: 0 };
  function bc(c) {
    if (!canali[c]) canali[c] = new BroadcastChannel('vr3dtest:' + opz.stanza + ':' + c);
    return canali[c];
  }
  T.pubblica = function (c, riga) { bc(c).postMessage(riga); T.stato.inviati++; };
  T.ascolta = function (c, fn) {
    bc(c).addEventListener('message', function (e) {
      T.stato.ricevuti++;
      if (e.data === '\u0000nuova') fn([], true); else fn([e.data], false);
    });
  };
  T.nuovaSessione = function (c) { bc(c).postMessage('\u0000nuova'); return Promise.resolve(); };
  T.batti = function () {};
  T.chiudi = function () { for (var c in canali) canali[c].close(); };
}

/* --------------------------------------------------------------------- http */
function Http(opz) {
  var T = this;
  T.tipo = 'http';
  T.stato = { inviati: 0, ricevuti: 0, errori: 0, scartati: 0, rtt: 0 };
  var base = opz.url, invioMs = opz.invioMs || 100, chiuso = false;
  var code = {};                   /* canale -> { righe, scart[], inVolo, ultimo } */
  var MAX_CODA = 120;              /* ~4 s di pose: oltre, si buttano le piu' vecchie */

  function indirizzo(c, extra) {
    return base + '?r=' + encodeURIComponent(opz.stanza) + '&c=' + c +
           (opz.chiave ? '&k=' + encodeURIComponent(opz.chiave) : '') + (extra || '');
  }

  function coda(c) { return code[c] || (code[c] = { righe: [], scart: [], inVolo: false, ultimo: 0 }); }

  /* scartabile = true per le pose: se la rete non tiene il passo si perde una
     posa vecchia, mai una patch o un evento. */
  T.pubblica = function (c, riga, scartabile) {
    var q = coda(c);
    q.righe.push(riga); q.scart.push(!!scartabile);
    if (q.righe.length > MAX_CODA) {
      for (var i = 0; i < q.righe.length; i++) {
        if (q.scart[i]) { q.righe.splice(i, 1); q.scart.splice(i, 1); T.stato.scartati++; break; }
      }
    }
  };

  function spedisci(c, finale) {
    var q = coda(c);
    if (q.inVolo || !q.righe.length) return;
    var corpo = q.righe.join('\n'), n = q.righe.length, t0 = performance.now();
    q.righe = []; q.scart = [];
    q.inVolo = true; q.ultimo = t0;
    fetch(indirizzo(c), { method: 'POST', body: corpo, keepalive: !!finale && corpo.length < 60000,
                          headers: { 'Content-Type': 'text/plain' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); T.stato.inviati += n;
                           T.stato.rtt = T.stato.rtt * 0.8 + (performance.now() - t0) * 0.2; })
      .catch(function () { T.stato.errori++; T.stato.scartati += n; })
      .then(function () { q.inVolo = false; });
  }

  /* Il timer copre le schede in secondo piano; batti() (dal ciclo dei
     fotogrammi) tiene il ritmo quando i timer vengono rallentati. */
  T.batti = function () {
    var t = performance.now();
    for (var c in code) if (t - code[c].ultimo >= invioMs) spedisci(c);
  };
  var timer = setInterval(T.batti, invioMs);

  T.ascolta = function (c, fn, daInizio) {
    var o = daInizio ? 0 : -1, sessione = null, attesa = opz.attesaSec || 15;
    function giro() {
      if (chiuso) return;
      fetch(indirizzo(c, '&o=' + o + '&w=' + attesa), { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
        .then(function (txt) {
          var a = txt.indexOf('\n'), h = JSON.parse(a < 0 ? txt : txt.slice(0, a));
          var reset = sessione !== null && h.s !== sessione;
          sessione = h.s; o = h.o;
          var righe = a < 0 ? [] : txt.slice(a + 1).split('\n').filter(function (l) { return l; });
          T.stato.ricevuti += righe.length;
          if (reset || righe.length) fn(righe, reset);
          giro();
        })
        .catch(function () { T.stato.errori++; setTimeout(giro, 1000); });
    }
    giro();
  };

  T.nuovaSessione = function (c) {
    var q = coda(c); q.righe = []; q.scart = [];
    return fetch(indirizzo(c, '&nuova=1'), { method: 'POST', body: '' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); });
  };

  T.chiudi = function () { for (var c in code) spedisci(c, true); chiuso = true; clearInterval(timer); };

  /* registrazioni tenute dal server (il canale 'st' archiviato a ogni nuova sessione) */
  T.elenco = function () {
    return fetch(base + '?elenco=1' + (opz.chiave ? '&k=' + encodeURIComponent(opz.chiave) : ''), { cache: 'no-store' })
      .then(function (r) { return r.json(); });
  };
  T.registrazione = function (nome) {
    return fetch(base + '?rec=' + encodeURIComponent(nome) + (opz.chiave ? '&k=' + encodeURIComponent(opz.chiave) : ''), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
  };
}

/* tipo: auto | http | locale | off. 'auto' prova il relay e ripiega sul locale. */
function crea(opz) {
  opz = Object.assign({ tipo: 'auto', stanza: 'prova', url: 'api/relay.php', chiave: '' }, opz || {});
  if (opz.tipo === 'off') return Promise.resolve(new Nessuno());
  if (opz.tipo === 'locale') return Promise.resolve(new Locale(opz));
  var sonda = fetch(opz.url + '?ping=1' + (opz.chiave ? '&k=' + encodeURIComponent(opz.chiave) : ''), { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (j) { if (!j || j.ok !== 1) throw new Error('risposta inattesa'); return new Http(opz); });
  if (opz.tipo === 'http') return sonda;
  return sonda.catch(function () {
    return ('BroadcastChannel' in window) ? new Locale(opz) : new Nessuno();
  });
}

VT.Rete = { crea: crea };
})();
