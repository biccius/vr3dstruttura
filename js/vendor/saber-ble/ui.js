/* ==========================================================================
   ui.js - popup, pallini, barre, countdown. Tutto con id e classi `sb-`.

   Nessun alert(): un alert dentro il visore e' illeggibile e blocca il loop
   di render. Tutto quello che questa app ha da dire lo dice in un popup suo,
   con la tipografia del Trainer (grande, ad alto contrasto, leggibile al
   buio).

   Le scritte che devono essere leggibili CON IL TELEFONO GIA' NEL VISORE
   (countdown, avvisi, anello di re-centering) vengono duplicate nelle due
   meta' schermo quando stereo_mode=1, e spostate di stereo_shift_px/2 come fa
   la griglia oraria del Trainer: se restassero al centro dello schermo, nel
   cardboard si vedrebbero doppie e disallineate.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};
var C = NS._config;

function el(tag, cls, html) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

function P(k, def) { var c = C.cfg(); return (c && c[k] !== undefined) ? c[k] : def; }

/* ==========================================================================
   CONTENITORE DEI POPUP
   Uno solo, riusato: due popup a schermo intero contemporaneamente sono
   sempre un errore, e con un contenitore unico non possono esistere.
   ========================================================================== */
var root = null;

function radice() {
  if (!root) {
    root = document.getElementById('sb-modal');
    if (!root) {
      root = el('div', 'sb-modal');
      root.id = 'sb-modal';
      document.body.appendChild(root);
    }
  }
  return root;
}

function mostra(nodo) {
  var r = radice();
  r.innerHTML = '';
  r.appendChild(nodo);
  r.classList.add('sb-on');
  return nodo;
}

function nascondi() {
  var r = radice();
  r.classList.remove('sb-on');
  r.innerHTML = '';
}

function visibile() { return radice().classList.contains('sb-on'); }

/* ==========================================================================
   FASE 1 - SCHERMATA INIZIALE, MONTABILE OVUNQUE
   Scritta come componente e non come schermata a se' perche' nella fusione
   deve comparire dentro lo splash del Trainer, accanto a INIZIA.
   ========================================================================== */
function mountStart(contenitore, azioni) {
  var box = el('div', 'sb-start');

  var B = NS._ble;
  if (!B.supportato() || !B.contestoSicuro()) {
    box.appendChild(el('div', 'sb-avviso', B.motivoNonSupportato()));
    contenitore.appendChild(box);
    return box;
  }

  var noti = el('div', 'sb-noti');
  box.appendChild(noti);

  /* Si chiama INIZIA: e' l'unico ingresso (chiesto dall'utente 2026-09-26),
     e iniziare vuol dire collegarsi alla spada. */
  var btn = el('button', 'sb-btn sb-btn-grande', 'INIZIA');
  btn.id = 'sb-connetti';
  btn.addEventListener('click', function () { azioni.scegli(); });
  box.appendChild(btn);

  var nota = el('div', 'sb-nota', '');
  nota.id = 'sb-nota';
  box.appendChild(nota);

  /* Device gia' autorizzati: un tap e si riconnette, senza scansione e senza
     selettore. Se il browser non ha getDevices() la sezione non compare, e
     non e' un errore da mostrare. */
  B.devicesNoti().then(function (lista) {
    if (!lista || !lista.length) return;
    noti.appendChild(el('div', 'sb-noti-tit', 'gia\' autorizzate'));
    lista.forEach(function (d) {
      var b = el('button', 'sb-btn sb-btn-piccolo', d.name || '(senza nome)');
      b.addEventListener('click', function () { azioni.riusa(d); });
      noti.appendChild(b);
    });
  });

  contenitore.appendChild(box);
  return box;
}

function notaStart(html) {
  var n = document.getElementById('sb-nota');
  if (n) n.innerHTML = html;
}

/* ==========================================================================
   FASE 2 - POPUP DI CONNESSIONE CON PALLINI
   ========================================================================== */
var ETICHETTE = {
  gatt:    'Connessione al GATT server',
  service: 'Servizio trovato',
  chars:   'Caratteristiche trovate',
  notify:  'Iscrizione alle notifiche',
  data:    'Primo pacchetto dati valido'
};

