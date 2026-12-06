/* ==========================================================================
   recorder.js - REGISTRAZIONE e SESSIONE.

   Il log e' il flusso: le stesse righe JSON che vanno in rete finiscono nel
   file, una per riga (.jsonl):
     {"k":"m", ...}            intestazione: sid, ep (ora di inizio), schermo...
     {"k":"w","t":..,"w":{}}   documento mondo intero
     {"k":"p","t":..,"p":"saber.len","v":0.9,"da":"regia"}   patch
     {"k":"f","d":[18 numeri]} posa (vedi pose.js)
     {"k":"e","t":..,"e":"nome", ...}   evento
     {"k":"s","t":..,"fps":..} statistiche del giocatore, una al secondo

   VT.Registro  scrive le righe in IndexedDB a pezzi (niente server: funziona
                anche sul telefono offline) e le esporta come file.
   VT.Sessione  tiene in memoria una sessione (in diretta o letta da file) e
                risponde a "com'era tutto all'istante t?": e' la base di
                spettatore, replay e timeline.
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

/* ------------------------------------------------------------------ archivio */
var dbP = null;
function db() {
  if (dbP) return dbP;
  dbP = new Promise(function (ok, ko) {
    var r = indexedDB.open('vr3dtest', 1);
    r.onupgradeneeded = function () {
      var d = r.result;
      d.createObjectStore('sessioni', { keyPath: 'sid' });
      d.createObjectStore('pezzi', { keyPath: ['sid', 'i'] });
    };
    r.onsuccess = function () { ok(r.result); };
    r.onerror = function () { dbP = null; ko(r.error); };
  });
  return dbP;
}
function fatto(tx) {
  return new Promise(function (ok, ko) { tx.oncomplete = function () { ok(); }; tx.onerror = tx.onabort = function () { ko(tx.error); }; });
}

function Registro() {
  var R = this;
  var info = null, righe = [], pezzo = 0, coda = Promise.resolve(), timer = null;
  R.attivo = function () { return !!info; };
  R.sid = function () { return info ? info.sid : null; };

  R.apri = function (meta) {
    R.chiudi();
    info = { sid: meta.sid, inizio: Date.now(), fine: 0, n: 0, byte: 0, fonte: meta.fonte || 'giocatore',
             stanza: meta.stanza || '', sec: 0 };
    righe = []; pezzo = 0;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    timer = setInterval(R.salva, 2000);
    return info.sid;
  };

  R.scrivi = function (riga) {
    if (!info) return;
    righe.push(riga);
    if (righe.length >= 600) R.salva();
  };

  R.durata = function (sec) { if (info) info.sec = sec; };

  R.salva = function () {
    if (!info || !righe.length) return coda;
    var testo = righe.join('\n') + '\n', n = righe.length, i = pezzo++, io = info;
    righe = [];
    io.n += n; io.byte += testo.length; io.fine = Date.now();
    var copia = JSON.parse(JSON.stringify(io));
    coda = coda.then(db).then(function (d) {
      var tx = d.transaction(['sessioni', 'pezzi'], 'readwrite');
      tx.objectStore('pezzi').put({ sid: io.sid, i: i, testo: testo });
      tx.objectStore('sessioni').put(copia);
      return fatto(tx);
    }).catch(function (e) { console.warn('[REC] salvataggio fallito: ' + ((e && e.message) || e)); });
    return coda;
  };

  R.chiudi = function () {
    if (!info) return Promise.resolve();
    clearInterval(timer);
    var p = R.salva();
    info = null;
    return p;
  };
}

Registro.elenco = function () {
  return db().then(function (d) {
    return new Promise(function (ok, ko) {
      var r = d.transaction('sessioni').objectStore('sessioni').getAll();
      r.onsuccess = function () { ok(r.result.sort(function (a, b) { return b.inizio - a.inizio; })); };
      r.onerror = function () { ko(r.error); };
    });
  });
};

Registro.testo = function (sid) {
  return db().then(function (d) {
    return new Promise(function (ok, ko) {
      var r = d.transaction('pezzi').objectStore('pezzi').getAll(IDBKeyRange.bound([sid, 0], [sid, Infinity]));
      r.onsuccess = function () { ok(r.result.map(function (p) { return p.testo; }).join('')); };
      r.onerror = function () { ko(r.error); };
    });
  });
};

Registro.cancella = function (sid) {
  return db().then(function (d) {
    var tx = d.transaction(['sessioni', 'pezzi'], 'readwrite');
    tx.objectStore('sessioni').delete(sid);
    tx.objectStore('pezzi').delete(IDBKeyRange.bound([sid, 0], [sid, Infinity]));
    return fatto(tx);
  });
};

