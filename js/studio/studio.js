/* ==========================================================================
   studio.js - la REGIA: diretta, editor dal vivo, replay con timeline.

   Tutto passa da una VT.Sessione: in diretta la riempie la rete, in replay
   un file. La testina (st.tPlay) dice quale istante mostrare; "agganciato"
   vuol dire che insegue la fine della diretta (120 ms indietro, per avere
   sempre due pose fra cui interpolare). Tornare indietro durante la diretta
   non la interrompe: continua ad accumularsi, e DIRETTA la riaggancia.

   Parametri: stanza=nome  net=auto|http|locale|off  k=chiave
              apri=<sid in questo browser>  rec=<nome sul server>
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
var chiave = Q.get('k') || '';
var GRADI = 180 / Math.PI;

var glEl = $('gl');
var sc = new VT.Scena({ avatar: true });
var render = new VT.Render(glEl, sc, { mono: true, antialias: true });
var diretta = new VT.Sessione(), aperta = null, nomeAperta = '';
function sess() { return aperta || diretta; }

var docV = VT.World.predefinito();
var P = VT.Pose.nuova();
var tr = null;
var st = { tPlay: 0, play: true, agganciato: true, vel: 1, vista: 'terza', riquadro: true, stereo: false,
           ultimoArrivo: -1e9, salto: true, poseSec: 0, contaPose: 0 };

function nota(t) { $('nota').textContent = t || ''; if (t) { clearTimeout(nota.t); nota.t = setTimeout(function () { $('nota').textContent = ''; }, 4000); } }
function vivo() { return performance.now() - st.ultimoArrivo < 2500; }

/* -------------------------------------------------------------------- mondo */
var nPatch = -1, mondoRif = null, sessRif = null;
var pendenti = {};                 /* modifiche mie non ancora tornate indietro dal giocatore */

function applicaMondo(sez) {
  sc.applica(docV, sez);
  if (!sez || sez.indexOf('view') >= 0) render.vista(docV.view);
  editor.aggiorna(); edOgg.aggiorna();
}

function sincronizzaMondo(nowMs) {
  var s = sess(), n = s.patchFino(st.tPlay);
  if (s === sessRif && s.mondo0 === mondoRif && n === nPatch) return;
  var sez = null, i, p;
  if (s === sessRif && s.mondo0 === mondoRif && nPatch >= 0 && n > nPatch) {
    var toccate = {};
    for (i = nPatch; i < n; i++) { VT.World.scrivi(docV, s.patch[i].p, s.patch[i].v); toccate[s.patch[i].p.split('.')[0]] = 1; }
    for (p in pendenti) toccate[p.split('.')[0]] = 1;
    sez = Object.keys(toccate);
  } else {
    docV = s.mondo(st.tPlay);
  }
  /* finche' l'eco non e' arrivata, la mia modifica resta sopra a tutto: senza,
     trascinando un cursore il valore tornerebbe indietro a scatti */
  for (p in pendenti) {
    if (nowMs < pendenti[p].fino && !aperta) VT.World.scrivi(docV, p, pendenti[p].v);
    else delete pendenti[p];
  }
  sessRif = s; mondoRif = s.mondo0; nPatch = n;
  applicaMondo(sez);
}

var daInviare = {};
setInterval(function () {
  if (!tr) return;
  for (var p in daInviare) { tr.pubblica('ct', JSON.stringify({ k: 'p', p: p, v: daInviare[p] })); delete daInviare[p]; }
  tr.batti();
}, 60);

function modifica(p, v) {
  var sez = VT.World.scrivi(docV, p, v);
  applicaMondo(sez);
  if (aperta) { nota('replay: modifica solo locale, non va al giocatore'); return; }
  pendenti[p] = { v: v, fino: performance.now() + 1500 };
  daInviare[p] = v;
}