function showConnect(nomeDevice, onRiprova) {
  var box = el('div', 'sb-popup');
  box.appendChild(el('h2', 'sb-tit', 'CONNESSIONE'));
  box.appendChild(el('div', 'sb-sub', nomeDevice || ''));

  var lista = el('ul', 'sb-check');
  var righe = {};
  NS._ble.PASSI.forEach(function (id) {
    var li = el('li', 'sb-check-riga');
    var pallino = el('span', 'sb-pallino');
    var testo = el('span', 'sb-check-testo', ETICHETTE[id]);
    var extra = el('span', 'sb-check-extra', '');
    li.appendChild(pallino); li.appendChild(testo); li.appendChild(extra);
    lista.appendChild(li);
    righe[id] = { li: li, pallino: pallino, extra: extra };
  });
  box.appendChild(lista);

  var errore = el('div', 'sb-errore', '');
  errore.style.display = 'none';
  box.appendChild(errore);

  var btn = el('button', 'sb-btn', 'RIPROVA');
  btn.style.display = 'none';
  btn.addEventListener('click', function () {
    btn.style.display = 'none';
    errore.style.display = 'none';
    NS._ble.PASSI.forEach(function (id) {
      righe[id].li.className = 'sb-check-riga';
      righe[id].extra.textContent = '';
    });
    onRiprova();
  });
  box.appendChild(btn);

  mostra(box);

  return {
    passo: function (id, stato, extra) {
      var r = righe[id];
      if (!r) return;
      r.li.className = 'sb-check-riga sb-' + stato;
      if (extra !== undefined) r.extra.textContent = extra;
    },
    fallito: function (id, msg) {
      if (righe[id]) righe[id].li.className = 'sb-check-riga sb-ko';
      errore.innerHTML = msg;
      errore.style.display = 'block';
      btn.style.display = 'inline-block';
    }
  };
}

/* ==========================================================================
   FASE 2b - CALIBRAZIONE SALVATA O NUOVA
   Il popup compare SOLO se una calibrazione salvata c'e'. Senza, la
   calibrazione e' obbligatoria e una schermata con un solo pulsante sarebbe
   un clic in piu' che non decide niente.
   ========================================================================== */
function showCalibChoice(cal, onAvanti, onRicalibra) {
  var box = el('div', 'sb-popup');
  box.appendChild(el('h2', 'sb-tit', 'CALIBRAZIONE'));

  var d = new Date(cal.data);
  var quando = isNaN(d.getTime()) ? cal.data : d.toLocaleString();
  box.appendChild(el('div', 'sb-sub', 'ultima calibrazione<br>' + quando));

  if (cal.disallineamentoDeg !== undefined) {
    box.appendChild(el('div', 'sb-nota',
      'disallineamento del sensore: ' + cal.disallineamentoDeg.toFixed(1) + ' gradi'));
  }

  var riga = el('div', 'sb-riga');
  var a = el('button', 'sb-btn sb-btn-grande', 'AVANTI');
  a.addEventListener('click', onAvanti);
  var r = el('button', 'sb-btn sb-btn-grande sb-btn-alt', 'RICALIBRA');
  r.addEventListener('click', onRicalibra);
  riga.appendChild(a); riga.appendChild(r);
  box.appendChild(riga);

  box.appendChild(el('div', 'sb-nota',
    'Con RICALIBRA i valori salvati restano validi finche\' la nuova ' +
    'calibrazione non e\' completata.'));

  mostra(box);
}

/* ==========================================================================
   FASE 3 - STEP DI CALIBRAZIONE
   ========================================================================== */

/* Illustrazioni: hilt + lama, viste dall'utente. Usano lightsaber_color e
   lightsaber_hilt_color come il Trainer, cosi' il disegno somiglia alla
   spada che si ha in mano. La lama ha un id, perche' durante l'acquisizione
   il colore e l'intensita' li cambia il codice (lampeggio e poi spegnimento
   progressivo). */