/* salva nell'archivio un testo intero (file importato, diretta registrata dalla regia) */
Registro.importa = function (sid, testo, extra) {
  var n = 0;
  for (var i = 0; i < testo.length; i++) if (testo.charCodeAt(i) === 10) n++;
  return db().then(function (d) {
    var tx = d.transaction(['sessioni', 'pezzi'], 'readwrite');
    tx.objectStore('pezzi').delete(IDBKeyRange.bound([sid, 0], [sid, Infinity]));
    tx.objectStore('pezzi').put({ sid: sid, i: 0, testo: testo });
    tx.objectStore('sessioni').put(Object.assign({ sid: sid, inizio: Date.now(), fine: Date.now(), n: n, byte: testo.length,
                                                   fonte: 'importata', stanza: '', sec: 0 }, extra || {}));
    return fatto(tx);
  });
};

Registro.scarica = function (nome, testo) {
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([testo], { type: 'application/x-ndjson' }));
  a.download = nome;
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
};

VT.Registro = Registro;

/* ------------------------------------------------------------------ sessione */
function Sessione() {
  var S = this;
  S.svuota = function () {
    S.meta = null;
    S.mondo0 = null;             /* il documento all'inizio */
    S.mondoT = 0;
    S.pose = [];                 /* vettori di 18 numeri, in ordine di tempo */
    S.patch = [];                /* { t, p, v, da } */
    S.eventi = [];               /* { t, e, ... } */
    S.stat = [];                 /* { t, fps, ... } */
    S.righe = [];                /* il testo originale, per salvare */
    S.t0 = 0; S.t1 = 0;
    S.versione = 0;              /* cambia a ogni patch/mondo: chi disegna la timeline lo guarda */
  };
  S.svuota();

  /* Una riga del flusso. Ritorna il tipo ('f', 'p', ...) o null. */
  S.aggiungi = function (riga) {
    var m;
    try { m = JSON.parse(riga); } catch (e) { return null; }
    if (!m || !m.k) return null;
    switch (m.k) {
      case 'f':
        if (!m.d || m.d.length < 17) return null;
        /* una posa piu' vecchia dell'ultima = pacchetti arrivati in disordine: si scarta */
        if (S.pose.length && m.d[0] <= S.pose[S.pose.length - 1][0]) return null;
        if (!S.pose.length) S.t0 = m.d[0];
        S.pose.push(m.d); S.t1 = m.d[0];
        break;
      case 'm': S.meta = m; break;
      case 'w':
        if (m.m && !S.meta) S.meta = m.m;
        if (!S.mondo0) { S.mondo0 = VT.World.completa(m.w); S.mondoT = m.t || 0; S.versione++; }
        else return 'w2';                         /* ripetizione periodica: non serve tenerla */
        break;
      case 'p': S.patch.push(m); S.versione++; break;
      case 'e': S.eventi.push(m); S.versione++; break;
      case 's': S.stat.push(m); break;
      default: return null;
    }
    S.righe.push(riga);
    return m.k;
  };

  S.carica = function (testo) {
    S.svuota();
    var a = testo.split('\n');
    for (var i = 0; i < a.length; i++) if (a[i]) S.aggiungi(a[i]);
    if (!S.mondo0) S.mondo0 = VT.World.predefinito();
    return S.pose.length;
  };

  S.testo = function () { return S.righe.join('\n') + '\n'; };
  S.durata = function () { return S.t1 - S.t0; };

  /* indice dell'ultima posa con tempo <= t (ricerca binaria) */
  S.indice = function (t) {
    var a = S.pose, lo = 0, hi = a.length - 1;
    if (hi < 0) return -1;
    if (t <= a[0][0]) return 0;
    if (t >= a[hi][0]) return hi;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (a[mid][0] <= t) lo = mid; else hi = mid; }
    return lo;
  };

  /* posa interpolata all'istante t */
  S.posa = function (t, P) {
    var i = S.indice(t);
    if (i < 0) return null;
    var a = S.pose[i], b = S.pose[i + 1];
    if (!b || t <= a[0] || b[0] - a[0] > 250) return VT.Pose.decodifica(a, P);   /* buco nel flusso: niente invenzioni */
    return VT.Pose.interpola(a, b, (t - a[0]) / (b[0] - a[0]), P);
  };

  /* il documento mondo com'era all'istante t: quello iniziale piu' le patch fino a t */
  S.mondo = function (t) {
    var d = VT.World.clona(S.mondo0 || VT.World.predefinito());
    for (var i = 0; i < S.patch.length; i++) {
      if (S.patch[i].t > t) break;
      VT.World.scrivi(d, S.patch[i].p, S.patch[i].v);
    }
    return d;
  };

  /* quante patch sono in vigore all'istante t: se non cambia, il mondo non va rifatto */
  S.patchFino = function (t) {
    var n = 0;
    while (n < S.patch.length && S.patch[n].t <= t) n++;
    return n;
  };
}

VT.Sessione = Sessione;
})();
