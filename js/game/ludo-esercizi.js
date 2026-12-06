/* ==========================================================================
   ludo-esercizi.js - gli esercizi dell'allenamento.

   La struttura segue il programma della Forma 1 di LudoSport (corso "Light
   Saber Duel - Master Form 1"): PRIMA CROCE (fendente, montante, rovescio,
   laterali) con le sue parate (dalla Prima alla Sesta), LEGATURE (sequenze
   di quattro colpi), RIN (rotazioni), SECONDA CROCE (diagonali e levanti),
   esercizi a tempo e l'ASSALTO con le regole dei colpi: OH = colpo valido,
   punto; IH (mani, avambraccio, sotto il ginocchio) = solo vantaggio.

   ATTENZIONE: nomi e struttura vengono da li'; la GEOMETRIA (dove passa
   ogni taglio, come sta la lama in ogni parata) e' una ricostruzione
   ragionevole, non il metodo ufficiale. Sta tutta nella tabella TEC: chi
   conosce la Forma la corregge qui.

   Per ogni tecnica:
     T, d   da ATTACCANTE: bersaglio sulla sagoma [x, y rispetto agli occhi]
            e verso in cui deve passare la punta [x, y]
     B,P,W  da DIFENSORE (il colpo che arriva): punta all'impatto, mano
            dell'avversario, direzione della lama caricata
     parata, guida   la parata consigliata e la lama-guida [mano, punta]
   x a destra del giocatore, z negativo in avanti, metri.
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

var TEC = {
  fendente: { nome: 'FENDENTE', come: "dall'alto, sulla testa",
    T: [0, 0.10], d: [0, -1],
    B: [0, 0.12, -0.25], P: [0, 0.25, -1.15], W: [0, 1, 0.3], parata: 'QUINTA o SESTA',
    guida: [[0.30, 0.14, -0.40], [-0.45, 0.22, -0.42]] },
  montante: { nome: 'MONTANTE', come: 'dal basso, da destra',
    T: [0.10, -0.62], d: [-0.25, 1],
    B: [-0.10, -0.72, -0.25], W: [-0.35, -0.9, 0.1], parata: 'PRIMA',
    guida: [[-0.02, -0.28, -0.42], [-0.22, -1.05, -0.50]] },
  rovescio: { nome: 'ROVESCIO', come: 'dal basso, da sinistra',
    T: [-0.10, -0.62], d: [0.25, 1],
    B: [0.10, -0.72, -0.25], W: [0.35, -0.9, 0.1], parata: 'SECONDA',
    guida: [[0.18, -0.28, -0.40], [0.04, -1.05, -0.50]] },
  destro: { nome: 'LATERALE DESTRO', come: 'da destra a sinistra',
    T: [0.20, -0.38], d: [-1, 0],
    B: [-0.22, -0.32, -0.22], W: [-1, 0.05, 0.15], parata: 'QUARTA',
    guida: [[-0.12, -0.58, -0.38], [-0.30, 0.22, -0.40]] },
  sinistro: { nome: 'LATERALE SINISTRO', come: 'da sinistra a destra',
    T: [-0.20, -0.38], d: [1, 0],
    B: [0.22, -0.32, -0.22], W: [1, 0.05, 0.15], parata: 'TERZA',
    guida: [[0.20, -0.58, -0.36], [0.24, 0.22, -0.40]] },
  diagDx: { nome: 'DIAGONALE DESTRO', come: "dall'alto a destra, in giu'",
    T: [0.14, -0.12], d: [-0.7, -0.7],
    B: [-0.16, -0.06, -0.25], W: [-0.7, 0.8, 0.2], parata: 'PARATA DIAGONALE',
    guida: [[0.05, -0.42, -0.40], [-0.42, 0.25, -0.42]] },
  diagSx: { nome: 'DIAGONALE SINISTRO', come: "dall'alto a sinistra, in giu'",
    T: [-0.14, -0.12], d: [0.7, -0.7],
    B: [0.16, -0.06, -0.25], W: [0.7, 0.8, 0.2], parata: 'PARATA DIAGONALE',
    guida: [[0.32, -0.40, -0.38], [0.05, 0.30, -0.42]] },
  levDx: { nome: 'LEVANTE DESTRO', come: 'dal basso a destra, in su',
    T: [0.16, -0.55], d: [-0.7, 0.7],
    B: [-0.18, -0.52, -0.25], W: [-0.8, -0.7, 0.15], parata: 'PARATA LEVANTE',
    guida: [[0, -0.30, -0.42], [-0.35, -0.95, -0.48]] },
  levSx: { nome: 'LEVANTE SINISTRO', come: 'dal basso a sinistra, in su',
    T: [-0.16, -0.55], d: [0.7, 0.7],
    B: [0.18, -0.52, -0.25], W: [0.8, -0.7, 0.15], parata: 'PARATA LEVANTE',
    guida: [[0.30, -0.25, -0.40], [0.02, -0.95, -0.48]] }
};
var CROCE1 = ['fendente', 'montante', 'rovescio', 'destro', 'sinistro'];
var CROCE2 = ['diagDx', 'diagSx', 'levDx', 'levSx'];
var TUTTE = CROCE1.concat(CROCE2);
var LEGATURE = {
  prima:   { nome: 'PRIMA LEGATURA',   colpi: ['montante', 'fendente', 'rovescio', 'fendente'] },
  seconda: { nome: 'SECONDA LEGATURA', colpi: ['destro', 'fendente', 'sinistro', 'fendente'] }
};
/* bersaglio non letale: avambraccio dell'avversario */
var IH = { nome: 'IH', T: [0.30, -0.52], d: null };