function svgPosa(posa) {
  var lama = P('lightsaber_color', '#5be9ff');
  var elsa = P('lightsaber_hilt_color', '#2c3036');
  var W = 300, H = 200;

  function spada(cx, cy, ang, lunghezza) {
    /* La spada si disegna sempre orizzontale verso destra e poi si ruota:
       una sola geometria per quattro pose. */
    var g = '<g transform="translate(' + cx + ',' + cy + ') rotate(' + ang + ')">';
    /* elsa: dal pomo (-46) all'emettitore (0) */
    g += '<rect x="-46" y="-7" width="46" height="14" rx="3" fill="' + elsa + '" stroke="#8b8f96" stroke-width="1.5"/>';
    g += '<rect x="-52" y="-8" width="8" height="16" rx="2" fill="#8b8f96"/>';
    g += '<rect x="-4" y="-9" width="8" height="18" rx="2" fill="#8b8f96"/>';
    /* lama: tre strati come il modello 3D (nucleo chiaro + due aloni) */
    g += '<g id="sb-svg-lama" opacity="1">';
    g += '<rect class="sb-svg-alone" x="4" y="-11" width="' + lunghezza + '" height="22" rx="11" fill="' + lama + '" opacity="0.22"/>';
    g += '<rect class="sb-svg-alone" x="4" y="-7" width="' + lunghezza + '" height="14" rx="7" fill="' + lama + '" opacity="0.55"/>';
    g += '<rect class="sb-svg-nucleo" x="4" y="-3" width="' + lunghezza + '" height="6" rx="3" fill="#ffffff" opacity="0.95"/>';
    g += '</g></g>';
    return g;
  }

  var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="sb-svg" xmlns="http://www.w3.org/2000/svg">';

  if (posa === 'ground') {
    /* terreno + spada appoggiata, lama verso destra */
    s += '<line x1="20" y1="150" x2="280" y2="150" stroke="#3a5c70" stroke-width="3"/>';
    s += '<text x="150" y="176" class="sb-svg-txt" text-anchor="middle">terra</text>';
    s += spada(70, 138, 0, 150);
  } else if (posa === 'front') {
    /* lama puntata in avanti: in una vista dall'utente e' fortemente
       scorciata, quindi la si disegna come un cerchio luminoso con una
       freccia che dice "verso lo sfondo" - altrimenti sarebbe identica alla
       posa a ore 3 e l'illustrazione non aiuterebbe. */
    s += '<ellipse cx="150" cy="95" rx="86" ry="52" fill="none" stroke="#2a4a5e" stroke-width="2" stroke-dasharray="5 5"/>';
    s += '<g id="sb-svg-lama" opacity="1">';
    s += '<circle cx="150" cy="95" r="26" fill="' + lama + '" opacity="0.22"/>';
    s += '<circle cx="150" cy="95" r="16" fill="' + lama + '" opacity="0.55"/>';
    s += '<circle cx="150" cy="95" r="7" fill="#ffffff" opacity="0.95"/>';
    s += '</g>';
    s += '<rect x="136" y="112" width="28" height="42" rx="5" fill="' + elsa + '" stroke="#8b8f96" stroke-width="1.5"/>';
    s += '<text x="150" y="182" class="sb-svg-txt" text-anchor="middle">lama verso lo sfondo</text>';
  } else if (posa === 'right') {
    s += quadranteSvg(150, 100, 70);
    s += spada(150, 100, 0, 78);
  } else if (posa === 'up') {
    s += quadranteSvg(150, 100, 70);
    s += spada(150, 100, -90, 78);
  }

  s += '</svg>';
  return s;
}

/* Piccolo quadrante orario, lo stesso riferimento della griglia del Trainer:
   dire "a ore 3" e mostrare il 3 nello stesso posto evita di doverlo
   spiegare a parole. */
function quadranteSvg(cx, cy, R) {
  var s = '<circle cx="' + cx + '" cy="' + cy + '" r="' + R + '" fill="none" stroke="rgba(120,230,255,.25)" stroke-width="1.2"/>';
  [['12', -90], ['3', 0], ['6', 90], ['9', 180]].forEach(function (e) {
    var a = e[1] * Math.PI / 180;
    var x = cx + Math.cos(a) * (R + 14), y = cy + Math.sin(a) * (R + 14);
    s += '<text x="' + x + '" y="' + (y + 4) + '" class="sb-svg-ore" text-anchor="middle">' + e[0] + '</text>';
  });
  return s;
}

var calibUI = null;

function showCalibStep(def, indice, totale) {
  var box = el('div', 'sb-popup sb-popup-calib');
  box.appendChild(el('div', 'sb-passo', 'passo ' + (indice + 1) + ' di ' + totale));
  box.appendChild(el('h2', 'sb-tit', def.titolo));

  var ill = el('div', 'sb-ill', svgPosa(def.posa));
  box.appendChild(ill);

  box.appendChild(el('div', 'sb-istr', def.istruzione));

  /* Anello di stabilita': si riempie mentre la spada resta ferma e si svuota
     appena si muove. E' l'unico riscontro che l'utente ha del fatto che il
     sistema lo sta "vedendo" fermo, visto che non c'e' nessun pulsante. */
  var anello = el('div', 'sb-anello',
    '<svg viewBox="0 0 120 120"><circle class="sb-anello-bg" cx="60" cy="60" r="52"/>' +
    '<circle class="sb-anello-fg" cx="60" cy="60" r="52"/></svg>' +
    '<div class="sb-anello-num"></div>');
  box.appendChild(anello);

  var stato = el('div', 'sb-stato', 'Porta la spada in posizione');
  box.appendChild(stato);

  var barra = el('div', 'sb-barra', '<div class="sb-barra-fg"></div><div class="sb-barra-tit"></div>');
  barra.style.display = 'none';
  box.appendChild(barra);

  var hint = el('div', 'sb-hint', '');
  box.appendChild(hint);

  var dett = el('div', 'sb-dett', '');
  box.appendChild(dett);

  mostra(box);

  var fg = anello.querySelector('.sb-anello-fg');
  var circonferenza = 2 * Math.PI * 52;
  fg.style.strokeDasharray = circonferenza;

  calibUI = {
    box: box,
    lama: box.querySelector('#sb-svg-lama'),
    anelloFg: fg,
    anelloNum: anello.querySelector('.sb-anello-num'),
    circonferenza: circonferenza,
    stato: stato,
    barra: barra,
    barraFg: barra.querySelector('.sb-barra-fg'),
    barraTit: barra.querySelector('.sb-barra-tit'),
    hint: hint,
    dett: dett,
    S: null
  };

  /* Il lampeggio non puo' dipendere dai pacchetti: a step convalidato la
     calibrazione smette di aggiornare la schermata, e i due lampi di conferma
     non si vedrebbero. Si ridisegna la lama a ogni fotogramma finche' questa
     schermata e' quella mostrata. */
  var mio = calibUI;
  (function anima() {
    if (calibUI !== mio || !box.isConnected) return;
    if (mio.S) aggiornaLama(mio.S);
    requestAnimationFrame(anima);
  })();
  return calibUI;
}

