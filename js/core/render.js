/* ==========================================================================
   render.js - disegno: stereo con scissor, correzione delle lenti opzionale,
   risoluzione adattiva. Stessa tecnica di vr3dtrainer_web, ridotta all'osso.
   ========================================================================== */
(function () {
'use strict';
var VT = window.VT = window.VT || {};

function Render(canvas, sc, opz) {
  opz = opz || {};
  var R = this;
  var renderer = R.renderer = new THREE.WebGLRenderer({
    canvas: canvas, alpha: false, stencil: false, powerPreference: 'high-performance',
    /* sui telefoni ad alta densita' l'antialias costa molto e si vede poco */
    antialias: opz.antialias !== undefined ? opz.antialias : (window.devicePixelRatio || 1) < 2
  });
  renderer.autoClear = false;
  R.maxAniso = renderer.capabilities.getMaxAnisotropy();
  R.W = 1; R.H = 1; R.fps = 0; R.pr = 1;
  R.mono = !!opz.mono;             /* true = un'immagine sola anche se la vista chiede lo stereo */

  var vista = null, risDin = 0;

  function pixelRatio() {
    var max = vista ? vista.prMax : 1.5;
    var r = Math.min(window.devicePixelRatio || 1, max);
    if (risDin && vista && vista.adaptive === 1) r = Math.min(r, risDin);
    return r;
  }

  R.vista = function (v) {
    vista = v;
    var stereo = v.stereo === 1 && !R.mono;
    var vw = stereo ? R.W / 2 : R.W, vh = R.H || 1;
    [sc.camL, sc.camR, sc.camC].forEach(function (cam) {
      cam.fov = v.fov; cam.aspect = vw / vh; cam.updateProjectionMatrix();
    });
    sc.camL.position.set(-v.ipd / 2, 0, 0);
    sc.camR.position.set(v.ipd / 2, 0, 0);
    if (stereo && v.shift !== 0) {
      var ndc = v.shift / vw;
      sc.camL.projectionMatrix.elements[8] += ndc;
      sc.camR.projectionMatrix.elements[8] -= ndc;
    }
    R.pr = pixelRatio();
    renderer.setPixelRatio(R.pr);
    renderer.setSize(R.W, R.H, false);
  };

  R.ridimensiona = function (W, H) {
    R.W = Math.max(1, W); R.H = Math.max(1, H);
    if (vista) R.vista(vista);
  };

  /* --- correzione delle lenti (barile) ------------------------------------ */
  var rt = null, quadScene = null, quadCam = null, quadMat = null;
  function initBarile() {
    quadScene = new THREE.Scene();
    quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    quadMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, stereo: { value: 1 }, aspetto: { value: 1 },
                  k: { value: new THREE.Vector2(0.22, 0.24) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader:
        'uniform sampler2D tDiffuse; uniform float stereo; uniform float aspetto; uniform vec2 k; varying vec2 vUv;' +
        'void main(){' +
        '  float meta = stereo > 0.5 ? 0.5 : 1.0;' +
        '  float idx  = (stereo > 0.5 && vUv.x > 0.5) ? 1.0 : 0.0;' +
        '  vec2 c = vec2((vUv.x - idx * 0.5) / meta, vUv.y);' +
        '  vec2 p = (c - 0.5) * 2.0; p.x *= aspetto;' +
        '  float r2 = dot(p, p);' +
        '  vec2 q = p * (1.0 + k.x * r2 + k.y * r2 * r2); q.x /= aspetto;' +
        '  vec2 s = q * 0.5 + 0.5;' +
        '  if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) { gl_FragColor = vec4(0.0,0.0,0.0,1.0); return; }' +
        '  gl_FragColor = texture2D(tDiffuse, vec2(s.x * meta + idx * 0.5, s.y));' +
        '}',
      depthTest: false, depthWrite: false
    });
    quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat));
  }

  function occhi(stereo) {
    var W = R.W, H = R.H;
    renderer.clear(true, true, true);
    if (!stereo) {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.render(sc.scene, sc.camC);
      return;
    }
    var meta = W / 2;
    renderer.setScissorTest(true);
    for (var i = 0; i < 2; i++) {
      var cam = (i === 0) === (vista.swap !== 1) ? sc.camL : sc.camR;
      renderer.setViewport(i * meta, 0, meta, H);
      renderer.setScissor(i * meta, 0, meta, H);
      renderer.render(sc.scene, cam);
    }
    renderer.setScissorTest(false);
  }

  /* camLibera: una camera qualunque (viste della regia). Senza, si disegna
     dagli occhi del giocatore, in stereo se la vista lo chiede. */
  R.disegna = function (camLibera) {
    if (camLibera) {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, R.W, R.H);
      renderer.clear(true, true, true);
      renderer.render(sc.scene, camLibera);
      return;
    }
    var stereo = vista.stereo === 1 && !R.mono;
    if (vista.barrel !== 1 || R.mono) {
      renderer.setRenderTarget(null);
      occhi(stereo);
      return;
    }
    if (!quadScene) initBarile();
    var w = Math.max(1, Math.floor(R.W * R.pr)), h = Math.max(1, Math.floor(R.H * R.pr));
    if (!rt) rt = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    else if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    renderer.setRenderTarget(rt);
    occhi(stereo);
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, R.W, R.H);
    quadMat.uniforms.tDiffuse.value = rt.texture;
    quadMat.uniforms.stereo.value = stereo ? 1 : 0;
    quadMat.uniforms.aspetto.value = (stereo ? R.W / 2 : R.W) / (R.H || 1);
    quadMat.uniforms.k.value.set(vista.k1, vista.k2);
    renderer.clear(true, true, true);
    renderer.render(quadScene, quadCam);
  };

  /* Un riquadro sopra l'immagine gia' disegnata (la vista dagli occhi del
     giocatore dentro la vista esterna della regia). Coordinate in pixel CSS,
     origine in basso a sinistra. */
  R.riquadro = function (cam, x, y, w, h) {
    renderer.setScissorTest(true);
    renderer.setViewport(x, y, w, h);
    renderer.setScissor(x, y, w, h);
    renderer.clear(true, true, true);
    renderer.render(sc.scene, cam);
    renderer.setScissorTest(false);
  };

  /* --- risoluzione adattiva ------------------------------------------------
     Finestre di 1 s: due finestre sotto fpsMin -> un gradino in meno; cinque
     finestre sopra fpsMin*1.3 -> un gradino in piu'. Se una risalita riporta
     sotto soglia, quel gradino resta il tetto per un minuto (niente altalena).
     Un cambio rialloca il buffer: al massimo uno ogni 2 s. */
  var ris = { t0: 0, n: 0, lenti: 0, veloci: 0, tCambio: 0, tetto: 0, tettoFino: 0, salita: 0 };
  R.adatta = function (nowMs) {
    if (!ris.t0) { ris.t0 = nowMs; ris.n = 0; return; }
    ris.n++;
    var el = nowMs - ris.t0;
    if (el < 1000) return;
    R.fps = ris.n * 1000 / el;
    ris.t0 = nowMs; ris.n = 0;
    if (!vista || vista.adaptive !== 1 || nowMs - ris.tCambio < 2000) return;

    var cap = Math.min(window.devicePixelRatio || 1, vista.prMax), min = Math.min(vista.prMin, cap);
    var ora = pixelRatio(), nuova = 0;
    if (R.fps < vista.fpsMin) {
      ris.veloci = 0;
      if (++ris.lenti >= 2 && ora > min + 0.001) {
        nuova = Math.max(min, ora - 0.125);
        if (ris.salita && nowMs - ris.salita < 60000) { ris.tetto = nuova; ris.tettoFino = nowMs + 60000; }
      }
    } else if (R.fps > vista.fpsMin * 1.3) {
      ris.lenti = 0;
      var tetto = (ris.tetto && nowMs < ris.tettoFino) ? Math.min(cap, ris.tetto) : cap;
      if (++ris.veloci >= 5 && ora < tetto - 0.001) { nuova = Math.min(tetto, ora + 0.125); ris.salita = nowMs; }
    } else { ris.lenti = 0; ris.veloci = 0; }

    if (nuova) {
      risDin = nuova; ris.tCambio = nowMs; ris.lenti = 0; ris.veloci = 0;
      R.pr = pixelRatio();
      renderer.setPixelRatio(R.pr);
      renderer.setSize(R.W, R.H, false);
    }
  };

  /* Compila shader e carica geometrie PRIMA del primo fotogramma vero: senza,
     il primo fendente (scia) o il primo oggetto aggiunto costano uno scatto. */
  R.preriscalda = function () {
    var stato = [], rtp = new THREE.WebGLRenderTarget(16, 16);
    sc.scene.traverse(function (o) { stato.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
    try {
      renderer.setRenderTarget(rtp);
      renderer.clear(true, true, true);
      renderer.render(sc.scene, sc.camC);
    } catch (e) { console.warn('[RENDER] preriscalda: ' + ((e && e.message) || e)); }
    stato.forEach(function (s) { s[0].visible = s[1]; s[0].frustumCulled = s[2]; });
    renderer.setRenderTarget(null);
    rtp.dispose();
  };
}

VT.Render = Render;
})();