var VERDE = '#2fd67b', ROSSO = '#ff6b5e', GIALLO = '#ffd43b';

function mescola(a) {
  for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
function aCaso(a) { return a[Math.floor(Math.random() * a.length)]; }
function ripeti(lista, volte) { var r = []; for (var i = 0; i < volte; i++) r = r.concat(lista); return r; }
function media(a) { if (!a.length) return 0; var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
function giudizio(r) { return r.qual > 0.85 && r.vel > 4 ? ['OTTIMO', VERDE] : ['BUONO', '#b6f09c']; }
var CROCI = [['PRIMA CROCE'], ['SECONDA CROCE'], ['TUTTE']];
function croce(k) { return k === 0 ? CROCE1 : k === 1 ? CROCE2 : TUTTE; }

VT.LudoEsercizi = function (L) {
  var s = null;                    /* stato dell'esercizio in corso */

  /* --------------------------------------------------------- 1. attacchi */
  var attacchi = {
    id: 'attacchi', nome: 'ATTACCHI', sotto: 'le due croci',
    descr: ['Colpisci il bersaglio', 'nel verso della freccia'],
    avvia: function (L, now) {
      s = { fase: 'scelta' };
      L.sagoma();
      L.chiedi('QUALE CROCE?', CROCI, function (k, P, t) {
        var c = croce(k);
        s = { lista: mescola(ripeti(c, c.length > 5 ? 1 : 2)), i: 0, ok: 0, err: 0, tempi: [], vel: [], pausa: 0, b: null, k: k };
        attacchi.prossimo(L, t);
      });
    },
    prossimo: function (L, now) {
      if (s.i >= s.lista.length) {
        return L.esito(['Riusciti ' + s.ok + '/' + s.lista.length + ' · errori ' + s.err,
                        'Media ' + media(s.tempi).toFixed(1) + ' s · ' + media(s.vel).toFixed(1) + ' m/s'],
                       { ok: s.ok, err: s.err, t: +media(s.tempi).toFixed(2), v: +media(s.vel).toFixed(1) });
      }
      var def = TEC[s.lista[s.i]];
      s.b = L.bersaglio(def); s.t0 = now;
      L.testo('ATTACCHI ' + (s.i + 1) + '/' + s.lista.length, [def.nome, def.come]);
    },
    aggiorna: function (L, dt, now) {
      if (s.pausa > 0) { s.pausa -= dt; if (s.pausa <= 0) attacchi.prossimo(L, now); return; }
      if (!s.b) return;
      var r = L.provaColpo(s.b);
      if (!r) return;
      if (r.ok) {
        var g = giudizio(r);
        L.fumetto(g[0], g[1], s.b.pos); L.suono('colpo'); L.vibra(25);
        s.ok++; s.tempi.push((now - s.t0) / 1000); s.vel.push(r.vel);
        L.evento('colpo', { tec: s.lista[s.i], v: +r.vel.toFixed(1), q: +r.qual.toFixed(2) });
        L.togliBersaglio(s.b); s.b = null; s.i++; s.pausa = 0.45;
      } else {
        /* un passaggio lento non e' un errore: e' solo un colpo non portato */
        if (r.motivo === 'DIREZIONE') { s.err++; L.suono('errore'); }
        L.fumetto(r.motivo, ROSSO, s.b.pos);
      }
    }
  };

  /* ----------------------------------------------------------- 2. parate */
  var parate = {
    id: 'parate', nome: 'PARATE', sotto: 'Prima - Sesta',
    descr: ['Metti la lama di traverso', 'al colpo rosso che arriva'],
    avvia: function (L, now) {
      s = { fase: 'scelta' };
      L.sagoma(0x7a4f4f);
      L.chiedi('QUALE CROCE?', CROCI, function (k, P, t) {
        var c = croce(k);
        s = { lista: mescola(ripeti(c, c.length > 5 ? 1 : 2)), i: 0, ok: 0, pausa: 0.8, a: null };
        L.testo('PARATE', ['Preparati…']);
      });
    },
    lancia: function (L, now) {
      if (s.i >= s.lista.length) {
        return L.esito(['Parate ' + s.ok + '/' + s.lista.length,
                        s.ok === s.lista.length ? 'Nessun colpo subito' : 'Colpi subiti (OH): ' + (s.lista.length - s.ok)],
                       { ok: s.ok, n: s.lista.length });
      }
      var def = TEC[s.lista[s.i]], lento = s.i < s.lista.length / 2;
      s.a = L.attacco(def, lento ? 1900 : 1350, lento && L.par('guida') === 1, now);
      L.testo('PARATE ' + (s.i + 1) + '/' + s.lista.length,
              [def.nome, lento ? 'Para in ' + def.parata : 'Senza guida']);
    },
    aggiorna: function (L, dt, now) {
      if (s.pausa > 0) { s.pausa -= dt; if (s.pausa <= 0) parate.lancia(L, now); return; }
      if (!s.a) return;
      var e = L.avanzaAttacco(s.a, now);
      if (!e) return;
      if (e === 'parata') { s.ok++; L.fumetto('PARATA', VERDE, s.a.B); L.suono('parata'); L.vibra(25); }
      else { L.fumetto('OH! COLPITO', ROSSO, s.a.B); L.suono('errore'); L.vibra([60, 40, 60]); }
      L.evento('parata', { tec: s.lista[s.i], ok: e === 'parata' ? 1 : 0, d: +s.a.dmin.toFixed(2) });
      L.togliAttacco(s.a); s.a = null; s.i++; s.pausa = 0.75;
    }
  };

  /* --------------------------------------------------------- 3. legature */
  var legature = {
    id: 'legature', nome: 'LEGATURE', sotto: 'quattro colpi',
    descr: ['Quattro colpi di seguito,', 'in attacco o in difesa'],
    avvia: function (L, now) {
      s = { fase: 'scelta' };
      L.sagoma();
      L.chiedi('QUALE LEGATURA?', [['PRIMA', 'da montante'], ['SECONDA', 'da laterale']], function (k) {
        var leg = k === 0 ? LEGATURE.prima : LEGATURE.seconda;
        L.chiedi(leg.nome, [['ATTACCO', 'la porti tu'], ['DIFESA', 'la pari']], function (m, P, t) {
          s = { leg: leg, difesa: m === 1, giro: 0, i: 0, ok: 0, tempi: [], pausa: 0.6, b: null, a: null, ant: null, tGiro: 0 };
          L.testo(leg.nome, ['Preparati…']);
        });
      });
    },
    passo: function (L, now) {
      var colpi = s.leg.colpi;
      if (s.i >= colpi.length) {
        if (!s.difesa) s.tempi.push((now - s.tGiro) / 1000);
        s.i = 0; s.giro++;
        if (s.giro >= 3) {
          return L.esito(s.difesa
            ? ['Parate ' + s.ok + '/12']
            : ['Tre giri completati', 'Migliore ' + Math.min.apply(null, s.tempi).toFixed(1) + ' s · medio ' + media(s.tempi).toFixed(1) + ' s'],
            { difesa: s.difesa ? 1 : 0, ok: s.ok, t: s.tempi.length ? +Math.min.apply(null, s.tempi).toFixed(2) : 0 });
        }
        s.pausa = 0.9; L.testo(s.leg.nome, ['Giro ' + (s.giro + 1) + ' di 3']);
        return;
      }
      var def = TEC[colpi[s.i]];
      L.testo(s.leg.nome + ' ' + (s.giro + 1) + '/3',
              [(s.i + 1) + ' di 4: ' + def.nome, s.difesa ? 'Para in ' + def.parata : def.come]);
      if (s.difesa) s.a = L.attacco(def, s.giro === 0 ? 1700 : 1300, s.giro === 0 && L.par('guida') === 1, now);
      else {
        if (s.i === 0) s.tGiro = now;
        s.b = L.bersaglio(def, { testo: (s.i + 1) + ' · ' + def.nome });
        /* anteprima del colpo dopo, spenta: aiuta a legare */
        if (s.ant) { L.togliBersaglio(s.ant); s.ant = null; }
        if (s.i + 1 < colpi.length && colpi[s.i + 1] !== colpi[s.i]) s.ant = L.bersaglio(TEC[colpi[s.i + 1]], { spento: true, etichetta: false, colore: 0x8899aa });
      }
    },
    aggiorna: function (L, dt, now) {
      if (s.pausa > 0) { s.pausa -= dt; if (s.pausa <= 0) legature.passo(L, now); return; }
      if (s.a) {
        var e = L.avanzaAttacco(s.a, now);
        if (!e) return;
        if (e === 'parata') { s.ok++; L.fumetto('PARATA', VERDE, s.a.B); L.suono('parata'); }
        else { L.fumetto('OH! COLPITO', ROSSO, s.a.B); L.suono('errore'); L.vibra([60, 40, 60]); }
        L.togliAttacco(s.a); s.a = null; s.i++; s.pausa = 0.22;
        return;
      }
      if (!s.b) return;
      var r = L.provaColpo(s.b);
      if (!r) return;
      if (r.ok) {
        L.fumetto(giudizio(r)[0], giudizio(r)[1], s.b.pos); L.suono('colpo'); L.vibra(20);
        L.togliBersaglio(s.b); s.b = null; s.ok++; s.i++; s.pausa = 0.05;
      } else { L.fumetto(r.motivo, ROSSO, s.b.pos); L.suono('errore'); }
    },
    fine: function () { s = null; }
  };

  /* -------------------------------------------------------------- 4. rin */
  var rin = {
    id: 'rin', nome: 'RIN E OTTO', sotto: 'rotazioni',
    descr: ['Fai girare la lama', 'senza fermarti: 40 s'],
    avvia: function (L, now) {
      s = { t: 40, ang: 0, rin: 0, nir: 0, otto: 0, lato: 0, mosso: 0, fluido: 0, tAgg: 0 };
      L.testo('RIN E OTTO', ['Fai girare la lama', '']);
    },
    aggiorna: function (L, dt, now) {
      var gradi = L.omega.length() * 180 / Math.PI;
      if (gradi > 120) {
        s.ang += gradi * dt; s.mosso += dt;
        if (L.omega.x < 0) s.rin += gradi * dt; else s.nir += gradi * dt;
        if (gradi > 220) s.fluido += dt;
      }
      /* otto: la punta passa da un lato all'altro della mano */
      var dx = L.b1.x - L.mano.x;
      if (dx > 0.18 && s.lato !== 1) { if (s.lato === -1) s.otto++; s.lato = 1; }
      else if (dx < -0.18 && s.lato !== -1) { if (s.lato === 1) s.otto++; s.lato = -1; }
      s.t -= dt; s.tAgg -= dt;
      if (s.tAgg <= 0) {
        s.tAgg = 0.25;
        L.testo('RIN E OTTO · ' + Math.max(0, Math.ceil(s.t)) + ' s',
          ['Giri ' + (s.ang / 360).toFixed(0) + ' · rin ' + (s.rin / 360).toFixed(0) + ' · nir ' + (s.nir / 360).toFixed(0),
           'Otto ' + s.otto + ' · fluido ' + (s.mosso > 0.5 ? Math.round(100 * s.fluido / s.mosso) : 0) + '%']);
      }
      if (s.t <= 0) {
        var fl = s.mosso > 0.5 ? Math.round(100 * s.fluido / s.mosso) : 0;
        L.esito(['Giri ' + (s.ang / 360).toFixed(0) + ' · rin ' + (s.rin / 360).toFixed(0) + ' · nir ' + (s.nir / 360).toFixed(0),
                 'Otto ' + s.otto + ' · fluido ' + fl + '% · ' + Math.round(s.mosso) + ' s'],
                { giri: Math.round(s.ang / 360), otto: s.otto, fluido: fl });
      }
    }
  };

  /* ------------------------------------------------- 5. sempre piu' veloce */
  var tempo = {
    id: 'tempo', nome: 'VELOCE', sotto: 'sempre meno tempo', titolo: 'SEMPRE PIU VELOCE',
    descr: ['Ogni volta meno tempo.', 'Tre errori e finisce'],
    avvia: function (L, now) {
      s = { fase: 'scelta' };
      L.sagoma();
      L.chiedi('TEMPO DI…', [['ATTACCARE'], ['DIFENDERE'], ['MISTO']], function (k, P, t) {
        s = { modo: k, ms: 2200, ok: 0, err: 0, pausa: 0.7, b: null, a: null, scade: 0, min: 9e9 };
        L.testo('SEMPRE PIU VELOCE', ['Preparati…']);
      });
    },
    prossimo: function (L, now) {
      if (s.err >= 3) {
        return L.esito(['Riusciti ' + s.ok, 'Tempo migliore ' + (s.min < 9e8 ? (s.min / 1000).toFixed(2) + ' s' : '-')],
                       { modo: s.modo, ok: s.ok, min: s.min < 9e8 ? Math.round(s.min) : 0 });
      }
      var def = TEC[aCaso(TUTTE)], attacca = s.modo === 0 || (s.modo === 2 && Math.random() < 0.5);
      if (attacca) { s.b = L.bersaglio(def); s.scade = now + s.ms; }
      else s.a = L.attacco(def, Math.max(750, s.ms), false, now);
      L.testo((attacca ? 'COLPISCI' : 'PARA'), [def.nome,
              'ok ' + s.ok + ' · errori ' + s.err + '/3 · ' + (s.ms / 1000).toFixed(1) + ' s']);
    },
    riuscito: function () { s.ok++; s.min = Math.min(s.min, s.ms); s.ms = Math.max(650, s.ms * 0.92); s.pausa = 0.4; },
    aggiorna: function (L, dt, now) {
      if (s.pausa > 0) { s.pausa -= dt; if (s.pausa <= 0) tempo.prossimo(L, now); return; }
      if (s.a) {
        var e = L.avanzaAttacco(s.a, now);
        if (!e) return;
        if (e === 'parata') { L.fumetto('PARATA', VERDE, s.a.B); L.suono('parata'); tempo.riuscito(); }
        else { s.err++; s.pausa = 0.7; L.fumetto('OH! COLPITO', ROSSO, s.a.B); L.suono('errore'); L.vibra([60, 40, 60]); }
        L.togliAttacco(s.a); s.a = null;
        return;
      }
      if (!s.b) return;
      if (now > s.scade) {
        s.err++; s.pausa = 0.6; L.fumetto('TARDI', ROSSO, s.b.pos); L.suono('errore');
        L.togliBersaglio(s.b); s.b = null;
        return;
      }
      var r = L.provaColpo(s.b);
      if (!r) return;
      if (r.ok) { L.fumetto(((now - (s.scade - s.ms)) / 1000).toFixed(2) + ' s', VERDE, s.b.pos); L.suono('colpo'); L.vibra(20); L.togliBersaglio(s.b); s.b = null; tempo.riuscito(); }
      else { L.fumetto(r.motivo, ROSSO, s.b.pos); L.suono('errore'); }
    }
  };

  /* ---------------------------------------------------------- 6. assalto */
  var assalto = {
    id: 'assalto', nome: 'ASSALTO', sotto: 'contro il droide',
    descr: ['OH = punto. Para i colpi.', 'IH = solo vantaggio'],
    avvia: function (L, now) {
      s = { tu: 0, droide: 0, n: 0, vant: false, risposta: false, attesa: 1.4, pausa: 0, b: null, a: null, scade: 0, finito: false };
      L.sagoma(0x7a4f4f);
      assalto.scrivi(L, 'In guardia!');
    },
    scrivi: function (L, riga) {
      L.testo('ASSALTO ' + Math.min(3, s.n + 1) + '/3', ['TU ' + s.tu + ' – ' + s.droide + ' DROIDE' + (s.vant ? ' +' : ''), riga]);
    },
    punto: function (L, chi, pos) {
      if (chi === 'tu') { s.tu++; L.fumetto('OH! PUNTO A TE', VERDE, pos); L.suono('colpo'); L.vibra(40); }
      else { s.droide++; L.fumetto('OH! PUNTO AL DROIDE', ROSSO, pos); L.suono('errore'); L.vibra([80, 50, 80]); }
      L.evento('punto', { chi: chi, tu: s.tu, droide: s.droide });
      if (s.b) { L.togliBersaglio(s.b); s.b = null; }
      if (s.a) { L.togliAttacco(s.a); s.a = null; }
      s.n++; s.vant = false; s.risposta = false; s.pausa = 1.7; s.finito = s.n >= 3;
      assalto.scrivi(L, s.finito ? 'Fine degli assalti' : 'Prossimo assalto…');
    },
    aggiorna: function (L, dt, now) {
      if (s.pausa > 0) {
        s.pausa -= dt;
        if (s.pausa <= 0) {
          if (s.finito) {
            return L.esito([s.tu > s.droide ? 'VITTORIA  ' + s.tu + ' – ' + s.droide : s.tu < s.droide ? 'SCONFITTA  ' + s.tu + ' – ' + s.droide : 'PAREGGIO',
                            'Servizio, cura, rispetto'], { tu: s.tu, droide: s.droide });
          }
          s.attesa = 1.0; assalto.scrivi(L, 'In guardia!');
        }
        return;
      }
      if (s.b) {
        if (now > s.scade) { L.togliBersaglio(s.b); s.b = null; s.attesa = 0.5 + Math.random() * 0.6; assalto.scrivi(L, 'Occasione persa'); return; }
        var r = L.provaColpo(s.b);
        if (!r) return;
        if (!r.ok) { L.fumetto(r.motivo, ROSSO, s.b.pos); return; }
        if (s.b.def === IH) {
          s.vant = true; L.fumetto('IH: VANTAGGIO', GIALLO, s.b.pos); L.suono('tocco');
          L.togliBersaglio(s.b); s.b = null; s.attesa = 0.7; assalto.scrivi(L, 'Non letale: continua');
        } else assalto.punto(L, 'tu', s.b.pos);
        return;
      }
      if (s.a) {
        var e = L.avanzaAttacco(s.a, now);
        if (!e) return;
        if (e === 'parata') {
          L.fumetto('PARATA', VERDE, s.a.B); L.suono('parata'); L.vibra(25);
          L.togliAttacco(s.a); s.a = null; s.risposta = true; s.attesa = 0.25; assalto.scrivi(L, 'Rispondi!');
        } else assalto.punto(L, 'droide', s.a.B);
        return;
      }
      s.attesa -= dt;
      if (s.attesa > 0) return;
      var caso = Math.random();
      if (s.risposta || caso < 0.45) {
        s.b = L.bersaglio(TEC[aCaso(TUTTE)], { testo: 'APERTO' });
        s.scade = now + (s.vant ? 2300 : s.risposta ? 1900 : 1500);
        s.risposta = false; assalto.scrivi(L, 'Si apre: colpisci!');
      } else if (caso < 0.6) {
        s.b = L.bersaglio(IH, { testo: 'IH', colore: 0x4dabf7, raggio: 0.085 });
        s.scade = now + 1500; assalto.scrivi(L, 'Avambraccio scoperto');
      } else {
        s.a = L.attacco(TEC[aCaso(TUTTE)], 1250, false, now);
        assalto.scrivi(L, 'Attacca: para!');
      }
    }
  };

  /* ----------------------------------------------------- 7. combattimento
     Una scala di avversari di livello crescente; l'ultimo ha il bastone a
     due lame. Regole LudoSport, per come si possono rendere contro un
     avversario simulato:
       - ogni incontro e' di TRE ASSALTI; un assalto finisce al primo colpo
         valido. Chi ha piu' punti passa; in parita' si tira un assalto
         decisivo (eliminazione diretta: niente pareggi).
       - OH (testa, busto, cosce) = punto. IH (mano/avambraccio, sotto il
         ginocchio) = niente punto: chi lo subisce deve togliere la lama dal
         centro per un tempo, e in quel tempo e' scoperto.
       - DOPPIO: ci si colpisce insieme. Nessun punto, l'assalto e' speso.
     Si puo' colpire quando si vuole: l'avversario in guardia para con una
     probabilita' che cresce col livello, e se para risponde. Quando si APRE
     (bersaglio con la freccia) il colpo portato nel verso giusto entra
     sempre. I suoi attacchi vanno parati; i piu' forti fanno FINTE (cambiano
     linea a meta') e RADDOPPI (riattaccano subito dopo la parata).
     atk = durata del suo attacco in ms, gap = pausa fra le azioni in s,
     apre = durata delle aperture in ms, pApre = quanto spesso si apre,
     para = probabilita' che pari un colpo libero. */
  var AVVERSARI = [
    { nome: 'NOVIZIO',   col: 0x5f8a6a, lama: 0xff3b30, atk: 1500, gap: [1.2, 2.0], apre: 1700, pApre: 0.50, para: 0.25, finta: 0,    radd: 0,    guida: true },
    { nome: 'ALLIEVO',   col: 0x5f7396, lama: 0xff3b30, atk: 1300, gap: [1.0, 1.6], apre: 1500, pApre: 0.45, para: 0.45, finta: 0.10, radd: 0.12 },
    { nome: 'DUELLANTE', col: 0x96834f, lama: 0xff7a1a, atk: 1120, gap: [0.8, 1.3], apre: 1300, pApre: 0.40, para: 0.60, finta: 0.20, radd: 0.25 },
    { nome: 'CAMPIONE',  col: 0x964f4f, lama: 0xd633ff, atk: 980,  gap: [0.6, 1.0], apre: 1150, pApre: 0.35, para: 0.75, finta: 0.30, radd: 0.35 },
    { nome: 'MAESTRO',   col: 0x3a3a46, lama: 0xff2020, atk: 920,  gap: [0.6, 1.0], apre: 1050, pApre: 0.30, para: 0.80, finta: 0.20, radd: 0.20, doppia: true }
  ];
  var progresso = 0;               /* da quale avversario si riparte dopo una sconfitta */
  var zA = new THREE.Vector3(), zB = new THREE.Vector3(), gM = new THREE.Vector3(), gT = new THREE.Vector3();

  var combattimento = {
    id: 'combattimento', nome: 'DUELLO', sotto: '5 avversari', titolo: 'COMBATTIMENTO', colore: '#ff6b5e',
    descr: ['Cinque avversari, tre assalti.', "L'ultimo ha la doppia lama"],
    avvia: function (L, now) {
      s = { fase: 'scelta' };
      if (progresso > 0) {
        L.chiedi('RIPRENDI?', [['DAL PRIMO'], ['DA ' + AVVERSARI[progresso].nome]], function (k, P, t) { combattimento.presenta(L, k === 0 ? 0 : progresso); });
      } else combattimento.presenta(L, 0);
    },
    presenta: function (L, i) {
      var av = AVVERSARI[i];
      L.pulisci();
      s = { i: i, av: av, tu: 0, lui: 0, n: 0, fase: 'intro', pausa: 2.4, stato: 'guardia', attesa: 1, b: null, a: null,
            scade: 0, fuoriFino: 0, dentro: true, finta: null, secondo: null, risposta: false, tVia: 0, mostra: 0 };
      s.z0 = -L.par('dist') - 0.14;                 /* dove sta l'avversario */
      L.sagoma(av.col);
      s.g1 = L.asta(av.lama); s.g2 = av.doppia ? L.asta(av.lama) : null;
      combattimento.guardia(L, false);
      L.testo('AVVERSARIO ' + (i + 1) + '/' + AVVERSARI.length, [av.nome + (av.doppia ? ' · DOPPIA LAMA' : ''), 'Tre assalti. In guardia!']);
      L.evento('avversario', { i: i, nome: av.nome });
    },
    /* la sua lama quando non attacca: in guardia verso di te, o fuori dal
       centro (in basso, di lato) dopo un IH */
    guardia: function (L, fuori) {
      gM.set(0.28, L.H - 0.50, s.z0 + 0.20);
      if (fuori) gT.set(0.62, L.H - 1.15, s.z0 + 0.25); else gT.set(-0.04, L.H + 0.22, s.z0 + 0.50);
      L.stendi(s.g1, gM, gT);
      if (s.g2) { gT.sub(gM).multiplyScalar(-0.8).add(gM); L.stendi(s.g2, gM, gT); }
    },
    scrivi: function (L, riga) {
      L.testo(s.av.nome + ' ' + (s.n < 3 ? (s.n + 1) + '/3' : 'DECISIVO'), ['TU ' + s.tu + ' – ' + s.lui, riga]);
    },
    via: function (L, now) {
      s.fase = 'duello'; s.stato = 'guardia'; s.attesa = 0.7 + Math.random() * 0.6; s.tVia = now; s.dentro = true;
      s.risposta = false; s.finta = null; s.secondo = null;
      combattimento.guardia(L, false);
      combattimento.scrivi(L, 'A VOI!'); L.suono('via');
    },
    /* fine dell'assalto: 'tu' | 'lui' | 'doppio' */
    alt: function (L, esito, pos) {
      if (esito === 'tu') { s.tu++; L.fumetto('OH! PUNTO A TE', VERDE, pos); L.suono('colpo'); L.vibra(40); }
      else if (esito === 'lui') { s.lui++; L.fumetto('OH! PUNTO A LUI', ROSSO, pos); L.suono('errore'); L.vibra([80, 50, 80]); }
      else { L.fumetto('DOPPIO', GIALLO, pos); L.suono('parata'); L.vibra([40, 40, 40]); }
      L.evento('assalto', { av: s.i, esito: esito, tu: s.tu, lui: s.lui });
      if (s.b) { L.togliBersaglio(s.b); s.b = null; }
      if (s.a) { L.togliAttacco(s.a); s.a = null; }
      s.n++; s.fase = 'alt'; s.pausa = 1.9; s.stato = 'guardia';
      combattimento.guardia(L, false);
      combattimento.scrivi(L, esito === 'doppio' ? 'ALT! Doppio: nessun punto' : 'ALT!');
    },
    dopoAlt: function (L, now) {
      if (s.n < 3 || s.tu === s.lui) return combattimento.via(L, now);
      if (s.tu > s.lui) {
        if (s.i + 1 >= AVVERSARI.length) {
          progresso = 0;
          return L.esito(['HAI VINTO IL TORNEO', 'Battuti tutti e ' + AVVERSARI.length], { vinti: AVVERSARI.length, tutti: 1 });
        }
        progresso = s.i + 1;
        L.fumetto('VITTORIA ' + s.tu + ' – ' + s.lui, VERDE); L.suono('fine');
        return combattimento.presenta(L, s.i + 1);
      }
      progresso = s.i;
      L.esito(['Sconfitto da ' + s.av.nome + ' ' + s.tu + ' – ' + s.lui, 'Avversari battuti: ' + s.i], { vinti: s.i, tutti: 0 });
    },
    /* dove la tua lama entra nel suo corpo: 'OH' | 'IH' | null. Conta solo
       l'ingresso, e solo con un colpo deciso. */
    zona: function (L) {
      var H = L.H, z = s.z0, t = null, dentro = false, m = 0.07;
      function seg(ax, ay, bx, by, r) {
        zA.set(ax, ay, z); zB.set(bx, by, z);
        var d = L.distSegSeg(L.bm, L.b1, zA, zB);
        if (d < r + m) dentro = true;
        return d < r;
      }
      zA.set(0.28, H - 0.50, z + 0.20);                       /* mano e avambraccio */
      var dm = L.distPuntoSeg(zA, L.bm, L.b1);
      if (dm < 0.13 + m) dentro = true;
      if (dm < 0.13) t = 'IH';
      else if (seg(0, H - 0.01, 0, H + 0.01, 0.14) || seg(0, H - 0.75, 0, H - 0.20, 0.21) || seg(0, 0.52, 0, H - 0.80, 0.16)) t = 'OH';
      else if (seg(0, 0.06, 0, 0.50, 0.14)) t = 'IH';          /* sotto il ginocchio */
      if (!dentro) { s.dentro = false; return null; }
      if (!t || s.dentro || !L.lamaOn || L.vel < L.par('minVel')) return null;
      s.dentro = true;
      return t;
    },
    attacca: function (L, now, rapido) {
      var av = s.av, def = TEC[aCaso(TUTTE)], dur = av.atk * (rapido || 1);
      s.finta = !rapido && Math.random() < av.finta ? { def: TEC[aCaso(TUTTE)], quando: now + dur * 0.62 } : null;
      if (av.doppia) { do { s.secondo = TEC[aCaso(TUTTE)]; } while (s.secondo === def); } else s.secondo = null;
      s.a = L.attacco(def, dur, !!av.guida, now, { colore: av.lama, doppia: av.doppia });
      s.stato = 'attacca'; s.risposta = false;
      combattimento.scrivi(L, 'Attacca: para!');
    },
    apri: function (L, now, risposta) {
      s.b = L.bersaglio(TEC[aCaso(TUTTE)], { testo: risposta ? 'RISPONDI' : 'APERTO' });
      s.scade = now + s.av.apre * (risposta ? 1.15 : 1);
      s.stato = 'apre';
      combattimento.scrivi(L, risposta ? 'Parata! Rispondi' : 'Si apre: colpisci!');
    },
    aggiorna: function (L, dt, now) {
      if (s.fase === 'scelta') return;
      if (s.fase !== 'duello') {
        s.pausa -= dt;
        if (s.pausa <= 0) { if (s.fase === 'intro') combattimento.via(L, now); else combattimento.dopoAlt(L, now); }
        return;
      }
      var av = s.av, e;
      s.g1.visible = !s.a; if (s.g2) s.g2.visible = !s.a;

      /* --- i tuoi colpi --- */
      var z = now - s.tVia > 400 ? combattimento.zona(L) : null;
      if (s.b) {
        var r = L.provaColpo(s.b);
        if (r && r.ok) return combattimento.alt(L, 'tu', s.b.pos);
        if (r) L.fumetto(r.motivo, ROSSO, s.b.pos);
        if (now > s.scade) { L.togliBersaglio(s.b); s.b = null; s.stato = 'guardia'; s.attesa = av.gap[0] * 0.6; combattimento.scrivi(L, 'Si e\' richiuso'); }
      }
      if (z === 'IH' && s.stato !== 'fuori') {
        /* non letale: lui toglie la lama dal centro per un tempo */
        if (s.a) { L.togliAttacco(s.a); s.a = null; }
        s.finta = null; s.secondo = null;
        s.stato = 'fuori'; s.fuoriFino = now + 1300;
        combattimento.guardia(L, true);
        L.fumetto('IH: VANTAGGIO', GIALLO, L.b1); L.suono('tocco');
        combattimento.scrivi(L, 'IH: ha la lama fuori');
      } else if (z === 'OH') {
        if (s.b || s.stato === 'fuori') return combattimento.alt(L, 'tu', L.b1);
        if (s.stato === 'attacca' && s.a) {
          /* colpo nel suo tempo di carica = tuo; col suo colpo gia' partito = doppio */
          return combattimento.alt(L, (now - s.a.t0) / s.a.dur < 0.6 ? 'tu' : 'doppio', L.b1);
        }
        if (Math.random() < av.para) {
          gM.set(0.28, L.H - 0.50, s.z0 + 0.20); L.stendi(s.g1, gM, L.b1);       /* la sua lama va sulla tua */
          L.fumetto('PARATO', ROSSO, L.b1); L.suono('parata');
          s.risposta = true; s.attesa = 0.22;
          combattimento.scrivi(L, 'Ha parato: attento!');
        } else return combattimento.alt(L, 'tu', L.b1);
      }

      /* --- i suoi --- */
      if (s.a) {
        if (s.finta && now >= s.finta.quando) {
          var d2 = s.finta.def, resto = av.atk * 0.62;
          L.togliAttacco(s.a); s.finta = null;
          L.fumetto('FINTA', GIALLO, L.b1);
          s.a = L.attacco(d2, resto, false, now, { colore: av.lama, doppia: av.doppia });
          return;
        }
        e = L.avanzaAttacco(s.a, now);
        if (!e) return;
        if (e === 'colpito') return combattimento.alt(L, 'lui', s.a.B);
        L.fumetto('PARATA', VERDE, s.a.B); L.suono('parata'); L.vibra(25);
        L.togliAttacco(s.a); s.a = null;
        if (s.secondo) {
          /* doppia lama: l'altra estremita' arriva subito su un'altra linea */
          var sec = s.secondo; s.secondo = null;
          s.a = L.attacco(sec, av.atk * 0.58, false, now, { colore: av.lama, doppia: true });
          combattimento.scrivi(L, 'Seconda lama!');
        } else if (Math.random() < av.radd) { combattimento.attacca(L, now, 0.7); combattimento.scrivi(L, 'Raddoppia!'); }
        else { combattimento.guardia(L, false); combattimento.apri(L, now, true); }
        return;
      }
      if (s.stato === 'fuori') {
        if (now > s.fuoriFino) { s.stato = 'guardia'; s.attesa = 0.5; combattimento.guardia(L, false); combattimento.scrivi(L, 'Torna in guardia'); }
        return;
      }
      if (s.stato !== 'guardia') return;
      s.attesa -= dt;
      if (s.attesa > 0) return;
      combattimento.guardia(L, false);
      if (s.risposta) combattimento.attacca(L, now, 0.75);
      else if (Math.random() < av.pApre) combattimento.apri(L, now, false);
      else combattimento.attacca(L, now);
      s.attesa = av.gap[0] + Math.random() * (av.gap[1] - av.gap[0]);
    },
    fine: function () { s = null; }
  };

  return [attacchi, parate, legature, rin, tempo, assalto, combattimento];
};

VT.LudoTecniche = TEC;
})();
