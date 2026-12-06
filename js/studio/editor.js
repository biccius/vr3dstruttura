/* ==========================================================================
   editor.js - i pannelli dell'editor, generati dallo schema di world.js.

   L'editor non sa niente di rete: chiama opz.scrivi(percorso, valore) a ogni
   modifica e opz.leggi(percorso) per mostrare i valori. E' la regia a
   decidere se la patch va al giocatore (diretta) o resta locale (replay).
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

function el(tag, classe, testo) {
  var e = document.createElement(tag);
  if (classe) e.className = classe;
  if (testo !== undefined) e.textContent = testo;
  return e;
}

function Editor(host, opz) {
  var E = this, campi = [];        /* { p, tipo, ingressi[], mostra(v) } */

  VT.World.SCHEMA.forEach(function (gruppo) {
    var det = el('details', 'gruppo'); det.open = gruppo[0] === 'Stanza' || gruppo[0] === 'Spada';
    det.appendChild(el('summary', '', gruppo[0]));
    gruppo[1].forEach(function (c) {
      var p = c[0], tipo = c[2], riga = el('label', 'campoE'), nome = el('span', 'nome', c[1]);
      riga.appendChild(nome);
      var campo = { p: p, tipo: tipo, ingressi: [] };

      if (tipo === 'n') {
        var r = el('input'), n = el('input');
        r.type = 'range'; n.type = 'number'; n.className = 'num';
        [r, n].forEach(function (i) { i.min = c[3]; i.max = c[4]; i.step = c[5]; });
        r.addEventListener('input', function () { n.value = r.value; opz.scrivi(p, +r.value); });
        n.addEventListener('change', function () {
          var v = Math.max(c[3], Math.min(c[4], +n.value || 0));
          n.value = v; r.value = v; opz.scrivi(p, v);
        });
        riga.appendChild(r); riga.appendChild(n);
        campo.ingressi = [r, n];
        campo.mostra = function (v) { r.value = v; n.value = v; };
      } else if (tipo === 'c') {
        var col = el('input'); col.type = 'color';
        col.addEventListener('input', function () { opz.scrivi(p, col.value); });
        riga.appendChild(col);
        campo.ingressi = [col];
        campo.mostra = function (v) { col.value = v; };
      } else if (tipo === 'b') {
        var ck = el('input'); ck.type = 'checkbox';
        ck.addEventListener('change', function () { opz.scrivi(p, ck.checked ? 1 : 0); });
        riga.appendChild(ck);
        campo.ingressi = [ck];
        campo.mostra = function (v) { ck.checked = v === 1; };
      } else {
        var sel = el('select');
        c[3].forEach(function (v, i) {
          var o = el('option', '', c[4] ? c[4][i] : String(v)); o.value = String(v); sel.appendChild(o);
        });
        sel.addEventListener('change', function () {
          var v = typeof c[3][0] === 'number' ? +sel.value : sel.value;
          opz.scrivi(p, v);
          if (p === 'room.preset') E.aggiorna(true);      /* il preset cambia anche gli altri campi */
        });
        riga.appendChild(sel);
        campo.ingressi = [sel];
        campo.mostra = function (v) { sel.value = String(v); };
      }
      campi.push(campo);
      det.appendChild(riga);
    });
    host.appendChild(det);
  });

  /* Rilegge i valori dal documento. Il campo che si sta toccando non viene
     riscritto (salvo forza): l'eco della propria patch lo farebbe saltare. */
  E.aggiorna = function (forza) {
    for (var i = 0; i < campi.length; i++) {
      var c = campi[i];
      if (!forza && c.ingressi.indexOf(document.activeElement) >= 0) continue;
      var v = opz.leggi(c.p);
      if (v !== undefined) c.mostra(v);
    }
  };
}

/* --- oggetti nella stanza --------------------------------------------------- */
function EditorOggetti(host, opz) {
  var E = this, firma = '';
  var barra = el('div', 'riga');
  VT.World.TIPI_OGGETTO.forEach(function (t) {
    var b = el('button', 'btn mini', '+ ' + t);
    b.addEventListener('click', function () {
      var d = opz.davanti(), lista = opz.lista().slice();
      var o = VT.World.nuovoOggetto(t, +d.x.toFixed(2), +d.z.toFixed(2));
      o.ry = Math.round(d.ry);
      lista.push(o); opz.scrivi(lista);
      E.aggiorna(true);
    });
    barra.appendChild(b);
  });
  var svuota = el('button', 'btn mini rosso', 'togli tutti');
  svuota.addEventListener('click', function () { opz.scrivi([]); E.aggiorna(true); });
  barra.appendChild(svuota);
  host.appendChild(barra);
  var elenco = el('div', 'oggetti');
  host.appendChild(elenco);

  var CAMPI = [['x', 'x', 0.05], ['y', 'y', 0.05], ['z', 'z', 0.05], ['sx', 'larg', 0.05], ['sy', 'alt', 0.05], ['sz', 'prof', 0.05], ['ry', 'giro', 5]];

  E.aggiorna = function (forza) {
    var lista = opz.lista(), f = JSON.stringify(lista);
    if (!forza && (f === firma || elenco.contains(document.activeElement))) return;
    firma = f;
    elenco.innerHTML = '';
    if (!lista.length) { elenco.appendChild(el('div', 'muto', 'Nessun oggetto. I nuovi compaiono 2,5 m davanti al giocatore.')); return; }
    lista.forEach(function (o, idx) {
      var card = el('div', 'ogg'), testa = el('div', 'riga');
      testa.appendChild(el('b', '', o.type));
      var col = el('input'); col.type = 'color'; col.value = o.color;
      col.addEventListener('input', function () { cambia(idx, 'color', col.value); });
      testa.appendChild(col);
      var via = el('button', 'btn mini rosso', 'togli');
      via.addEventListener('click', function () { var l = opz.lista().slice(); l.splice(idx, 1); opz.scrivi(l); E.aggiorna(true); });
      testa.appendChild(via);
      card.appendChild(testa);
      var griglia = el('div', 'grigliaO');
      CAMPI.forEach(function (c) {
        var lab = el('label', '', c[1]), n = el('input');
        n.type = 'number'; n.step = c[2]; n.value = o[c[0]];
        n.addEventListener('input', function () { if (n.value !== '' && isFinite(+n.value)) cambia(idx, c[0], +n.value); });
        lab.appendChild(n); griglia.appendChild(lab);
      });
      card.appendChild(griglia);
      elenco.appendChild(card);
    });
  };

  function cambia(idx, k, v) {
    var l = opz.lista().map(function (o) { return Object.assign({}, o); });
    if (!l[idx]) return;
    l[idx][k] = v;
    firma = JSON.stringify(l);
    opz.scrivi(l);
  }
}

VT.Editor = Editor;
VT.EditorOggetti = EditorOggetti;
})();