function mondoIntero(d) {
  docV = VT.World.completa(d);
  applicaMondo(null);
  editor.aggiorna(true); edOgg.aggiorna(true);
  if (aperta) { nota('replay: ambiente solo locale'); return; }
  ['room', 'saber', 'player', 'view', 'debug', 'game', 'objs'].forEach(function (s) { pendenti[s] = { v: docV[s], fino: performance.now() + 1500 }; });
  if (tr) tr.pubblica('ct', JSON.stringify({ k: 'c', c: 'mondo', w: docV }));
}

function comando(c, extra) { if (tr) tr.pubblica('ct', JSON.stringify(Object.assign({ k: 'c', c: c }, extra || {}))); }

var editor = new VT.Editor($('editor'), { leggi: function (p) { return VT.World.leggi(docV, p); }, scrivi: modifica });
var edOgg = new VT.EditorOggetti($('pOggetti'), {
  lista: function () { return docV.objs || []; },
  scrivi: function (l) { modifica('objs', l); },
  davanti: function () {
    var y = VT.Pose.imbardata(P.hq);
    return { x: P.hp.x - Math.sin(y) * 2.5, z: P.hp.z - Math.cos(y) * 2.5, ry: y * GRADI };
  }
});

/* --------------------------------------------------------------------- rete */
var ping = {};
function arrivo(righe, reset) {
  if (reset) {
    if (diretta.pose.length > 60) {
      var sid = (diretta.meta && diretta.meta.sid) || ('regia_' + Date.now());
      VT.Registro.importa(sid, diretta.testo(), { fonte: 'diretta', stanza: stanza, sec: diretta.durata() / 1000 }).then(elencoLocale, function () {});
    }
    diretta.svuota();
    if (!aperta) { st.agganciato = true; st.salto = true; tl.segui = true; }
  }
  for (var i = 0; i < righe.length; i++) {
    var k = diretta.aggiungi(righe[i]);
    if (k === 'f') st.contaPose++;
    else if (k === 'e') {
      var ev = diretta.eventi[diretta.eventi.length - 1];
      if (ev.e === 'pong' && ping[ev.id]) { nota('andata e ritorno: ' + Math.round(performance.now() - ping[ev.id]) + ' ms'); delete ping[ev.id]; }
    }
  }
  if (righe.length) st.ultimoArrivo = performance.now();
}

VT.Rete.crea({ tipo: Q.get('net') || 'auto', stanza: stanza, chiave: chiave }).then(function (t) {
  tr = t;
  tr.ascolta('st', arrivo, true);
  elencoServer();
  if (Q.get('rec') && tr.registrazione) tr.registrazione(Q.get('rec')).then(function (txt) { apri(txt, Q.get('rec')); }).catch(function (e) { nota('registrazione non letta: ' + e.message); });
}).catch(function (e) { nota('rete non disponibile: ' + ((e && e.message) || e)); });

/* ------------------------------------------------------------ QR telefono
   Solo col server di sviluppo avviato con l'https (avvia.bat): dev/info dice
   l'indirizzo LAN del giocatore e dev/qr.svg ne e' il codice. Su un hosting
   vero queste due risorse non esistono e il riquadro non compare mai. */
var qr = { url: '', forzato: false };
fetch('dev/info?stanza=' + stanza, { cache: 'no-store' })
  .then(function (r) { if (!r.ok) throw 0; return r.json(); })
  .then(function (j) {
    if (!j || !j.url) return;
    qr.url = j.url;
    $('qrImg').src = 'dev/qr.svg?stanza=' + stanza;
    $('qrImg').onerror = function () { $('qrImg').style.display = 'none'; };
    $('qrUrl').textContent = j.url;
    $('bQr').hidden = false;
  }).catch(function () {});
$('bQr').addEventListener('click', function () { qr.forzato = !qr.forzato; $('bQr').classList.toggle('acceso', qr.forzato); });