function updateCalibStep(S) {
  var u = calibUI;
  if (!u) return;
  u.S = S;

  u.anelloFg.style.strokeDashoffset = u.circonferenza * (1 - S.quiete);
  u.anelloNum.textContent = S.fase === 'ok' ? 'OK'
    : (S.fase === 'prep' ? S.prepRimasti + ' s' : Math.round(S.quiete * 100) + '%');
  u.box.classList.toggle('sb-posa-ok', !!S.posaOk);
  u.box.classList.toggle('sb-fatto', S.fase === 'ok');

  u.stato.textContent = S.msg;
  u.hint.textContent = S.hint || '';

  /* La riga dei numeri e' l'unica diagnosi disponibile mentre si e' in piedi
     con la spada in mano: posa, quiete misurata, soglia. Le due misure si
     colorano da sole quando passano, cosi' si vede a colpo d'occhio quale
     delle due sta bloccando lo step. */
  u.dett.innerHTML = rigaMisure(S);

  if (S.fase === 'acq' || S.fase === 'fade') {
    u.barra.style.display = 'block';
    var p = S.fase === 'acq' ? S.acqProg : S.fadeProg;
    u.barraFg.style.width = (p * 100).toFixed(1) + '%';
    u.barraTit.textContent = S.fase === 'acq' ? 'acquisizione' : 'assestamento';
    u.barra.classList.toggle('sb-barra-fade', S.fase === 'fade');
  } else {
    u.barra.style.display = 'none';
  }

  aggiornaLama(S);
}

function rigaMisure(S) {
  var p = [];
  if (S.dettaglio) p.push(escapeHtml(S.dettaglio));

  var m = S.misura;
  if (m) {
    p.push(span(m.gyroStd < m.sogliaG,
                'gyro &sigma; ' + m.gyroStd.toFixed(2) + ' / ' + m.sogliaG + ' dps'));
    p.push(span(m.accStd < m.sogliaA,
                'acc &sigma; ' + m.accStd.toFixed(4) + ' / ' + m.sogliaA + ' g'));
    p.push(escapeHtml(m.campioni + ' campioni'));
  } else {
    p.push('in attesa di campioni');
  }
  return p.join(' &middot; ');
}

function span(ok, testo) {
  return '<span class="' + (ok ? 'sb-mis-ok' : 'sb-mis-ko') + '">' + testo + '</span>';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, function (c) {
    return c === '&' ? '&amp;' : (c === '<' ? '&lt;' : '&gt;');
  });
}

/* Luce della lama DISEGNATA, la stessa della lama vera (calibration.js decide
   il modo, api.js lo manda alla spada con 'battle led'). La fase del
   lampeggio parte da acceso nell'istante in cui il comando e' stato scritto
   (NS._luceReale.t0), cosi' pagina e spada lampeggiano insieme; se la spada
   non e' in battaglia si usa l'istante del cambio di stato. */
function aggiornaLama(S) {
  var u = calibUI;
  if (!u || !u.lama || !S.luce) return;
  var L = S.luce;
  var col = S.def.id === 'ground' ? P('lightsaber_calib_color', S.def.colore.css) : S.def.colore.css;
  coloraLama(u.lama, col);

  var reale = NS._luceReale;
  var t0 = (reale && reale.modo === L.modo && reale.hex === S.def.colore.hex) ? reale.t0 : L.t0;
  var el = performance.now() - t0;
  var acceso;
  if (L.modo === 'blink' || L.modo === 'flash') {
    var per = L.modo === 'flash' ? 240 : 2 * P('lightsaber_calib_blink_ms', 500);
    acceso = Math.floor(el / (per / 2)) % 2 === 0;
    /* i lampi di conferma sono due, poi la lama resta spenta */
    if (L.modo === 'flash' && el >= 2 * per) acceso = false;
  } else {
    acceso = (L.modo === 'solid');
  }
  u.lama.setAttribute('opacity', acceso ? '1' : '0.12');
}

