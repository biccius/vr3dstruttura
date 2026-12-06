/* ==========================================================================
   play.js - la pagina del GIOCATORE.

   A ogni fotogramma: ingressi (sensori / spada / simulazione) -> posa ->
   scena -> disegno, e la stessa posa esce verso il log e verso la regia.
   Le modifiche al mondo arrivano come patch (dalla regia o da qui) e valgono
   dal fotogramma successivo.

   Parametri dell'indirizzo:
     stanza=nome   net=auto|http|locale|off   k=chiave   hz=30 (pose in rete)
     mono=1 / stereo=1   grezzi=1 (sensori grezzi nel log)   auto=sim
   ========================================================================== */
(function () {
'use strict';
var Q = new URLSearchParams(location.search);
var $ = function (id) { return document.getElementById(id); };
var ls = { leggi: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
           scrivi: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

function pulisciStanza(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'prova'; }
var stanza = pulisciStanza(Q.get('stanza') || ls.leggi('vr3dtest.stanza'));
ls.scrivi('vr3dtest.stanza', stanza);
var HZ = Math.max(5, Math.min(60, +Q.get('hz') || 30));
var chiave = Q.get('k') || '';

/* ------------------------------------------------------------------- mondo */
var doc;
try { doc = VT.World.completa(JSON.parse(ls.leggi('vr3dtest.mondo'))); } catch (e) { doc = VT.World.predefinito(); }
var sporco = null;                 /* sezioni da ricostruire al prossimo fotogramma */
var tSalva = 0;
function salvaMondo() {
  clearTimeout(tSalva);
  tSalva = setTimeout(function () { ls.scrivi('vr3dtest.mondo', JSON.stringify(doc)); }, 400);
}

/* --------------------------------------------------------------- componenti */
var glEl = $('gl');
var sc = new VT.Scena({});
var render = new VT.Render(glEl, sc, {});
var testa = new VT.Testa(), spada = new VT.Spada(), sim = new VT.Sim(testa, spada);
var reg = new VT.Registro(), tr = null;
var P = VT.Pose.nuova();
sc.applica(doc);

var st = { inVR: false, modo: '', sessione: false, t0: 0, ep: 0, sid: '', meta: null,
           ultimaSid: ls.leggi('vr3dtest.ultima') || '', conto: 0, contoFine: 0 };

function tOra() { return Math.round(performance.now() - st.t0); }

/* una riga verso il log e verso la regia */
function emetti(m, scartabile) {
  if (!st.sessione) return;
  var riga = JSON.stringify(m);
  reg.scrivi(riga);
  if (tr) tr.pubblica('st', riga, !!scartabile);
}
function evento(nome, dati) { emetti(Object.assign({ k: 'e', t: tOra(), e: nome }, dati || {})); }

/* ------------------------------------------------------------------- patch */
var RE_PERCORSO = /^(room|saber|player|view|debug|game|objs)(\.[A-Za-z0-9]{1,24})?$/;
function patch(p, v, da) {
  if (typeof p !== 'string' || !RE_PERCORSO.test(p) || v === undefined) return false;
  if (p === 'objs' && !Array.isArray(v)) return false;
  if (p.indexOf('.') < 0 && p !== 'objs' && (typeof v !== 'object' || v === null)) return false;
  var sez = VT.World.scrivi(doc, p, v);
  sporco = sporco || {};
  for (var i = 0; i < sez.length; i++) sporco[sez[i]] = 1;
  emetti({ k: 'p', t: tOra(), p: p, v: v, da: da || 'giocatore' });
  salvaMondo();
  return true;
}

function comando(m) {
  switch (m.c) {
    case 'ricentra': ricentra('regia'); break;
    case 'sim': if (st.modo === 'sim') sim.avvia(m.g); break;
    case 'simferma': sim.ferma(); break;
    case 'marca': evento('marca', { txt: String(m.txt || '').slice(0, 80) }); break;
    case 'mondo':
      var d = VT.World.completa(m.w);
      ['room', 'saber', 'player', 'view', 'debug', 'game', 'objs'].forEach(function (s) { patch(s, d[s], 'regia'); });
      break;
    case 'ping': evento('pong', { id: m.id }); break;
  }
}

function daRegia(righe) {
  for (var i = 0; i < righe.length; i++) {
    var m; try { m = JSON.parse(righe[i]); } catch (e) { continue; }
    if (!m) continue;
    if (m.k === 'p') patch(m.p, m.v, 'regia');
    else if (m.k === 'c') comando(m);
  }
}

/* -------------------------------------------------------------------- rete */
var retePronta = VT.Rete.crea({ tipo: Q.get('net') || 'auto', stanza: stanza, chiave: chiave }).then(function (t) {
  tr = t;
  $('statoRete').textContent = 'rete: ' + (t.tipo === 'http' ? 'server (relay)' : t.tipo === 'locale' ? 'solo questo browser' : 'spenta');
  tr.ascolta('ct', daRegia, false);
}).catch(function (e) {
  $('statoRete').textContent = 'rete: non disponibile (' + ((e && e.message) || e) + ')';
});

/* ---------------------------------------------------------------- sessione */
function due(n) { return (n < 10 ? '0' : '') + n; }
function nuovoSid() {
  var d = new Date();
  return d.getFullYear() + due(d.getMonth() + 1) + due(d.getDate()) + '_' + due(d.getHours()) + due(d.getMinutes()) + due(d.getSeconds());
}

function avviaSessione() {
  st.t0 = performance.now(); st.ep = Date.now(); st.sid = nuovoSid();
  st.meta = { k: 'm', v: 1, sid: st.sid, ep: st.ep, stanza: stanza, modo: st.modo, hz: HZ,
              W: render.W, H: render.H, dpr: window.devicePixelRatio || 1, ua: navigator.userAgent };
  reg.apri({ sid: st.sid, stanza: stanza });
  st.ultimaSid = st.sid; ls.scrivi('vr3dtest.ultima', st.sid);
  /* Si aspetta che il trasporto sia pronto: entrando subito (rete lenta) la
     sessione partirebbe senza dirlo al server, e le pose finirebbero in coda
     alla sessione precedente. */
  var sid = st.sid;
  retePronta.then(function () { return tr ? tr.nuovaSessione('st') : null; }).catch(function () {}).then(function () {
    if (st.sid !== sid || !st.inVR) return;
    st.sessione = true;
    emetti(st.meta);
    emetti({ k: 'w', t: 0, w: doc });
    evento('entra', { modo: st.modo });
  });
}

function chiudiSessione(motivo) {
  if (!st.sessione) return;
  evento('esci', { motivo: motivo });
  st.sessione = false;
  reg.durata(tOra() / 1000);
  reg.chiudi();
  if (tr) tr.batti();
}

/* ------------------------------------------------------------- ricentraggio */
var qTesta = new THREE.Quaternion();
function ricentra(fonte) {
  testa.ricentra();
  testa.leggi(qTesta);
  if (spada.modo === 'ble') spada.fissaAvanti(qTesta, fonte);
  P.ty = VT.Pose.imbardata(qTesta);
  evento('ricentra', { fonte: fonte });
}

/* Telefono senza spada: non c'e' un gesto per dire "questo e' l'avanti".
   Si da' il tempo di indossare il visore, poi vale dove si sta guardando. */
var contoEl = $('conto');
/* I testi in sovrimpressione (una copia per occhio) seguono lo spostamento
   delle immagini: view.shift sposta ciascuna immagine di shift/2 pixel verso
   il centro (negativo) o verso fuori, e un testo rimasto al centro della sua
   meta' non si fonderebbe nel visore. */
function allineaTesti(el) {
  var d = el.children, m = (render.mono || doc.view.stereo !== 1) ? 0 : doc.view.shift / 2;
  if (d[0]) d[0].style.transform = m ? 'translateX(' + (-m) + 'px)' : '';
  if (d[1]) d[1].style.transform = m ? 'translateX(' + m + 'px)' : '';
}
function avviaConto(sec) {
  st.contoFine = performance.now() + sec * 1000;
  contoEl.classList.add('on');
}
function aggiornaConto(nowMs) {
  if (!st.contoFine) return;
  var r = Math.ceil((st.contoFine - nowMs) / 1000);
  if (r <= 0) {
    st.contoFine = 0; contoEl.classList.remove('on');
    ricentra('conto');
    return;
  }
  if (r !== st.conto) {
    st.conto = r;
    contoEl.classList.toggle('mono', render.mono || doc.view.stereo !== 1);
    allineaTesti(contoEl);
    var b = contoEl.querySelectorAll('b'), s = contoEl.querySelectorAll('span');
    for (var i = 0; i < b.length; i++) { b[i].textContent = r; s[i].textContent = 'INDOSSA IL VISORE E GUARDA AVANTI'; }
  }
}

/* ---------------------------------------------- riallineamento a lama avanti
   La lama tenuta puntata in avanti (quasi orizzontale, ferma, entro 45 gradi
   dal centro dello sguardo) per player.recenterSec secondi riallinea la spada:
   da quel momento "avanti" per la spada e' dove si sta guardando. Corregge la
   deriva dell'imbardata senza togliere il visore. player.recenter = 0 lo
   spegne. Dopo lo scatto bisogna muovere la lama prima che possa ripartire. */
var ria = { t0: 0, armato: true, lampoFino: 0, invito: false };
var vLama = new THREE.Vector3();
var RIA_EL = 15, RIA_AZ = 45, RIA_DPS = 40;
/* Quando lo zero del countdown non e' affidabile (spada.daRiallineare: spada
   appoggiata o verticale allo zero) l'avanti della spada puo' essere girato
   anche di 180 gradi e i colpi si vedono al contrario. Allora si chiede in
   visore di puntare la lama avanti, con soglie piu' larghe e senza la tenuta
   doppia: e' proprio il caso in cui la lama disegnata e' lontana dallo sguardo. */
var invitoEl = $('invito');
function mostraInvito(si) {
  if (si === ria.invito) return;
  ria.invito = si;
  invitoEl.classList.toggle('on', si);
  invitoEl.classList.toggle('mono', render.mono || doc.view.stereo !== 1);
  allineaTesti(invitoEl);
  if (si) evento('invito_riallinea');
}
function riallineamento(nowMs) {
  var pl = doc.player;
  if (nowMs < ria.lampoFino) { mostraInvito(false); sc.anello(1, true); return; }
  if (pl.recenter !== 1 || st.contoFine || !(st.modo === 'sim' || spada.viva())) { mostraInvito(false); ria.t0 = 0; sc.anello(0); return; }
  var urgente = spada.modo === 'ble' && spada.daRiallineare;
  mostraInvito(urgente);

  vLama.set(0, 1, 0).applyQuaternion(P.sq);
  var el = Math.asin(Math.max(-1, Math.min(1, vLama.y))) * GRADI;
  var scarto = (Math.atan2(vLama.x, -vLama.z) + VT.Pose.imbardata(P.hq)) * GRADI;
  while (scarto > 180) scarto -= 360;
  while (scarto <= -180) scarto += 360;
  /* NON si chiede che la lama DISEGNATA sia davanti allo sguardo: e' proprio
     quella che puo' essere sbagliata (spada appoggiata allo zero del countdown
     = nessun re-zero, lama disegnata anche a 180 gradi -> movimenti invertiti).
     Lama orizzontale, ferma e testa circa in piano bastano; se la lama disegnata
     e' lontana dallo sguardo la tenuta raddoppia, per non scattare su una
     guardia laterale tenuta ferma. */
  var pitchT = -new THREE.Euler().setFromQuaternion(P.hq, 'YXZ').x * GRADI;
  var ok = Math.abs(el) <= RIA_EL * (urgente ? 1.7 : 1) && P.w <= RIA_DPS * (urgente ? 1.5 : 1) &&
           P.ext > 0.5 && pitchT > -20 && pitchT < 40;
  if (!ok) { ria.t0 = 0; ria.armato = true; sc.anello(0); return; }
  if (!ria.armato) { sc.anello(0); return; }
  if (!ria.t0) ria.t0 = nowMs;
  var sec = Math.max(0.2, pl.recenterSec) * (urgente || Math.abs(scarto) <= RIA_AZ ? 1 : 2);
  var fr = (nowMs - ria.t0) / (sec * 1000);
  sc.anello(fr > 0.12 ? fr : 0, false);          /* un passaggio veloce non accende niente */
  if (fr < 1) return;

  ria.t0 = 0; ria.armato = false; ria.lampoFino = nowMs + 350;
  testa.leggi(qTesta);
  if (spada.viva()) SaberBLE.recenter();          /* emette 'recentered' -> fissaAvanti */
  else {
    var e = new THREE.Euler().setFromQuaternion(qTesta, 'YXZ');
    spada.sim.az = -e.y * GRADI;
  }
  spada.daRiallineare = false;
  mostraInvito(false);
  evento('riallinea', { scarto: +scarto.toFixed(1), el: +el.toFixed(1), urgente: urgente ? 1 : 0 });
  if (navigator.vibrate) { try { navigator.vibrate([40, 60, 40]); } catch (x) {} }
}

/* --------------------------------------------------------- ingresso / uscita */
var wake = null;
function tieniSveglio() {
  if (!navigator.wakeLock) return;
  navigator.wakeLock.request('screen').then(function (w) { wake = w; }).catch(function () {});
}

function ridimensiona() {
  render.ridimensiona(window.innerWidth, window.innerHeight);
  if (st.sessione) evento('resize', { W: render.W, H: render.H });
}

function mostraVR() {
  $('splash').classList.remove('on');
  $('vr').classList.add('on');
  ridimensiona();
}

function entra(modo) {
  st.modo = modo;
  if (gioco) gioco.sbloccaAudio();          /* serve un gesto dell'utente: e' questo */
  testa.modo = modo === 'sim' ? 'sim' : 'sensori';
  if (modo !== 'ble') spada.modo = modo === 'sim' ? 'sim' : 'fissa';
  render.mono = Q.get('mono') === '1' || (modo === 'sim' && Q.get('stereo') !== '1');
  $('pSim').classList.toggle('on', modo === 'sim');

  var passi = Promise.resolve();
  if (modo !== 'sim') {
    passi = testa.avvia().then(function (r) {
      if (r !== 'ok' && r !== 'granted') $('hud').textContent = 'permesso sensori negato';
    });
    var el = document.documentElement, fs = el.requestFullscreen || el.webkitRequestFullscreen;
    if (fs) { try { var pf = fs.call(el); if (pf && pf.catch) pf.catch(function () {}); } catch (e) {} }
    setTimeout(function () {
      if (window.screen && screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () {});
      ridimensiona();
    }, 120);
    tieniSveglio();
  }
  mostraVR();
  render.vista(doc.view);
  render.preriscalda();
  st.inVR = true;
  avviaSessione();
  if (modo === 'telefono') avviaConto(6);
  return passi;
}

function esci() {
  chiudiSessione('utente');
  st.inVR = false; st.contoFine = 0; contoEl.classList.remove('on');
  mostraInvito(false); spada.daRiallineare = false;
  if (gioco) gioco.spegni();
  sim.ferma();
  if (spada.modo === 'ble' && window.SaberBLE) { try { SaberBLE.disconnect(); } catch (e) {} }
  if (window.screen && screen.orientation && screen.orientation.unlock) { try { screen.orientation.unlock(); } catch (e) {} }
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
  if (wake) { try { wake.release(); } catch (e) {} wake = null; }
  $('menu').classList.remove('on');
  $('vr').classList.remove('on');
  $('splash').classList.add('on');
  mostraUltima();
}

/* ------------------------------------------------------------- allenamento
   Il gioco (js/game/ludo.js) vive nella scena e si comanda con la spada; qui
   gli si danno la posa a ogni fotogramma e il modo di chiudere tutto. */
var gioco = VT.Ludo ? new VT.Ludo({
  sc: sc, evento: evento, doc: function () { return doc; },
  fine: function () { setTimeout(esci, 0); }
}) : null;

/* ------------------------------------------------------------------- ciclo */
var tPrec = 0, tRete = 0, tStat = 0, tMondo = 0, tHud = 0;
var qPrec = new THREE.Quaternion(), haPrec = false;
var GRADI = 180 / Math.PI;

function fotogramma(nowMs) {
  var dt = tPrec ? Math.min(0.1, (nowMs - tPrec) / 1000) : 0;
  tPrec = nowMs;
  if (!st.inVR) return;

  if (sporco) {
    var sez = Object.keys(sporco); sporco = null;
    sc.applica(doc, sez);
    if (sez.indexOf('view') >= 0) render.vista(doc.view);
  }

  if (st.modo === 'sim') { sim.tastiera(dt); sim.aggiorna(nowMs); }
  aggiornaConto(nowMs);

  P.t = nowMs - st.t0;
  testa.leggi(P.hq);
  P.hp.set(doc.player.x + testa.sim.x, doc.player.eye, doc.player.z + testa.sim.z);
  spada.leggi(P.sq, P, nowMs);

  /* la lama esce e rientra in un quarto di secondo */
  /* nell'allenamento la lama la comanda il gioco: spenta nel menu, esce col roll */
  var vuole = gioco && gioco.attivo() ? (gioco.lama ? 1 : 0) : (doc.saber.on === 1 ? 1 : 0);
  if (P.ext !== vuole) P.ext = vuole > P.ext ? Math.min(1, P.ext + dt * 4) : Math.max(0, P.ext - dt * 4);

  if (haPrec && dt > 0) {
    var c = Math.min(1, Math.abs(qPrec.dot(P.sq)));
    P.w = P.w * 0.6 + (2 * Math.acos(c) * GRADI / dt) * 0.4;
  }
  qPrec.copy(P.sq); haPrec = true;

  VT.Pose.braccio(P, doc.player);
  riallineamento(nowMs);
  sc.posa(P, false);
  if (gioco) {
    /* pronto = dentro, countdown finito, spada viva e con l'avanti affidabile */
    var pronto = !st.contoFine && (st.modo !== 'ble' || (spada.viva() && !spada.daRiallineare));
    gioco.aggiorna(P, dt, nowMs, pronto);
  }
  render.adatta(nowMs);
  render.disegna();

  if (st.sessione) {
    var riga = '{"k":"f","d":[' + VT.Pose.codifica(P).join(',') + ']}';
    reg.scrivi(riga);
    if (tr && nowMs - tRete >= 1000 / HZ - 4) { tRete = nowMs; tr.pubblica('st', riga, true); }
    if (nowMs - tStat >= 1000) {
      tStat = nowMs;
      var s = tr ? tr.stato : null;
      emetti({ k: 's', t: Math.round(P.t), fps: +render.fps.toFixed(1), pr: render.pr,
               inv: s ? s.inviati : 0, scart: s ? s.scartati : 0, err: s ? s.errori : 0, rtt: s ? Math.round(s.rtt) : 0 }, true);
    }
    /* sul trasporto locale chi arriva dopo non ha un file da rileggere:
       il mondo viene ripetuto, solo in rete */
    if (tr && tr.tipo === 'locale' && nowMs - tMondo >= 2000) {
      tMondo = nowMs;
      tr.pubblica('st', JSON.stringify({ k: 'w', t: Math.round(P.t), w: doc, m: st.meta }), true);
    }
  }
  if (tr) tr.batti();

  if (nowMs - tHud >= 500) {
    tHud = nowMs;
    var vis = render.mono || doc.view.stereo !== 1;
    $('hud').style.display = vis ? '' : 'none';
    if (vis) $('hud').textContent = stanza + ' · ' + (tr ? tr.tipo : '-') + ' · ' + render.fps.toFixed(0) + ' fps · x' + render.pr.toFixed(2) +
      (st.sessione ? ' · REC ' + (P.t / 1000).toFixed(0) + 's' : '');
    if (st.modo === 'sim') $('simGesto').textContent = sim.attivo() ? '(' + sim.attivo() + ')' : '';
  }
}

function ciclo(nowMs) { requestAnimationFrame(ciclo); fotogramma(nowMs); }

/* ---------------------------------------------------------------- pulsanti */
$('inStanza').value = stanza;
$('inStanza').addEventListener('change', function () {
  var n = pulisciStanza(this.value);
  Q.set('stanza', n); location.search = Q.toString();
});
$('lnkStudio').href = 'studio.html?stanza=' + stanza + (chiave ? '&k=' + encodeURIComponent(chiave) : '');
$('bTelefono').addEventListener('click', function () { entra('telefono'); });
$('bSim').addEventListener('click', function () { entra('sim'); });
$('bMenu').addEventListener('click', function () {
  $('mInfo').textContent = 'stanza ' + stanza + ' · sessione ' + st.sid + ' · ' + render.fps.toFixed(0) + ' fps';
  $('menu').classList.add('on');
});
$('mChiudi').addEventListener('click', function () { $('menu').classList.remove('on'); });
$('mEsci').addEventListener('click', esci);
$('mRicentra').addEventListener('click', function () { $('menu').classList.remove('on'); if (st.modo === 'telefono') avviaConto(4); else ricentra('menu'); });
$('mStereo').addEventListener('click', function () { render.mono = !render.mono; render.vista(doc.view); $('menu').classList.remove('on'); });

sim.gesti.forEach(function (g) {
  var b = document.createElement('button');
  b.className = 'btn mini'; b.textContent = g;
  b.addEventListener('click', function () { sim.avvia(g); });
  $('simGesti').appendChild(b);
});
sim.comandi(glEl);
sim.onEvento = evento;
spada.onEvento = evento;
window.addEventListener('keydown', function (e) { if (e.code === 'KeyR' && st.inVR && st.modo === 'sim') ricentra('tasto'); });

if (Q.get('grezzi') === '1') {
  testa.onGrezzo = function (a, b, g, ass) {
    if (st.sessione) reg.scrivi('{"k":"e","t":' + tOra() + ',"e":"ori","a":' + a.toFixed(2) + ',"b":' + b.toFixed(2) + ',"g":' + g.toFixed(2) + ',"abs":' + (ass ? 1 : 0) + '}');
  };
}

function mostraUltima() {
  if (!st.ultimaSid) return;
  $('schedaUltima').style.display = '';
  $('ultimaInfo').textContent = st.ultimaSid;
  $('lnkRivedi').href = 'studio.html?stanza=' + stanza + '&apri=' + encodeURIComponent(st.ultimaSid) + (chiave ? '&k=' + encodeURIComponent(chiave) : '');
}
$('bScarica').addEventListener('click', function () {
  VT.Registro.testo(st.ultimaSid).then(function (t) {
    if (!t) { $('avviso').textContent = 'registrazione non trovata in questo browser'; return; }
    VT.Registro.scarica('vr3dtest_' + st.ultimaSid + '.jsonl', t);
  });
});
mostraUltima();

/* ------------------------------------------------------------- spada vera */
try {
  if (!navigator.bluetooth) throw new Error('questo browser non ha il Bluetooth web');
  spada.modo = 'fissa';
  var montata = false;
  var monta = function () {
    if (montata) return; montata = true;
    spada.montaBLE({
      host: $('sb-start-host'),
      entra: function () { return entra('ble'); },
      /* fine countdown: il giocatore guarda avanti -> e' l'avanti della stanza */
      testa: function (stanza) {
        if (stanza) testa.ricentra();
        testa.leggi(qTesta);
        if (stanza) P.ty = VT.Pose.imbardata(qTesta);
        return qTesta;
      },
      posa: function () { return P; },
      vista: function () { return doc.view; }
    });
    spada.modo = 'fissa';             /* diventa 'ble' solo entrando da li' */
    /* il gesto di ricentraggio e' quello di questa pagina (player.recenter,
       player.recenterSec, regolabili dal vivo): quello dei moduli resta fermo */
    SaberBLE.sospendiGestoRicentro(true);
    SaberBLE.addEventListener('state', function (e) {
      var s = e.detail.stato;
      if (s === 'rotate_phone' && !st.inVR) { spada.modo = 'ble'; mostraVR(); render.vista(doc.view); }
      else if (s === 'idle' && !st.inVR && !$('splash').classList.contains('on')) { $('vr').classList.remove('on'); $('splash').classList.add('on'); }
    });
  };
  monta();
} catch (e) {
  $('sb-start-host').innerHTML = '<span class="muto">Non disponibile qui: ' + ((e && e.message) || e) + '.</span>';
}

/* ------------------------------------------------------------------ pagina */
window.addEventListener('resize', ridimensiona);
window.addEventListener('orientationchange', function () { setTimeout(ridimensiona, 200); });
document.addEventListener('visibilitychange', function () {
  if (st.sessione) { evento('visibilita', { stato: document.visibilityState }); reg.salva(); }
  if (document.visibilityState === 'visible' && st.inVR && st.modo !== 'sim') tieniSveglio();
});
window.addEventListener('pagehide', function () { reg.salva(); if (tr) tr.chiudi(); });

ridimensiona();
render.vista(doc.view);
requestAnimationFrame(ciclo);

/* per le prove da console e per i test automatici */
window.VTPLAY = { st: st, P: P, sc: sc, render: render, testa: testa, spada: spada, sim: sim, reg: reg,
                  doc: function () { return doc; }, rete: function () { return tr; },
                  patch: patch, entra: entra, esci: esci, fotogramma: fotogramma, ricentra: ricentra, gioco: gioco };

if (Q.get('auto') === 'sim') entra('sim');
})();