/* ----------------------------------------------------------------- sessioni */
function apri(testo, nome) {
  var s = new VT.Sessione();
  if (!s.carica(testo)) { nota('nessuna posa in "' + nome + '"'); return; }
  aperta = s; nomeAperta = nome;
  st.tPlay = s.t0; st.play = false; st.agganciato = false; st.salto = true;
  tl.tutto();
}
function tornaDiretta() {
  aperta = null; st.agganciato = true; st.play = true; st.salto = true; tl.segui = true;
}

function riga(titolo, sotto, pulsanti) {
  var d = document.createElement('div'); d.className = 'sess';
  var b = document.createElement('b'); b.textContent = titolo; d.appendChild(b);
  var s = document.createElement('div'); s.className = 'muto'; s.textContent = sotto; d.appendChild(s);
  var r = document.createElement('div'); r.className = 'riga';
  pulsanti.forEach(function (p) {
    var x = document.createElement('button'); x.className = 'btn mini' + (p[2] ? ' rosso' : ''); x.textContent = p[0];
    x.addEventListener('click', p[1]); r.appendChild(x);
  });
  d.appendChild(r);
  return d;
}
function kb(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' kB'; }

function elencoLocale() {
  VT.Registro.elenco().then(function (l) {
    var h = $('elLocale'); h.innerHTML = '';
    if (!l.length) { h.textContent = 'Nessuna registrazione.'; return; }
    l.forEach(function (s) {
      h.appendChild(riga(s.sid, (s.fonte || '') + ' · ' + new Date(s.inizio).toLocaleString() + ' · ' + s.n + ' righe · ' + kb(s.byte), [
        ['apri', function () { VT.Registro.testo(s.sid).then(function (t) { apri(t, s.sid); }); }],
        ['scarica', function () { VT.Registro.testo(s.sid).then(function (t) { VT.Registro.scarica('vr3dtest_' + s.sid + '.jsonl', t); }); }],
        ['cancella', function () { VT.Registro.cancella(s.sid).then(elencoLocale); }, true]
      ]));
    });
  }).catch(function () { $('elLocale').textContent = 'Archivio del browser non disponibile.'; });
}

function elencoServer() {
  var h = $('elServer');
  if (!tr || !tr.elenco) { h.textContent = 'Nessun server (trasporto ' + (tr ? tr.tipo : '-') + ').'; return; }
  tr.elenco().then(function (l) {
    h.innerHTML = '';
    if (!l.length) { h.textContent = 'Nessuna registrazione. Il server archivia una sessione quando ne comincia un\'altra.'; return; }
    l.forEach(function (s) {
      h.appendChild(riga(s.n, new Date(s.t * 1000).toLocaleString() + ' · ' + kb(s.b), [
        ['apri', function () { tr.registrazione(s.n).then(function (t) { apri(t, s.n); }); }],
        ['scarica', function () { tr.registrazione(s.n).then(function (t) { VT.Registro.scarica(s.n, t); }); }]
      ]));
    });
  }).catch(function () { h.textContent = 'Elenco non disponibile.'; });
}

/* ------------------------------------------------------------------- camera */
var cam = new THREE.PerspectiveCamera(55, 1, 0.05, 500);
var orb = { az: 0.45, el: 0.38, dist: 4.6, bersaglio: new THREE.Vector3(0, 1.1, 0) };
var VISTE = { occhi: null, terza: [0.45, 0.38, 4.6], alto: [0, 1.562, 7], lato: [Math.PI / 2, 0.07, 5], fronte: [Math.PI, 0.14, 4.5] };
Object.keys(VISTE).forEach(function (n) {
  var b = document.createElement('button'); b.className = 'btn mini'; b.textContent = n; b.dataset.v = n;
  b.addEventListener('click', function () {
    st.vista = n;
    if (VISTE[n]) { orb.az = VISTE[n][0]; orb.el = VISTE[n][1]; orb.dist = VISTE[n][2]; }
    segnaViste();
  });
  $('viste').appendChild(b);
});
function segnaViste() {
  Array.prototype.forEach.call($('viste').children, function (b) { b.classList.toggle('acceso', b.dataset.v === st.vista); });
  $('bRiquadro').classList.toggle('acceso', st.riquadro);
  $('bStereo').classList.toggle('acceso', st.stereo);
}
(function () {
  var giu = false, px = 0, py = 0;
  glEl.addEventListener('pointerdown', function (e) { giu = true; px = e.clientX; py = e.clientY; try { glEl.setPointerCapture(e.pointerId); } catch (x) {} });
  glEl.addEventListener('pointermove', function (e) {
    if (!giu || st.vista === 'occhi') return;
    orb.az -= (e.clientX - px) * 0.008; orb.el = Math.max(-0.2, Math.min(1.562, orb.el + (e.clientY - py) * 0.006));
    px = e.clientX; py = e.clientY;
  });
  var su = function () { giu = false; };
  glEl.addEventListener('pointerup', su); glEl.addEventListener('pointercancel', su);
  glEl.addEventListener('wheel', function (e) { e.preventDefault(); orb.dist = Math.max(0.8, Math.min(40, orb.dist * (e.deltaY > 0 ? 1.12 : 0.89))); }, { passive: false });
})();