function coloraLama(g, col) {
  var parti = g.querySelectorAll('.sb-svg-alone, circle');
  for (var i = 0; i < parti.length; i++) {
    /* Il nucleo resta bianco: e' quello che da' l'aria di "acceso". */
    if (parti[i].classList.contains('sb-svg-nucleo')) continue;
    if (parti[i].getAttribute('fill') === '#ffffff') continue;
    parti[i].setAttribute('fill', col);
  }
}

/* ==========================================================================
   FASE 3s - TEST SCALA GIROSCOPIO (facoltativo, prima della prova termica)
   ========================================================================== */
var scalaUI = null;

function showScala(giri, onTermina) {
  var box = el('div', 'sb-popup sb-popup-calib');
  box.appendChild(el('div', 'sb-passo', 'test scala giroscopio'));
  box.appendChild(el('h2', 'sb-tit', 'Giri sul piano'));
  box.appendChild(el('div', 'sb-istr',
    '1. Appoggia la spada <b>piatta</b> su un tavolo o sul pavimento e prendi un ' +
    '<b>riferimento</b>: per esempio allinea la lama al bordo del tavolo o a una fuga ' +
    'delle piastrelle.<br>' +
    '2. Lasciala <b>ferma</b>: per 5 secondi misuro la deriva da ferma.<br>' +
    '3. Quando te lo dico, falla girare sul piano in senso <b>ORARIO</b> (visto ' +
    'dall\'alto) per <b>' + giri + ' giri completi</b> e fermala esattamente sul riferimento.<br>' +
    '4. Poi ' + giri + ' giri in senso <b>ANTIORARIO</b>, e di nuovo fermala sul riferimento.<br>' +
    'Gira a velocita\' normale, senza sollevarla dal piano. I giri li conto io, qui sotto.'));
  var verso = el('div', 'sb-anello-num', '');
  verso.style.position = 'static';
  verso.style.fontSize = 'clamp(16px,4.5vw,26px)';
  box.appendChild(verso);
  var conta = el('div', 'sb-anello-num', '');
  conta.style.position = 'static';
  conta.style.fontSize = 'clamp(30px,9vw,54px)';
  box.appendChild(conta);
  var stato = el('div', 'sb-stato', '');
  box.appendChild(stato);
  var barra = el('div', 'sb-barra', '<div class="sb-barra-fg"></div><div class="sb-barra-tit">giri</div>');
  box.appendChild(barra);
  var dett = el('div', 'sb-dett', '');
  box.appendChild(dett);
  var stop = el('button', 'sb-btn sb-btn-piccolo sb-btn-alt', 'SALTA IL TEST');
  stop.addEventListener('click', function () { if (onTermina) onTermina(); });
  box.appendChild(stop);
  mostra(box);
  scalaUI = { verso: verso, conta: conta, stato: stato, barraFg: barra.querySelector('.sb-barra-fg'), dett: dett };
}

function updateScala(S) {
  var u = scalaUI;
  if (!u || !S) return;
  var titoli = { prep: 'APPOGGIALA', fermo: 'FERMA', orario: '↻ ORARIO', antiorario: '↺ ANTIORARIO', fine: 'FATTO' };
  u.verso.textContent = titoli[S.fase] || '';
  if (S.fase === 'orario' || S.fase === 'antiorario') {
    u.conta.textContent = 'giro ' + Math.min(S.giri, S.giriFatti).toFixed(1) + ' / ' + S.giri;
    u.barraFg.style.width = (Math.min(1, S.giriFatti / S.giri) * 100).toFixed(1) + '%';
  } else if (S.fase === 'prep') {
    u.conta.textContent = Math.max(0, Math.ceil((S.prepFine - performance.now()) / 1000)) + ' s';
    u.barraFg.style.width = '0%';
  } else {
    u.conta.textContent = '';
    u.barraFg.style.width = '0%';
  }
  u.stato.textContent = S.msg || '';
  u.stato.style.color = S.sbagliato || !S.piatta ? '#ff8b6b' : '';
  var r = S.risultati;
  u.dett.innerHTML = escapeHtml('deriva da ferma ' + S.r0.toFixed(2) + ' gradi/s' +
    (r.orario ? ' · orario ' + (r.orario.errore_pct >= 0 ? '+' : '') + r.orario.errore_pct + '%' : ''));
}

function showScalaFine(ris, onContinua, secondi) {
  var box = el('div', 'sb-popup sb-popup-calib');
  box.appendChild(el('div', 'sb-passo', 'test scala giroscopio'));
  box.appendChild(el('h2', 'sb-tit', ris.motivo === 'completo' ? 'Misura completata' : 'Test saltato'));
  var righe = [];
  ['orario', 'antiorario'].forEach(function (v) {
    var x = ris[v];
    if (!x) { righe.push(v + ': non misurato'); return; }
    righe.push(v + ': ' + x.misurata + ' gradi su ' + x.vera + '  →  errore ' +
               (x.errore_pct >= 0 ? '+' : '') + x.errore_pct + '%' +
               (x.valido ? '' : '  (scartato: giri contati male o fermata lontana dal riferimento)'));
  });
  righe.push('deriva da ferma tolta: ' + ris.deriva_da_ferma_dps + ' gradi/s');
  box.appendChild(el('div', 'sb-istr', righe.map(escapeHtml).join('<br>')));
  var co = el('button', 'sb-btn sb-btn-piccolo', 'CONTINUA');
  co.addEventListener('click', onContinua);
  box.appendChild(co);
  box.appendChild(el('div', 'sb-nota', 'Si prosegue da soli fra ' + secondi + ' s.'));
  mostra(box);
  scalaUI = null;
}

/* ==========================================================================
   FASE 3a - PROVA TERMICA (facoltativa, prima della calibrazione)
   ========================================================================== */
var termUI = null;

function mmss(ms) {
  var s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
}

function showTermica(minuti, onTermina) {
  var box = el('div', 'sb-popup sb-popup-calib');
  box.appendChild(el('div', 'sb-passo', 'prova termica'));
  box.appendChild(el('h2', 'sb-tit', 'Spada a terra, ferma'));
  box.appendChild(el('div', 'sb-ill', svgPosa('ground')));
  box.appendChild(el('div', 'sb-istr',
    'Appoggia la spada a terra e non toccarla per circa ' + minuti + ' minuti. ' +
    'Ogni 5 secondi si misura il bias del giroscopio insieme alla temperatura ' +
    'del chip. Poi si passa alla calibrazione.'));
  var tempo = el('div', 'sb-anello-num', '');
  tempo.style.position = 'static';
  tempo.style.fontSize = 'clamp(30px,9vw,54px)';
  box.appendChild(tempo);
  var stato = el('div', 'sb-stato', '');
  box.appendChild(stato);
  var barra = el('div', 'sb-barra', '<div class="sb-barra-fg"></div><div class="sb-barra-tit">prova termica</div>');
  box.appendChild(barra);
  var dett = el('div', 'sb-dett', '');
  box.appendChild(dett);
  var stop = el('button', 'sb-btn sb-btn-piccolo sb-btn-alt', 'TERMINA ORA');
  stop.addEventListener('click', function () { if (onTermina) onTermina(); });
  box.appendChild(stop);
  mostra(box);
  termUI = { box: box, tempo: tempo, stato: stato, barraFg: barra.querySelector('.sb-barra-fg'), dett: dett };
  return termUI;
}

function updateTermica(S) {
  var u = termUI;
  if (!u || !S) return;
  var ora = performance.now();
  var T = S.temperatura === null ? 'n/d' : S.temperatura.toFixed(1) + ' C';
  if (S.fase === 'prep') {
    u.tempo.textContent = mmss(S.prepFine - ora);
    u.stato.textContent = 'Appoggia la spada: la misura parte fra poco';
    u.barraFg.style.width = '0%';
  } else {
    u.tempo.textContent = mmss(S.fine - ora);
    var p = Math.min(1, (ora - S.prepFine) / S.durataMs);
    u.barraFg.style.width = (p * 100).toFixed(1) + '%';
    var e = S.ultima;
    u.stato.textContent = (e && !e.ferma) ? 'Campione scartato: ' + e.motivo : 'Misura in corso, non toccarla';
  }
  var ultimo = S.campioni.length ? S.campioni[S.campioni.length - 1] : null;
  u.dett.innerHTML = escapeHtml('temperatura ' + T + ' · campioni ' + S.campioni.length +
    ' (scartati ' + S.scartati + ')' +
    (ultimo ? ' · bias ' + ultimo.gx.toFixed(2) + ' ' + ultimo.gy.toFixed(2) + ' ' +
              ultimo.gz.toFixed(2) + ' dps' : ''));
}

/* Riepilogo: escursione di temperatura e, per asse, quanto cambia il bias
   per grado. Se la temperatura e' cambiata troppo poco si dice, invece di
   mostrare una pendenza che sarebbe rumore. */