function ridimensiona() {
  var r = $('scena').getBoundingClientRect();
  render.ridimensiona(Math.round(r.width), Math.round(r.height));
  tl.misura();
}

/* ----------------------------------------------------------------- timeline */
var tl = new VT.Timeline($('tl'), {
  sessione: sess,
  lamaTot: function () { return docV.saber.hiltLen * 0.55 + docV.saber.len; },
  cerca: function (t) { cerca(t); }
});
function cerca(t) {
  var s = sess();
  st.tPlay = Math.max(s.t0, Math.min(s.t1, t));
  st.agganciato = false; st.play = false; st.salto = true;
}
function passo(n) {
  var s = sess(), i = s.indice(st.tPlay);
  if (i < 0) return;
  if (n > 0 && s.pose[i][0] < st.tPlay - 0.5) n -= 0;        /* gia' fra due pose: avanti va alla successiva */
  else if (n < 0 && s.pose[i][0] < st.tPlay - 0.5) n += 1;   /* indietro va all'inizio di questa */
  i = Math.max(0, Math.min(s.pose.length - 1, i + n));
  cerca(s.pose[i][0]);
}

/* -------------------------------------------------------------------- ciclo */
var tPrec = 0, tMis = 0, tSec = 0;
function fotogramma(nowMs) {
  var dt = tPrec ? Math.min(0.1, (nowMs - tPrec) / 1000) : 0;
  tPrec = nowMs;
  var s = sess(), ha = s.pose.length > 0;

  if (nowMs - tSec >= 1000) { st.poseSec = st.contaPose * 1000 / (nowMs - tSec); st.contaPose = 0; tSec = nowMs; }

  if (ha) {
    if (!aperta && st.agganciato) {
      var bersaglio = s.t1 - 120;
      st.tPlay += dt * 1000;
      var err = bersaglio - st.tPlay;
      if (Math.abs(err) > 1500) { st.tPlay = bersaglio; st.salto = true; } else st.tPlay += err * 0.08;
    } else if (st.play) {
      st.tPlay += dt * 1000 * st.vel;
      if (st.tPlay >= s.t1) {
        st.tPlay = s.t1;
        if (!aperta && vivo()) st.agganciato = true; else st.play = false;
      }
    }
    if (st.tPlay < s.t0) st.tPlay = s.t0;
    if (st.tPlay > s.t1) st.tPlay = s.t1;
  }
  sincronizzaMondo(nowMs);
  if (ha) { s.posa(st.tPlay, P); sc.posa(P, st.salto); st.salto = false; }

  if (st.vista === 'occhi') {
    sc.avatar.g.visible = false;
    render.disegna();
  } else {
    orb.bersaglio.x += (P.hp.x - orb.bersaglio.x) * 0.1; orb.bersaglio.z += (P.hp.z - orb.bersaglio.z) * 0.1;
    var ce = Math.cos(orb.el);
    cam.position.set(orb.bersaglio.x + Math.sin(orb.az) * ce * orb.dist, orb.bersaglio.y + Math.sin(orb.el) * orb.dist,
                     orb.bersaglio.z + Math.cos(orb.az) * ce * orb.dist);
    if (cam.position.y < 0.05) cam.position.y = 0.05;
    cam.lookAt(orb.bersaglio);
    cam.aspect = render.W / render.H; cam.updateProjectionMatrix();
    sc.avatar.g.visible = true;
    render.disegna(cam);
    if (st.riquadro && ha) {
      sc.avatar.g.visible = false;
      var rw = Math.round(render.W * 0.3), rh = Math.round(render.H * 0.3);
      render.riquadro(sc.camC, 8, 8, rw, rh);
    }
  }

  tl.disegna(st.tPlay, !aperta && st.agganciato);

  if (nowMs - tMis >= 200) { tMis = nowMs; aggiornaTesti(s, ha); }
}

function f1(x, n) { var t = x.toFixed(n === undefined ? 1 : n); return ('       ' + t).slice(-Math.max(7, t.length)); }
function aggiornaTesti(s, ha) {
  var stato = $('stato');
  stato.className = '';
  if (aperta) { stato.textContent = 'REPLAY ' + nomeAperta; stato.className = 'replay'; }
  else if (vivo()) { stato.textContent = st.agganciato ? 'DIRETTA' : 'DIRETTA (testina indietro)'; stato.className = 'live'; }
  else stato.textContent = ha ? 'giocatore fermo' : 'in attesa del giocatore';
  $('bPlay').innerHTML = (st.play || st.agganciato) && !(!aperta && !vivo() && st.agganciato) ? '&#10074;&#10074;' : '&#9654;';
  $('bLive').classList.toggle('acceso', !aperta && st.agganciato);
  $('vuoto').style.display = ha ? 'none' : 'flex';
  /* il codice resta in vista finche' non c'e' un giocatore collegato */
  $('qr').classList.toggle('on', !!qr.url && (qr.forzato || (!aperta && !vivo())));
  if (!ha) {
    /* un solo figlio: #vuoto e' un contenitore flex, e pezzi di testo sciolti
       diventerebbero colonne affiancate */
    var msg = '<div>Stanza <b>' + stanza + '</b>: nessun giocatore.<br><br>' +
      (qr.url ? 'Inquadra il <b>QR code</b> col telefono,<br>oppure apri' : 'Apri') + ' <b>play.html?stanza=' + stanza +
      '</b> in un\'altra scheda (simulazione),<br>oppure una registrazione da SESSIONI.</div>';
    if (msg !== aggiornaTesti.msg) { aggiornaTesti.msg = msg; $('vuoto').innerHTML = msg; }
    return;
  }
  $('tempo').textContent = tl.tempo(st.tPlay - s.t0) + ' / ' + tl.tempo(s.durata());

  if (!$('pMisure').classList.contains('on')) return;
  var i = s.indice(st.tPlay), d = s.pose[i], m = VT.Pose.misure(d, (docV.saber.hiltLen * 0.55 + docV.saber.len) * d[15]);
  var dtPosa = i > 0 ? d[0] - s.pose[i - 1][0] : 0;
  var dist = Math.hypot(d[12] - d[5], d[13] - d[6], d[14] - d[7]);
  var t = 'tempo   ' + tl.tempo(st.tPlay - s.t0) + '   posa ' + (i + 1) + '/' + s.pose.length + '  (+' + dtPosa.toFixed(0) + ' ms)\n\n' +
    'TESTA   imbardata' + f1(m.testaYaw) + '  beccheggio' + f1(m.testaPitch) + '\n' +
    '        rollio   ' + f1(m.testaRoll) + '  busto     ' + f1(m.busto) + '\n' +
    'OCCHI   x' + f1(d[5], 2) + ' y' + f1(d[6], 2) + ' z' + f1(d[7], 2) + '\n\n' +
    'LAMA    azimut   ' + f1(m.lamaAz) + '  elevazione' + f1(m.lamaEl) + '\n' +
    '        fuori    ' + f1(d[15] * 100, 0) + ' %\n' +
    'MANO    x' + f1(m.mano[0], 2) + ' y' + f1(m.mano[1], 2) + ' z' + f1(m.mano[2], 2) + '\n' +
    'PUNTA   x' + f1(m.punta[0], 2) + ' y' + f1(m.punta[1], 2) + ' z' + f1(m.punta[2], 2) + '\n' +
    '        mano-occhi' + f1(dist, 2) + ' m\n\n' +
    'VELOC.  punta    ' + f1(sc.vPunta) + ' m/s\n' +
    '        spada    ' + f1(m.w, 0) + ' gradi/s\n';
  var ult = null;
  for (var k = s.stat.length - 1; k >= 0; k--) if (s.stat[k].t <= st.tPlay + 1000) { ult = s.stat[k]; break; }
  if (ult) t += '\nGIOCATORE ' + ult.fps + ' fps  risoluzione x' + ult.pr + '\n' +
    '        rete: inviate ' + ult.inv + '  perse ' + ult.scart + '  errori ' + ult.err + '  ' + ult.rtt + ' ms\n';
  if (s.meta) t += '        ' + (s.meta.modo || '') + '  ' + s.meta.W + 'x' + s.meta.H + '  sessione ' + s.meta.sid + '\n';
  if (!aperta) {
    t += '\nREGIA   pose ricevute ' + st.poseSec.toFixed(0) + '/s  via ' + (tr ? tr.tipo : '-') + '\n';
    if (s.meta && vivo()) t += '        ritardo ~' + Math.round(Date.now() - (s.meta.ep + s.t1)) + ' ms\n        (vale se i due orologi sono in ora)\n';
  }
  $('misure').textContent = t;
}