function showTermicaFine(ris, onScarica, onContinua, secondi) {
  var a = ris.analisi;
  var box = el('div', 'sb-popup sb-popup-calib');
  box.appendChild(el('div', 'sb-passo', 'prova termica'));
  box.appendChild(el('h2', 'sb-tit', 'Misura completata'));
  var righe = [];
  righe.push(ris.campioni.length + ' campioni validi, ' + ris.scartati + ' scartati, ' +
             Math.round(ris.durata_s / 60) + ' minuti');
  if (a.n) {
    righe.push('temperatura da ' + a.Tmin.toFixed(1) + ' a ' + a.Tmax.toFixed(1) + ' C');
    ['gx', 'gy', 'gz'].forEach(function (k) {
      var x = a.assi[k];
      righe.push(k + ': bias ' + x.primo.toFixed(2) + ' → ' + x.ultimo.toFixed(2) + ' dps' +
        (x.k !== null ? '   ' + (x.k >= 0 ? '+' : '') + x.k.toFixed(3) + ' dps/C  (R² ' + x.r2.toFixed(2) + ')' : ''));
    });
    if (a.escursioneTroppoPiccola) {
      righe.push('La temperatura e\' cambiata meno di mezzo grado: la dipendenza non si puo\' stimare.');
    }
  }
  box.appendChild(el('div', 'sb-istr', righe.map(escapeHtml).join('<br>')));
  var riga = el('div', 'sb-riga');
  var sc = el('button', 'sb-btn sb-btn-piccolo', 'SCARICA CSV');
  sc.addEventListener('click', onScarica);
  var co = el('button', 'sb-btn sb-btn-piccolo', 'CONTINUA');
  co.addEventListener('click', onContinua);
  riga.appendChild(sc); riga.appendChild(co);
  box.appendChild(riga);
  var nota = el('div', 'sb-nota', 'La calibrazione parte da sola fra ' + secondi + ' s.');
  box.appendChild(nota);
  mostra(box);
  termUI = null;
}

/* ==========================================================================
   FASE 4 - RUOTA IL TELEFONO / TOCCA PER ENTRARE / COUNTDOWN
   ========================================================================== */
function showRotate() {
  var box = el('div', 'sb-popup sb-popup-ruota');
  box.innerHTML = '<span class="sb-ruota-icona">&#8635;</span>' +
                  '<div class="sb-ruota-testo">RUOTA IL TELEFONO</div>' +
                  '<div class="sb-nota">in orizzontale, per proseguire</div>';
  mostra(box);
}

function showTap(onTap) {
  var box = el('div', 'sb-popup sb-popup-tap');
  box.innerHTML = '<div class="sb-tap-testo">TOCCA PER ENTRARE</div>' +
                  '<div class="sb-nota">schermo intero, blocco orizzontale e ' +
                  'schermo sempre acceso si possono chiedere solo dentro un ' +
                  'tocco: la calibrazione automatica non ne produce uno.</div>';
  box.addEventListener('click', onTap);
  mostra(box);
}

/* Il countdown va letto CON IL TELEFONO GIA' NEL VISORE: se stereo_mode=1 si
   disegna due volte, una per meta' schermo, spostato di stereo_shift_px/2
   con lo stesso segno che usa la griglia del Trainer. Una scritta sola al
   centro, nel cardboard, si vede doppia e non si fonde. */
function stereoBox(contenutoHtml, classe) {
  var box = el('div', 'sb-popup ' + (classe || ''));
  if (P('stereo_mode', 1) === 1) {
    var dx = P('stereo_shift_px', 0) / 2;
    var sx = el('div', 'sb-meta sb-meta-sx');
    var dxEl = el('div', 'sb-meta sb-meta-dx');
    sx.innerHTML = '<div class="sb-meta-cont" style="transform:translateX(' + (-dx) + 'px)">' + contenutoHtml + '</div>';
    dxEl.innerHTML = '<div class="sb-meta-cont" style="transform:translateX(' + (dx) + 'px)">' + contenutoHtml + '</div>';
    box.appendChild(sx); box.appendChild(dxEl);
    box.classList.add('sb-stereo');
  } else {
    box.innerHTML = '<div class="sb-meta-cont">' + contenutoHtml + '</div>';
  }
  return box;
}