function ciclo(nowMs) { requestAnimationFrame(ciclo); fotogramma(nowMs); }

/* ----------------------------------------------------------------- pulsanti */
$('inStanza').value = stanza;
$('inStanza').addEventListener('change', function () { Q.set('stanza', pulisciStanza(this.value)); location.search = Q.toString(); });
$('lnkPlay').href = 'play.html?stanza=' + stanza + (chiave ? '&k=' + encodeURIComponent(chiave) : '');
$('bRiquadro').addEventListener('click', function () { st.riquadro = !st.riquadro; segnaViste(); });
$('bStereo').addEventListener('click', function () { st.stereo = !st.stereo; render.mono = !st.stereo; render.vista(docV.view); segnaViste(); });

Array.prototype.forEach.call($('linguette').children, function (b) {
  b.addEventListener('click', function () {
    Array.prototype.forEach.call($('linguette').children, function (x) { x.classList.toggle('on', x === b); });
    Array.prototype.forEach.call(document.querySelectorAll('.pagina'), function (p) { p.classList.toggle('on', p.id === b.dataset.p); });
    if (b.dataset.p === 'pSessioni') { elencoLocale(); elencoServer(); }
  });
});

$('bPlay').addEventListener('click', alterna);
function alterna() {
  var s = sess();
  if (!aperta && st.agganciato) { st.agganciato = false; st.play = false; return; }
  if (!st.play && st.tPlay >= s.t1 - 1) { if (aperta) st.tPlay = s.t0; else { tornaDiretta(); return; } }
  st.play = !st.play; st.salto = true;
}
$('bInizio').addEventListener('click', function () { cerca(sess().t0); });
$('bIndietro').addEventListener('click', function () { passo(-1); });
$('bAvanti').addEventListener('click', function () { passo(1); });
$('bLive').addEventListener('click', tornaDiretta);
$('selVel').addEventListener('change', function () { st.vel = +this.value; });
$('bTutto').addEventListener('click', function () { tl.tutto(); });
var nSegni = 0;
function marca() {
  var txt = 'segno ' + (++nSegni);
  if (aperta) { var m = { k: 'e', t: Math.round(st.tPlay), e: 'marca', txt: txt }; aperta.eventi.push(m); aperta.righe.push(JSON.stringify(m)); }
  else comando('marca', { txt: txt });
  nota(txt);
}
$('bMarca').addEventListener('click', marca);
$('bRicentra').addEventListener('click', function () { comando('ricentra'); nota('ricentra inviato'); });
$('bPing').addEventListener('click', function () { var id = Date.now().toString(36); ping[id] = performance.now(); comando('ping', { id: id }); });
['giro360', 'sguardo', 'fendente', 'traverso', 'otto', 'guardie', 'demo'].forEach(function (g) {
  var b = document.createElement('button'); b.className = 'btn mini'; b.textContent = g;
  b.addEventListener('click', function () { comando('sim', { g: g }); });
  $('gesti').appendChild(b);
});