function showCountdown(secondi, onFine) {
  function html(n) {
    /* La barra bianca pulsa con lo stesso periodo della lama vera
       (battle led pulse): e' il segnale "stai per entrare". */
    return '<div class="sb-visore-tit">INDOSSA IL VISORE</div>' +
           '<div class="sb-visore-pulse"></div>' +
           '<div class="sb-visore-num">' + n + '</div>' +
           '<div class="sb-visore-sub">allo zero punta la spada davanti a te, ' +
           'orizzontale, e tienila ferma</div>';
  }
  var rimasti = Math.max(0, Math.round(secondi));
  var box = mostra(stereoBox(html(rimasti), 'sb-popup-visore'));

  if (rimasti === 0) { setTimeout(onFine, 0); return { stop: function () {} }; }

  var t = setInterval(function () {
    rimasti--;
    var nodi = box.querySelectorAll('.sb-visore-num');
    for (var i = 0; i < nodi.length; i++) nodi[i].textContent = rimasti;
    if (rimasti <= 0) { clearInterval(t); onFine(); }
  }, 1000);

  return { stop: function () { clearInterval(t); } };
}

/* ==========================================================================
   AVVISI IN VISTA (stile #nosens del Trainer) E ANELLO DI RE-CENTERING
   Vivono sopra la scena, non dentro il popup: la vista deve restare visibile.
   ========================================================================== */
var warnEl = null;
function avviso(html) {
  if (!warnEl) {
    warnEl = el('div', 'sb-nosens');
    warnEl.id = 'sb-nosens';
    document.body.appendChild(warnEl);
  }
  if (!html) { warnEl.style.display = 'none'; return; }

  if (P('stereo_mode', 1) === 1) {
    var dx = P('stereo_shift_px', 0) / 2;
    warnEl.className = 'sb-nosens sb-stereo';
    warnEl.innerHTML =
      '<div class="sb-meta sb-meta-sx"><div class="sb-meta-cont" style="transform:translateX(' + (-dx) + 'px)">' + html + '</div></div>' +
      '<div class="sb-meta sb-meta-dx"><div class="sb-meta-cont" style="transform:translateX(' + (dx) + 'px)">' + html + '</div></div>';
  } else {
    warnEl.className = 'sb-nosens';
    warnEl.innerHTML = '<div class="sb-meta-cont">' + html + '</div>';
  }
  warnEl.style.display = 'block';
}

var ringEl = null;
function anelloRecenter(progresso) {
  if (!ringEl) {
    ringEl = el('div', 'sb-ring');
    ringEl.id = 'sb-ring';
    document.body.appendChild(ringEl);
  }
  if (progresso <= 0) { ringEl.style.display = 'none'; return; }

  var html = '<svg viewBox="0 0 100 100"><circle class="sb-ring-bg" cx="50" cy="50" r="42"/>' +
             '<circle class="sb-ring-fg" cx="50" cy="50" r="42" ' +
             'stroke-dasharray="' + (2 * Math.PI * 42) + '" ' +
             'stroke-dashoffset="' + (2 * Math.PI * 42 * (1 - progresso)) + '"/></svg>' +
             '<div class="sb-ring-txt">RICENTRO</div>';

  if (P('stereo_mode', 1) === 1) {
    var dx = P('stereo_shift_px', 0) / 2;
    ringEl.className = 'sb-ring sb-stereo';
    ringEl.innerHTML =
      '<div class="sb-meta sb-meta-sx"><div class="sb-meta-cont" style="transform:translateX(' + (-dx) + 'px)">' + html + '</div></div>' +
      '<div class="sb-meta sb-meta-dx"><div class="sb-meta-cont" style="transform:translateX(' + (dx) + 'px)">' + html + '</div></div>';
  } else {
    ringEl.className = 'sb-ring';
    ringEl.innerHTML = '<div class="sb-meta-cont">' + html + '</div>';
  }
  ringEl.style.display = 'block';
}

/* ==========================================================================
   ERRORE GENERICO
   ========================================================================== */
function showError(titolo, msg, etichetta, onAzione) {
  var box = el('div', 'sb-popup');
  box.appendChild(el('h2', 'sb-tit', titolo));
  box.appendChild(el('div', 'sb-errore', msg));
  if (onAzione) {
    var b = el('button', 'sb-btn sb-btn-grande', etichetta || 'RIPROVA');
    b.addEventListener('click', onAzione);
    box.appendChild(b);
  }
  mostra(box);
}

NS._ui = {
  mountStart: mountStart,
  notaStart: notaStart,
  showConnect: showConnect,
  showCalibChoice: showCalibChoice,
  showCalibStep: showCalibStep,
  updateCalibStep: updateCalibStep,
  showScala: showScala,
  updateScala: updateScala,
  showScalaFine: showScalaFine,
  showTermica: showTermica,
  updateTermica: updateTermica,
  showTermicaFine: showTermicaFine,
  showRotate: showRotate,
  showTap: showTap,
  showCountdown: showCountdown,
  showError: showError,
  avviso: avviso,
  anelloRecenter: anelloRecenter,
  nascondi: nascondi,
  visibile: visibile
};

})();