$('bSalvaAmb').addEventListener('click', function () {
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(docV, null, 1)], { type: 'application/json' }));
  a.download = 'ambiente_' + (docV.room.preset || 'vr3dtest') + '.json'; a.click();
});
$('bCaricaAmb').addEventListener('click', function () { $('fAmb').click(); });
$('fAmb').addEventListener('change', function () {
  var f = this.files[0]; if (!f) return;
  f.text().then(function (t) { mondoIntero(JSON.parse(t)); nota('ambiente caricato'); }).catch(function () { nota('file non valido'); });
  this.value = '';
});
$('bDefault').addEventListener('click', function () { mondoIntero(VT.World.predefinito()); });

$('bSalvaSess').addEventListener('click', function () {
  var s = sess();
  if (!s.pose.length) { nota('niente da salvare'); return; }
  var sid = (s.meta && s.meta.sid) || ('regia_' + Date.now());
  VT.Registro.importa(sid, s.testo(), { fonte: aperta ? 'importata' : 'diretta', stanza: stanza, sec: s.durata() / 1000 })
    .then(function () { nota('salvata: ' + sid); elencoLocale(); }, function () { nota('salvataggio fallito'); });
});
$('bScaricaSess').addEventListener('click', function () {
  var s = sess();
  if (!s.pose.length) { nota('niente da scaricare'); return; }
  VT.Registro.scarica('vr3dtest_' + ((s.meta && s.meta.sid) || 'sessione') + '.jsonl', s.testo());
});
$('bApriFile').addEventListener('click', function () { $('fSess').click(); });
$('fSess').addEventListener('change', function () {
  var f = this.files[0]; if (!f) return;
  f.text().then(function (t) { apri(t, f.name); });
  this.value = '';
});

window.addEventListener('keydown', function (e) {
  if (e.target.closest && e.target.closest('input,select,textarea')) return;
  if (e.code === 'Space') { e.preventDefault(); alterna(); }
  else if (e.code === 'ArrowLeft') passo(e.shiftKey ? -10 : -1);
  else if (e.code === 'ArrowRight') passo(e.shiftKey ? 10 : 1);
  else if (e.code === 'Home') cerca(sess().t0);
  else if (e.code === 'End') cerca(sess().t1);
  else if (e.code === 'KeyL') tornaDiretta();
  else if (e.code === 'KeyM') marca();
});

window.addEventListener('resize', ridimensiona);
window.addEventListener('pagehide', function () { if (tr) tr.chiudi(); });

applicaMondo(null);
editor.aggiorna(true);
segnaViste();
ridimensiona();
if (Q.get('apri')) VT.Registro.testo(Q.get('apri')).then(function (t) { if (t) apri(t, Q.get('apri')); else nota('registrazione non trovata in questo browser'); });
requestAnimationFrame(ciclo);

window.VTSTUDIO = { st: st, sc: sc, render: render, tl: tl, P: P, sess: sess, diretta: diretta, doc: function () { return docV; },
                    modifica: modifica, fotogramma: fotogramma, apri: apri, cerca: cerca, rete: function () { return tr; } };
})();
