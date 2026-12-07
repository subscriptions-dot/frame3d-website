import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { initOrbit } from './orbit-hero.js?v=20261207104437';

const F = window.F3D, reduce = F.reduce;
const $ = s => document.querySelector(s);
const clamp01 = v => Math.min(1, Math.max(0, v));
const seg = (p, a, b) => clamp01((p - a) / (b - a));
const ease = t => 1 - Math.pow(1 - t, 3);
const easeIO = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const rnd = (a, b) => a + Math.random() * (b - a);
gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });   // the phone address bar showing/hiding must not re-measure the page mid-scroll

/* ---------------- smooth scroll ---------------- */
let lenis = null;
const touchDev = !matchMedia('(hover: hover)').matches;
// Touch screens always get the controlled scroll (even with reduce-motion on): otherwise the phone's own fling throws the page to the end in one swipe.
if (window.Lenis && (!reduce || touchDev)){
  lenis = new Lenis({ lerp: .09, smoothWheel: true, wheelMultiplier: 1, touchMultiplier: .91, syncTouch: true, syncTouchLerp: .07, touchInertiaMultiplier: 7.8 });   // touch too: page and 3D move in the same frame   // speed follows the wheel, no fixed duration
  lenis.on('scroll', e => { F.vel = e.velocity * 60; F.velT = performance.now(); ScrollTrigger.update(); });
  gsap.ticker.add(t => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  F.lenis = lenis;   // never stopped: the page scrolls while the 3D still loads
}
const BUILD = '20261207104437';
// A heading that waits for its reveal must never stay hidden: a jump (anchor, hash, fast scroll) can skip
// the trigger, so anything already at or above 88% of the screen is shown.
function revealCheck(){ document.querySelectorAll('.rl:not(.in)').forEach(el => { if (el.getBoundingClientRect().top < innerHeight * .88) el.classList.add('in'); }); }
const scrollToEl = (t, dur = 1.6) => lenis ? lenis.scrollTo(t, { duration: dur, easing: easeIO }) : (typeof t === 'number' ? scrollTo(0, t) : t.scrollIntoView());
document.querySelectorAll('a[href^="#"]').forEach(a => a.addEventListener('click', e => { const t = document.querySelector(a.getAttribute('href')); if (t){ e.preventDefault(); scrollToEl(t); } }));

let lastY = 0; const hdr = $('#hdr');
ScrollTrigger.create({ start: 0, end: 'max', onUpdate: self => { const y = self.scroll(); hdr.classList.toggle('hide', y > 160 && y > lastY && !document.body.classList.contains('menu-open')); hdr.classList.toggle('solid', $('#top').getBoundingClientRect().bottom < 90); lastY = y; } });   // frosted once past the dark banner

/* ---------------- renderer + views ---------------- */
const canvas = $('#gl');
const mobile = !matchMedia('(hover: hover)').matches || innerWidth < 720;
const LITE = !!(window.F3D && F3D.lite), small = mobile || LITE;   // LITE: headsets, see the page script
// Which path this browser takes (Frame3D on Quest reports a 'Mobile VR' Gecko view, ~856 CSS px wide, so it
// normally lands on the phone path: pixel ratio 1, no SMAA/grain, quarter bloom, no tunnel mirrors).
F.tier = { mobile, small, lite: LITE, hover: matchMedia('(hover: hover)').matches, fine: matchMedia('(pointer: fine)').matches, dpr: devicePixelRatio, w: innerWidth, h: innerHeight, ua: navigator.userAgent };
console.info('[f3d] tier', JSON.stringify(F.tier));
let PR = Math.min(devicePixelRatio, small ? 1 : 1.5);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(PR); renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;

const GROUND_LIGHT = '#EEF1F5', GROUND_DARK = '#05060B', themeGround = () => document.documentElement.classList.contains('dark') ? GROUND_DARK : GROUND_LIGHT;
const GROUND = new THREE.Color(themeGround()), NIGHT = new THREE.Color('#05060B'), clearCol = GROUND.clone();
addEventListener('f3d-theme', () => GROUND.set(themeGround()));   // the switch in the header
const views = [];
function addView(el, scene, camera, update, opts = {}){ const v = { el, scene, camera, update, rect: null, visible: false, ready: true, ...opts }; views.push(v); return v; }
class ViewsPass extends Pass {
  constructor(){ super(); this.needsSwap = false; }
  render(r, writeBuffer, readBuffer){
    r.setRenderTarget(readBuffer); r.setClearColor(clearCol, 1); r.clear();
    const H = innerHeight, ac = r.autoClear; r.autoClear = false;   // views share one buffer: never wipe it per view
    for (const v of views){
      if (!v.on) continue;
      const b = v.rect, x = b.left * PR, y = (H - b.bottom) * PR, w = b.width * PR, h = b.height * PR;
      const cx = Math.max(0, x), cy = Math.max(0, y), cw = Math.min(readBuffer.width, x + w) - cx, ch = Math.min(readBuffer.height, y + h) - cy;
      if (cw <= 0 || ch <= 0) continue;
      readBuffer.viewport.set(x, y, w, h); readBuffer.scissor.set(cx, cy, cw, ch); readBuffer.scissorTest = true; r.setRenderTarget(readBuffer);
      if (v.uRect) v.uRect.value.set(x, y, w, h);
      r.clearDepth();
      r.render(v.scene, v.camera);
      if (v.after){ r.clearDepth(); r.render(v.after, v.camera); }
    }
    readBuffer.viewport.set(0, 0, readBuffer.width, readBuffer.height); readBuffer.scissor.set(0, 0, readBuffer.width, readBuffer.height); readBuffer.scissorTest = false;
    r.autoClear = ac;
  }
}
const composer = new EffectComposer(renderer);
composer.setPixelRatio(PR); composer.setSize(innerWidth, innerHeight);
composer.addPass(new ViewsPass());
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), .45, .5, 1.0);
composer.addPass(bloom);
const ca = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uAmt: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uAmt; varying vec2 vUv;
    void main(){ vec2 d = (vUv - .5); float k = uAmt * dot(d, d) * 4.;
      vec2 a = clamp(vUv + d * k, .002, .998), b = clamp(vUv - d * k, .002, .998);   // never pull colour from past the edge
      gl_FragColor = vec4(texture2D(tDiffuse, a).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, b).b, 1.); }` });
ca.enabled = false; composer.addPass(ca);
composer.addPass(new OutputPass());
const smaa = small ? null : new SMAAPass(innerWidth * PR, innerHeight * PR); if (smaa) composer.addPass(smaa);
const grain = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAmt: { value: .04 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uAmt; varying vec2 vUv;
    float h(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    void main(){ vec4 c = texture2D(tDiffuse, vUv); float n = h(gl_FragCoord.xy + fract(uTime) * 97.) - .5;
      float l = dot(c.rgb, vec3(.299,.587,.114)); c.rgb += n * uAmt * (1. - l * .6) + (h(gl_FragCoord.yx * 1.7) - .5) / 255.; gl_FragColor = c; }`
});
composer.addPass(grain);
// Phones: no film grain (invisible at that size, a full-screen pass every frame) and a quarter-size bloom.
const BLOOM_DIV = small ? 4 : 2;
if (small){ grain.enabled = false; bloom.setSize(innerWidth / BLOOM_DIV, innerHeight / BLOOM_DIV); }

/* ---------------- loading ---------------- */
const manager = new THREE.LoadingManager();
const WARP = window.F3D_WARP; let shown = 0, target = 0;
manager.onProgress = (u, done, total) => { target = done / total; };
const loTick = () => { const o = window.F3D_ORBIT; if (o && !finished) target = .12 + .88 * o.progress(); shown += (target - shown) * .12; WARP && WARP.tick(shown); };
gsap.ticker.add(loTick);
let finished = false;
// Shader warm-up, one scene per idle slot after the page is up (it used to block the loader for seconds on phones).
const idle = f => window.requestIdleCallback ? requestIdleCallback(f, { timeout: 500 }) : setTimeout(f, 60);
// Timing of every heavy one-off job (main-thread time), also as performance.measure('f3d:…') entries for the
// profiler. F3D.perfSummary() lists them; long jobs also mark the frames around them as "busy" for adapt().
const PERF = F.perfLog = [];
// the section under the middle of the screen, for the logs (Frame3D's problem report keeps page console lines)
const secNow = () => { const y = innerHeight / 2; for (const el of document.querySelectorAll('main > section, footer')){ const r = el.getBoundingClientRect(); if (r.top <= y && r.bottom >= y) return el.id || el.className.split(' ')[0]; } return '?'; };
// every 5 s while the page is visible: section, frame times, long frames, draw calls and GPU objects
{ let fr = [], last = performance.now();
  const tick = n => { fr.push(n - last); last = n; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  setInterval(() => { if (document.hidden || !fr.length){ fr = []; return; } const s = [...fr].sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor(s.length * p))];
    const i = renderer.info;
    console.info(`[f3d] perf ${secNow()} fps ${(1000 / (s.reduce((a, b) => a + b, 0) / s.length)).toFixed(0)} p50 ${q(.5).toFixed(0)} p95 ${q(.95).toFixed(0)} max ${s[s.length - 1].toFixed(0)} ms long ${s.filter(x => x > 25).length}/${s.length} calls ${i.render.calls} tex ${i.memory.textures} geo ${i.memory.geometries} pr ${PR}`);
    fr = []; }, 5000); }
function pm(name, fn){ const t0 = performance.now(); try { return fn(); } finally { const d = performance.now() - t0; PERF.push({ name, ms: +d.toFixed(1), at: Math.round(t0) });
  if (d > 30) F.busyUntil = performance.now() + 1000; if (d > 16) console.info(`[f3d] job ${name} ${d.toFixed(0)} ms in ${secNow()}`); try { performance.measure('f3d:' + name, { start: t0, duration: d }); } catch (e){} } }
const pmAsync = (name, t0) => { const d = performance.now() - t0; PERF.push({ name, ms: +d.toFixed(1), at: Math.round(t0), async: true }); try { performance.measure('f3d:' + name, { start: t0, duration: d }); } catch (e){} };
F.perfSummary = () => { const res = performance.getEntriesByType('resource').filter(r => /gltf|\.webp|\.avif/.test(r.name)).map(r => ({ name: 'download:' + r.name.split('/').pop().split('?')[0], ms: Math.round(r.duration), at: Math.round(r.startTime) }));
  return [...res, ...PERF].sort((a, b) => a.at - b.at); };
// Heavy one-off work (model parse, shader compile, big picture upload) blocks a frame for a long time on a
// headset: Quest has no parallel shader compile. It used to start when the monitor came within 2.5 screens,
// which is exactly while the last two feature cards and the numbers scroll in, so Quest stuttered there.
// Now it waits until the page has stood still for a moment; `force` runs it anyway once its section is close.
let lastScroll = 0; addEventListener('scroll', () => lastScroll = performance.now(), { passive: true });
const stillFor = ms => performance.now() - Math.max(lastScroll, F.velT || 0) > ms;
function whenStill(fn, force){ const go = () => (stillFor(450) || (force && force())) ? fn() : setTimeout(() => idle(go), 150); idle(go); }
const nearEl = (sel, screens) => () => { const e = $(sel); return !!e && e.getBoundingClientRect().top < innerHeight * screens; };
function warmLater(){
  const jobs = [() => pm('compile:post-chain', () => { ca.enabled = true; composer.render(0); ca.enabled = false; idleDrawn = false; }),   // the dive's lens pass, built before you get there
    () => { try { pm('render:tunnel-first', () => renderTunnel(screenRT)); } catch (e){ console.warn(e); } }, () => warm(tunScene, tunCam, 'tunnel'), () => warm(tunLogo, tunCam, 'tunnel-mark')];
  views.forEach((v, i) => { jobs.push(() => warm(v.scene, v.camera, v.name || 'view' + i, small && !!v.flat)); if (v.after) jobs.push(() => warm(v.after, v.camera, (v.name || 'view' + i) + '-after')); });
  if (PAR && ca.fsQuad && ca.fsQuad._mesh) jobs.unshift(() => { const prev = renderer.getRenderTarget(); renderer.setRenderTarget(warmRT); const p = renderer.compileAsync(ca.fsQuad._mesh, tunCam); renderer.setRenderTarget(prev); return p; });   // the lens pass's shader, built off-thread before its first use
  // one job, then a short breather: never several heavy jobs in a row while the hero is animating
  const next = () => { const j = jobs.shift(); if (!j) return; Promise.resolve(j()).catch(e => console.warn(e)).then(() => setTimeout(() => idle(next), 120)); };
  idle(next);
}
function finishLoader(){
  if (finished) return; finished = true; target = 1;
  setTimeout(() => requestAnimationFrame(() => {
    gsap.ticker.remove(loTick); WARP && WARP.tick(1);
    document.documentElement.classList.remove('no-3d'); const ld = $('#loader'); if (ld) WARP ? WARP.finish(() => ld.classList.add('done')) : ld.classList.add('done');
    let hashEl = null; try { hashEl = location.hash.length > 1 && document.querySelector(location.hash); } catch (e){}
    if (hashEl) setTimeout(() => { lenis ? lenis.scrollTo(hashEl, { immediate: true, force: true }) : hashEl.scrollIntoView(); revealCheck(); }, 80);
    // the galaxy grows out of the warp: space first, then the mark, then the rings
    orbit.stage = { bg: [.2, 1.4], mark: [.35, 1.6], orbit: [.55, 1.9], markFrom: .25 };
    setTimeout(() => orbit.start(), WARP ? 250 : 60);
    // the two heavy models (and the big deferred pictures) load only when the monitor section gets
    // close, on every device: nothing heavy competes with the first screen. Desktop starts further ahead.
    // An IntersectionObserver, not a ScrollTrigger: a trigger created this late and killing itself broke
    // ScrollTrigger on fast jumps.
    // the monitor, tunnel pictures and Quest model load in the first still moment after the banner intro (a
    // reader at the top), or at the latest when the monitor comes within 2.5 screens
    let heavy = false; const startHeavy = () => { if (heavy) return; heavy = true; io.disconnect(); loadShatter(); loadDeferred(); };
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) startHeavy(); }, { rootMargin: mobile ? '150% 0px 150% 0px' : '250% 0px 250% 0px' });
    io.observe($('#dive-stage'));
    setTimeout(() => whenStill(startHeavy), 4500);   // after warmLater has had its turn
    setTimeout(() => { const l = $('#loader'); l && l.remove(); }, 2200);
    ScrollTrigger.refresh();
    setTimeout(warmLater, 1600);   // after the banner intro has started
  }), 220);   // the count runs up to 100 first
}
// The loader lifts when the top banner has really drawn its first frame (its picture in, its shaders
// built) and the fonts are in, not before: lifting at the fonts alone left 1-2 s of black under it.
// The count follows those steps. 4.5 s at most, so a slow network never keeps the page shut.
function waitForFirstScreen(){
  const wait = (p, ms) => Promise.race([p, new Promise(r => setTimeout(r, ms))]);
  wait(orbit.ready, 4500).then(finishLoader);   // the text no longer waits for this; only the galaxy does
  setTimeout(finishLoader, 4600);
}
const texLoader = new THREE.TextureLoader(manager), lazyGltf = new GLTFLoader();
// the Quest model is Draco-compressed (1.1 MB -> 0.35 MB); the decoder only downloads when that model loads
lazyGltf.setDRACOLoader(new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.165.0/examples/jsm/libs/draco/gltf/'));
// AV(url): the AVIF copy of a picture when the browser decodes AVIF and one exists (the export fills this in;
// in the inline page it returns the WebP as is). Exposed for the top banner's backdrop.
const AVIF_SET = new Set(["addons", "addons_m", "aur_far", "aurora", "car", "car_far", "car_m", "galaxy", "galaxy_m", "games", "games_m", "home_ui", "home_ui_m", "lounge", "lounge_m", "lounge_tour", "orbit_bg", "reef", "reef_l0", "reef_l0_m", "tour_controller", "tour_vr", "tour_welcome", "tour_windows", "voice", "voice_m"]);
// one tiny AVIF decode tells whether this browser shows AVIF (0.3 s at most, else WebP)
const AV_OK = AVIF_SET.size > 0 && await new Promise(r => { const i = new Image(); i.onload = () => r(i.width > 0); i.onerror = () => r(false); setTimeout(() => r(false), 300); i.src = 'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAAZAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAAIAAAACAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAAhbWRhdAoJAAAAARfjV8gCMgwQANwA88eeEAAQkKA='; });
const AV = u => { if (!AV_OK) return u; const m = /([^/?]+)\.webp(\?.*)?$/.exec(u); return m && AVIF_SET.has(m[1]) ? u.replace(/\.webp(\?.*)?$/, '.avif') : u; };
window.F3D_AV = AV;
const tex = url => { const t = texLoader.load(AV(url)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
// A texture whose picture is fetched later (loadDeferred): the material and its shader exist from the start, the image fills in.
const deferred = [], imgLoader = new THREE.ImageLoader();
const texLater = url => { const t = new THREE.Texture(); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; deferred.push([t, AV(url)]); return t; };
// each picture is decoded off the main thread where the browser can, then uploaded on its own in a still moment
function loadDeferred(){ deferred.splice(0).forEach(([t, u]) => imgLoader.load(u, img => { const tD = performance.now(), put = () => { pmAsync('decode:tunnel-pic', tD); t.image = img; t.needsUpdate = true; whenStill(() => pm('upload:tunnel-pic', () => renderer.initTexture(t)), nearEl('#dive-stage', 1.3)); };
  img.decode ? img.decode().then(put, put) : put(); })); }
const pmrem = new THREE.PMREMGenerator(renderer);
// Upload every texture and shader of a scene once, off screen, so the first time a section scrolls in it does not stall.
const warmRT = new THREE.WebGLRenderTarget(64, 64);
// Chrome and Safari on a computer build shaders off the page's thread when asked through compileAsync. Quest's browser can't.
const PAR = renderer.extensions.has('KHR_parallel_shader_compile');
function warm(scene, cam, name = 'scene', toScreen = false){   // toScreen: drawn straight to the canvas (flat views in the small tier)
  try {
    pm('upload:' + name, () => scene.traverse(o => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      ms.forEach(m => { for (const k in m){ const v = m[k]; if (v && v.isTexture) renderer.initTexture(v); }
        if (m.uniforms) for (const k in m.uniforms){ const v = m.uniforms[k].value; if (v && v.isTexture) renderer.initTexture(v); } }); }));
    // compile() skips hidden objects, so show everything for a moment (shards, light core, web) and put it back
    const hid = []; scene.traverse(o => { if (!o.visible){ hid.push(o); o.visible = true; } });
    const first = () => pm('first-frame:' + name, () => { hid.forEach(o => o.visible = true); const prev = renderer.getRenderTarget(); renderer.setRenderTarget(warmRT); renderer.render(scene, cam); renderer.setRenderTarget(prev); hid.forEach(o => o.visible = false); });
    if (PAR){   // the GPU driver builds the shaders on its own threads; the page keeps animating meanwhile
      const t0 = performance.now(); let p; pm('compile-start:' + name, () => { const prev = renderer.getRenderTarget(); renderer.setRenderTarget(toScreen ? null : warmRT); p = renderer.compileAsync(scene, cam); renderer.setRenderTarget(prev); }); hid.forEach(o => o.visible = false);
      return p.then(() => new Promise(r => idle(() => { pmAsync('compile:' + name, t0); try { first(); } catch (e){ console.warn(e); } r(); })));
    }
    pm('compile:' + name, () => { const prev = renderer.getRenderTarget(); renderer.setRenderTarget(toScreen ? null : warmRT); renderer.compile(scene, cam); renderer.setRenderTarget(prev); });   // the variant drawn into a target, as the composer does. Quest: no parallel compile, this blocks; whenStill picks the moment
    hid.forEach(o => o.visible = false); first();
  } catch (e){ console.warn(e); }
  return Promise.resolve();
}
const envTex = pm('envmap', () => pmrem.fromScene(new RoomEnvironment(renderer), .04).texture);

function gradMat(c0, c1, opts = {}){
  const m = new THREE.MeshPhysicalMaterial({ roughness: opts.rough ?? .18, metalness: 0, clearcoat: 1, clearcoatRoughness: .04, envMapIntensity: 1.1, iridescence: .15, iridescenceIOR: 1.3 });
  m.onBeforeCompile = s => {
    s.uniforms.c0 = { value: new THREE.Color(c0) }; s.uniforms.c1 = { value: new THREE.Color(c1) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP; uniform vec3 c0, c1;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( mix(c0, c1, clamp((vOP.x - vOP.y) * ${(opts.k ?? .35).toFixed(2)} + .5, 0., 1.)), opacity );`);
  };
  return m;
}
function fitCam(cam, rect, baseFov){
  const a = rect.width / rect.height, base = 16 / 9; cam.aspect = a;
  cam.fov = a < base ? THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(baseFov) / 2) * base / a)) : baseFov;
  cam.updateProjectionMatrix();
}
const QUAD = new THREE.PlaneGeometry(2, 2);
function backdrop(uRect, radius, c0, c1){
  const m = new THREE.ShaderMaterial({
    uniforms: { uRect, uR: { value: radius * PR, r: radius }, c0: { value: new THREE.Color(c0) }, c1: { value: new THREE.Color(c1) } },
    depthWrite: false, depthTest: false, transparent: false,   // opaque so it draws first, under the objects
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, .999, 1.); }',
    fragmentShader: `uniform vec4 uRect; uniform float uR; uniform vec3 c0, c1; varying vec2 vUv;
      void main(){ vec2 p = gl_FragCoord.xy - (uRect.xy + uRect.zw * .5); vec2 q = abs(p) - uRect.zw * .5 + uR;
        float sd = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - uR;
        vec3 c = mix(c1, c0, smoothstep(0., 1.2, 1. - length((vUv - vec2(.5, .62)) * vec2(1., 1.3))));
        if (sd > .5) discard; gl_FragColor = vec4(c, 1.); }`
  });
  const mesh = new THREE.Mesh(QUAD, m); mesh.frustumCulled = false; mesh.renderOrder = -10; return mesh;
}

/* ================= HERO: the orbit band runs its own renderer (js/orbit-hero.js) ================= */
const rr = (s, w, h, r) => { s.moveTo(-w / 2 + r, -h / 2); s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r); s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r); s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2); return s; };
const roundAlpha = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 288; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 512, 288); g.fillStyle = '#fff'; g.beginPath(); g.roundRect(0, 0, 512, 288, 18); g.fill(); const t = new THREE.CanvasTexture(c); return t; })();
const ltex = url => { const t = tex(url); t.generateMipmaps = true; return t; };
function rrGeo(w, h, r){ const g = new THREE.ShapeGeometry(rr(new THREE.Shape(), w, h, r), 8); const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + .5, p.getY(i) / h + .5); return g; }
function canvasTex(w, h, draw){ const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; const redraw = () => { g.clearRect(0, 0, w, h); draw(g, w, h); t.needsUpdate = true; }; redraw(); document.fonts && document.fonts.ready.then(redraw); return t; }
const orbit = initOrbit($('#top')); window.F3D_ORBIT = orbit;   // debug handle (step frames when the tab is in the background)
waitForFirstScreen();


/* ================= STATEMENT words converge + REEL card bends and grows ================= */
const stWords = [...document.querySelectorAll('#st-h .w')];
const ST_X = innerWidth < 720 ? 14 : 28;   // phones: the words start closer, so the line never looks split apart
stWords.forEach(w => w.style.transform = reduce ? 'none' : `translate3d(${w.dataset.dir * ST_X}vw,0,0)`);
if (!reduce) ScrollTrigger.create({ trigger: '#st-h', start: 'top bottom', end: 'center 55%', scrub: .6, onUpdate: s => {
  const q = 1 - ease(s.progress); stWords.forEach(w => w.style.transform = `translate3d(${w.dataset.dir * q * ST_X}vw,0,0)`);
}});

const lounge = tex(small ? 'assets/images/lounge_m.webp' : 'assets/images/lounge.webp'), aurora = tex(small ? 'assets/images/aurora_m.webp' : 'assets/images/aurora.webp');   // phones: 960 px copies
const reelU = {
  uTex: { value: lounge }, uTex2: { value: aurora }, uMix: { value: 0 }, uAspect: { value: 16 / 9 },
  uBox: { value: new THREE.Vector4(0, 0, 100, 100) }, uView: { value: new THREE.Vector2(innerWidth, innerHeight) },
  uBend: { value: 0 }, uR: { value: 20 }, uZoom: { value: 1.15 }
};
const reelMat = new THREE.ShaderMaterial({
  uniforms: reelU, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: `uniform vec4 uBox; uniform vec2 uView; uniform float uBend; varying vec2 vUv; varying vec2 vPx;
    void main(){ vUv = uv; vec2 p = position.xy;
      vec2 px = uBox.xy + vec2(p.x, -p.y) * uBox.zw;
      float cx = p.x * 2.;
      px.y += uBend * uBox.w * (.22 * (1. - cx * cx) - .12 * cx);
      px.x += uBend * uBox.z * .05 * sin(p.y * 3.14159);
      vPx = vec2(p.x + .5, .5 - p.y) * uBox.zw;
      gl_Position = vec4(px.x / uView.x * 2. - 1., 1. - px.y / uView.y * 2., 0., 1.); }`,
  fragmentShader: `uniform sampler2D uTex, uTex2; uniform float uMix, uAspect, uR, uZoom; uniform vec4 uBox; varying vec2 vUv; varying vec2 vPx;
    vec2 cover(vec2 uv){ float ra = uBox.z / uBox.w; vec2 s = ra > uAspect ? vec2(1., uAspect / ra) : vec2(ra / uAspect, 1.); return (uv - .5) * s / uZoom + .5; }
    void main(){ vec2 uv = cover(vUv);
      vec3 c = mix(texture2D(uTex, uv).rgb, texture2D(uTex2, uv).rgb, uMix);
      vec2 q = abs(vPx - uBox.zw * .5) - uBox.zw * .5 + uR; float sd = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - uR;
      gl_FragColor = vec4(c, clamp(.5 - sd, 0., 1.));
      #include <colorspace_fragment>
    }`
});
const reelScene = new THREE.Scene(); const reelMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 48, 24), reelMat); reelMesh.frustumCulled = false; reelScene.add(reelMesh);
const fullEl = { getBoundingClientRect: () => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight }) };
const reel = { p: 0, s: 0 };
const reelCard = $('#reel-card'), reelTarget = $('#reel-target'), reelUI = $('#reel-ui'), stCopy = $('.st-copy');
const reelView = addView(fullEl, reelScene, new THREE.Camera(), function(t, dt){ this.flat = true; this.name = 'reel';
  this.vis = () => reelMesh.visible;
  reel.s += (reel.p - reel.s) * Math.min(1, dt * 14);
  const a = reelCard.getBoundingClientRect(), b = reelTarget.getBoundingClientRect();
  const e = reduce ? 1 : easeIO(reel.s);
  const L = a.left + (b.left - a.left) * e, T = a.top + (b.top - a.top) * e, W = a.width + (b.width - a.width) * e, H = a.height + (b.height - a.height) * e;
  reelU.uBox.value.set(L + W / 2, T + H / 2, W, H); reelU.uView.value.set(innerWidth, innerHeight);
  reelU.uBend.value = reduce ? 0 : Math.sin(Math.PI * e) * .55;
  reelU.uR.value = 20 + 8 * e; reelU.uZoom.value = 1.15 - .13 * e;
  reelUI.classList.toggle('on', e > .97);
  // phones stack the text under the card: fade it out as the growing card reaches it, so they never overlap
  const cr = stCopy.getBoundingClientRect(), ov = Math.min(T + H, cr.bottom) - Math.max(T, cr.top);
  stCopy.style.opacity = e > .001 && ov > 0 && L < cr.right && L + W > cr.left ? Math.max(0, 1 - ov / 50).toFixed(3) : '';
  reelMesh.visible = T < innerHeight + H * .3 && T + H > -H * .3;
});
ScrollTrigger.create({ trigger: '#reel', start: 'top bottom', end: 'top top', scrub: true, onUpdate: s => reel.p = s.progress });
const SP = { lounge: { mix: 0, desc: 'A calm sunset lounge. Your windows float around you.' }, aurora: { mix: 1, desc: 'A quiet meadow under the northern lights.' } };
let spaceNow = 'lounge';
let swapRot = 0;
function pickSpace(k){ if (k === spaceNow) return; spaceNow = k; swapRot += 180; $('#swap').style.setProperty('--rot', swapRot + 'deg'); reelUI.dataset.space = k; $('#sp-num').textContent = k === 'lounge' ? '01' : '02'; $('#sp-name').textContent = k === 'lounge' ? 'Lounge' : 'Aurora';
  const d = $('#space-desc'); d.classList.add('out'); setTimeout(() => { d.textContent = SP[k].desc; d.classList.remove('out'); }, 380);
  gsap.to(reelU.uMix, { value: SP[k].mix, duration: 1.1, ease: 'power3.inOut' }); $('#w-lounge').setAttribute('aria-pressed', k === 'lounge'); $('#w-aurora').setAttribute('aria-pressed', k === 'aurora'); }
$('#w-lounge').addEventListener('click', () => pickSpace('lounge'));
$('#w-aurora').addEventListener('click', () => pickSpace('aurora'));
$('#swap').addEventListener('click', () => pickSpace(spaceNow === 'lounge' ? 'aurora' : 'lounge'));
// nobody clicks? the space changes by itself every 3.5 s while the card is open; the ring round the button
// and the bar by the counter fill up to show it. A click holds it for 6 s, then it carries on.
{
  const AUTO = 3.5, ring = $('#swap'), bar = $('#sp-bar');
  let tAuto = 0, hold = 0;
  ['#swap', '#w-lounge', '#w-aurora'].forEach(s => $(s).addEventListener('click', () => { tAuto = 0; hold = 6; }));
  gsap.ticker.add((time, dms) => {
    const dt = Math.min(.1, dms / 1000);
    if (!reelUI.classList.contains('on') || reduce){ tAuto = 0; ring.style.setProperty('--t', 0); bar.style.setProperty('--t', 0); return; }
    if (hold > 0){ hold -= dt; ring.style.setProperty('--t', 0); bar.style.setProperty('--t', 0); return; }
    tAuto += dt;
    if (tAuto >= AUTO){ tAuto = 0; pickSpace(spaceNow === 'lounge' ? 'aurora' : 'lounge'); }
    ring.style.setProperty('--t', (tAuto / AUTO).toFixed(3)); bar.style.setProperty('--t', (tAuto / AUTO).toFixed(3));
  });
}

/* ================= DIVE: monitor zoom -> light tunnel with the mark -> the mark breaks the glass ================= */
const dive = { p: 0, s: 0 };
const oof = { mixer: null, dur: 1, root: null };
F.dbg = { oof };
const oofScene = new THREE.Scene(); oofScene.environment = envTex;
const oofCam = new THREE.PerspectiveCamera(30, 16 / 9, .05, 100);
const key = new THREE.DirectionalLight('#ffffff', 1.6); key.position.set(-4, 5, 6); oofScene.add(key);
const rimR = new THREE.PointLight('#7C8CFF', 22, 0, 1.6); rimR.position.set(-4, 1, -2); oofScene.add(rimR);
const rimC = new THREE.PointLight('#4CC9F0', 30, 0, 1.6); rimC.position.set(4, 2, -2); oofScene.add(rimC);
oofScene.add(new THREE.AmbientLight('#ffffff', .35));
// Inside the screen: a glossy corridor in the brand blues, lined with glowing blocks, a soft
// mirror floor, our mark floating ahead. Later it twists into a vortex. Everything streams
// past on the GPU (one uniform per frame), and the same corridor is drawn on the monitor
// and on every broken shard.
const TUN = { L: 96, W: 3.6, H: 2.4, gap: 2.4 };
const tunScene = new THREE.Scene(); tunScene.environment = envTex;
const tunBG = new THREE.Color('#070B26'); tunScene.background = tunBG; tunScene.fog = new THREE.Fog('#070B26', 4, 34);
const tunCam = new THREE.PerspectiveCamera(34, 16 / 9, .05, 90);
const box = new THREE.BoxGeometry(1, 1, 1), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
const STREAM = { uTravel: { value: 0 }, uTwist: { value: 0 }, uL: { value: TUN.L } };
function streamed(mat){
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, STREAM);
    sh.vertexShader = 'uniform float uTravel, uTwist, uL;\n' + sh.vertexShader.replace('#include <project_vertex>', `
      vec4 mvPosition = vec4(transformed, 1.);
      #ifdef USE_INSTANCING
        vec3 ib = instanceMatrix[3].xyz;
        vec3 lo = (instanceMatrix * mvPosition).xyz - ib;
        float zz = mod(ib.z + uTravel, uL) - uL + 4.;
        vec3 wp = vec3(ib.xy, zz) + lo;
        float ang = uTwist * (-(zz + lo.z)) * .045; float cs = cos(ang), sn = sin(ang);   // per vertex: long struts bend with the twist instead of breaking
        wp.xy = mat2(cs, sn, -sn, cs) * wp.xy;
        mvPosition = vec4(wp, 1.);
      #endif
      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;`);
  };
  return mat;
}
const NFR = Math.ceil(TUN.L / TUN.gap);
const beamMat = streamed(new THREE.MeshPhysicalMaterial({ color: '#8C95FF', metalness: .9, roughness: .18, clearcoat: 1, clearcoatRoughness: .05, envMapIntensity: 1.4, transparent: true }));
const beams = new THREE.InstancedMesh(box, beamMat, NFR * 4); beams.frustumCulled = false; tunScene.add(beams);
for (let k = 0; k < NFR; k++){
  [[0, TUN.H / 2, TUN.W + .03, .03], [0, -TUN.H / 2, TUN.W + .03, .03], [-TUN.W / 2, 0, .03, TUN.H], [TUN.W / 2, 0, .03, TUN.H]].forEach(([x, y, sx, sy], j) =>
    beams.setMatrixAt(k * 4 + j, _m.compose(_v.set(x, y, k * TUN.gap), _q.identity(), _s.set(sx, sy, .03))));
}
const rails = new THREE.Group(); tunScene.add(rails);
const railMat = new THREE.MeshPhysicalMaterial({ color: '#8C95FF', metalness: .9, roughness: .18, clearcoat: 1, envMapIntensity: 1.4 });
[[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => { const r = new THREE.Mesh(box, railMat); r.scale.set(.03, .03, TUN.L); r.position.set(sx * TUN.W / 2, sy * TUN.H / 2, -TUN.L / 2 + 4); rails.add(r); });
// walls of data: small blocks in grid-snapped clusters, a few of them lit
const snap = (v, g) => Math.round(v / g) * g;
const NCL = mobile ? 170 : 420, vox = [];
for (let c = 0; c < NCL; c++){
  const wall = Math.floor(Math.random() * 4), z0 = rnd(0, TUN.L), along = rnd(-.45, .45), n = 4 + Math.floor(Math.random() * 9), lit = Math.random() < .5;
  for (let i = 0; i < n; i++){
    const w = snap(rnd(.04, .24), .02) + .02, h = snap(rnd(.02, .06), .01) + .01, d = snap(rnd(.04, .42), .02) + .02;
    const off = snap(rnd(-.35, .35), .06), out = snap(rnd(-.06, .18), .03), z = z0 + snap(rnd(-.6, .6), .08);
    let x, y, sx, sy;
    if (wall < 2){ x = (wall ? 1 : -1) * (TUN.W / 2 + out); y = THREE.MathUtils.clamp(along * TUN.H + off, -TUN.H / 2, TUN.H / 2); sx = h; sy = w; }
    else { y = (wall === 2 ? 1 : -1) * (TUN.H / 2 + out); x = THREE.MathUtils.clamp(along * TUN.W + off, -TUN.W / 2, TUN.W / 2); sx = w; sy = h; }
    const g = Math.random();
    vox.push({ x, y, z, sx, sy, d, kind: lit && g < .22 ? 1 + Math.floor(Math.random() * 4) : 0 });
  }
}
const darkVox = vox.filter(v => !v.kind), glowVox = vox.filter(v => v.kind);
const voxDark = new THREE.InstancedMesh(box, streamed(new THREE.MeshStandardMaterial({ color: '#060920', metalness: 0, roughness: 1, envMapIntensity: .05 })), darkVox.length);
const voxGlow = new THREE.InstancedMesh(box, streamed(new THREE.MeshBasicMaterial({ toneMapped: false })), glowVox.length);
const GC = [null, new THREE.Color('#2F80FF').multiplyScalar(2), new THREE.Color('#8B3DDF').multiplyScalar(2), new THREE.Color('#4CC9F0').multiplyScalar(1.8), new THREE.Color('#ffffff').multiplyScalar(1.6)];
darkVox.forEach((v, i) => voxDark.setMatrixAt(i, _m.compose(_v.set(v.x, v.y, v.z), _q.identity(), _s.set(v.sx, v.sy, v.d))));
glowVox.forEach((v, i) => { voxGlow.setMatrixAt(i, _m.compose(_v.set(v.x, v.y, v.z), _q.identity(), _s.set(v.sx, v.sy, v.d))); voxGlow.setColorAt(i, GC[v.kind]); });
[voxDark, voxGlow].forEach(m => { m.frustumCulled = false; tunScene.add(m); });
F.dbg.vox = { voxDark, voxGlow, beams, tunScene };
// pages on the walls: the site's own pictures hang along both sides, so the corridor reads as "inside the web"
{
  const pics = small ? ['assets/images/car_m.webp', 'assets/images/galaxy_m.webp', 'assets/images/lounge_m.webp', 'assets/images/games_m.webp', 'assets/images/addons_m.webp', 'assets/images/voice_m.webp', 'assets/images/aurora_m.webp', 'assets/images/reef_m.webp']
    : ['assets/images/car.webp', 'assets/images/galaxy.webp', 'assets/images/lounge.webp', 'assets/images/games.webp', 'assets/images/addons.webp', 'assets/images/voice.webp', 'assets/images/aurora.webp', 'assets/images/reef.webp'];
  const pg = new THREE.PlaneGeometry(1, 1), PER = mobile ? 2 : 3, N = pics.length * PER, step = TUN.L / N;
  const frames = new THREE.InstancedMesh(pg, streamed(new THREE.MeshBasicMaterial({ color: new THREE.Color('#6E7BFF').multiplyScalar(1.5), toneMapped: false })), N);
  frames.frustumCulled = false; tunScene.add(frames);
  const _e = new THREE.Euler(); let n = 0;
  pics.forEach((u, pi) => {
    const im = new THREE.InstancedMesh(pg, streamed(new THREE.MeshBasicMaterial({ map: texLater(u), toneMapped: false })), PER);
    im.frustumCulled = false; tunScene.add(im);
    for (let k = 0; k < PER; k++, n++){
      const slot = (k * pics.length + pi), side = slot % 2 ? 1 : -1, z = slot * step + rnd(-.4, .4), h = rnd(.95, 1.35), w = h * 1.5, y = rnd(-.3, .3);
      _q.setFromEuler(_e.set(0, -side * Math.PI / 2, 0));
      im.setMatrixAt(k, _m.compose(_v.set(side * (TUN.W / 2 - .05), y, z), _q, _s.set(w, h, 1)));
      frames.setMatrixAt(n, _m.compose(_v.set(side * (TUN.W / 2 - .04), y, z), _q, _s.set(w + .05, h + .05, 1)));
    }
  });
}
// the vortex: octagon rings joined by diagonal struts, glowing pink and cyan, fading in as the corridor twists
const RN = 40, RS = 8, RR = 1.5, RGAP = TUN.L / RN;
const webMat = streamed(new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
const web = new THREE.InstancedMesh(box, webMat, RN * RS * 2); web.frustumCulled = false; tunScene.add(web);
{
  const P = (k, i) => { const a = (i + (k % 2) * .5) / RS * Math.PI * 2; return new THREE.Vector3(Math.cos(a) * RR, Math.sin(a) * RR, k * RGAP); };
  const up = new THREE.Vector3(0, 0, 1), cPink = new THREE.Color('#2F80FF').multiplyScalar(1.7), cCyan = new THREE.Color('#4CC9F0').multiplyScalar(1.6);
  let n = 0;
  for (let k = 0; k < RN; k++) for (let i = 0; i < RS; i++){
    [[P(k, i), P(k, i + 1)], [P(k, i), P(k + 1, i)]].forEach(([p0, p1], j) => {
      const dir = p1.clone().sub(p0), len = dir.length();
      _q.setFromUnitVectors(up, dir.normalize());
      web.setMatrixAt(n, _m.compose(p0.clone().add(p1).multiplyScalar(.5), _q, _s.set(.025, .025, len + .05)));
      web.setColorAt(n, (i + j) % 3 ? cPink : cCyan); n++;
    });
  }
}
// a soft mirror floor (desktop): the corridor reflects in it
let mirror = null, reflecting = false;
if (!mobile){
  mirror = new THREE.Group(); tunScene.add(mirror);
  const mk = (gw, gh, rot, pos, tint, res) => { const m = new Reflector(new THREE.PlaneGeometry(gw, gh), { textureWidth: res, textureHeight: res, color: tint }); m.rotation.set(...rot); m.position.set(...pos); mirror.add(m);
    // three's Reflector has no guard against other mirrors: inside the floor's reflection the ceiling and walls each
    // rendered the whole corridor again (and again inside those), many full scene passes a frame. That was the
    // dive's 33 ms frames. A mirror seen inside another mirror now shows its texture from the last frame instead.
    const own = m.onBeforeRender; m.onBeforeRender = function(...a){ if (reflecting && !F.dbg.recurse) return; reflecting = true; try { own.apply(this, a); } finally { reflecting = false; } }; };
  mk(TUN.W - .05, TUN.L, [-Math.PI / 2, 0, 0], [0, -TUN.H / 2 + .005, -TUN.L / 2 + 4], 0x5560A8, 512);   // floor
  mk(TUN.W - .05, TUN.L, [Math.PI / 2, 0, 0], [0, TUN.H / 2 - .005, -TUN.L / 2 + 4], 0x2E3570, 256);     // ceiling
  mk(TUN.L, TUN.H - .05, [0, Math.PI / 2, 0], [-TUN.W / 2 + .005, 0, -TUN.L / 2 + 4], 0x2E3570, 256);   // left wall
  mk(TUN.L, TUN.H - .05, [0, -Math.PI / 2, 0], [TUN.W / 2 - .005, 0, -TUN.L / 2 + 4], 0x2E3570, 256);  // right wall
}
// the mark is drawn in its own pass on top of the corridor, lit from the front, so frames and blocks never cut into it
const tunLogo = new THREE.Scene(); tunLogo.environment = envTex;
const tunPivot = new THREE.Group(); tunPivot.position.set(0, 0, -6); tunLogo.add(tunPivot);
const lk1 = new THREE.DirectionalLight('#ffffff', 2.2); lk1.position.set(-1.5, 2.5, 4);
const lk2 = new THREE.PointLight('#4CC9F0', 10, 0, 1.6); lk2.position.set(2.5, -.5, -4);
const lk3 = new THREE.PointLight('#8B3DDF', 10, 0, 1.6); lk3.position.set(-2.5, .5, -4.5);
tunLogo.add(lk1, lk2, lk3, new THREE.AmbientLight('#b8c4ff', .55));
// its soft shadow on the floor, only underneath
const shadowTex = canvasTex(128, 128, (g, W, H) => { const gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2); gr.addColorStop(0, 'rgba(0,0,0,.75)'); gr.addColorStop(.6, 'rgba(0,0,0,.25)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); });
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2; shadow.renderOrder = 5; tunScene.add(shadow);
const tl1 = new THREE.PointLight('#5D58FB', 4, 0, 1.6), tl2 = new THREE.PointLight('#4CC9F0', 3.5, 0, 1.6), tl3 = new THREE.DirectionalLight('#ffffff', .22), tlP = new THREE.PointLight('#4C8DFF', 0, 0, 1.4);
tl3.position.set(0, 2, 3); tlP.position.set(0, 0, -20); tunScene.add(tl1, tl2, tl3, tlP, new THREE.AmbientLight('#8fa0ff', .08));
const haloTex = canvasTex(128, 128, (g, W, H) => { const gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2); gr.addColorStop(0, 'rgba(120,140,255,.9)'); gr.addColorStop(.45, 'rgba(60,110,245,.3)'); gr.addColorStop(1, 'rgba(30,60,200,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); });
const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, fog: false })); halo.renderOrder = 6; tunScene.add(halo);
const FOG0 = new THREE.Color('#070B26'), FOG1 = new THREE.Color('#050C24'), FOG2 = new THREE.Color('#4C8DFF');   // one blue-cyan family, no magenta
// third look: the vortex opens into light. A bright core far down the corridor that everything melts into.
const coreTex = canvasTex(128, 128, (g, W, H) => { const gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.2, 'rgba(226,242,255,.95)'); gr.addColorStop(.5, 'rgba(76,160,255,.55)'); gr.addColorStop(1, 'rgba(99,162,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); });
const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: coreTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, fog: false, opacity: 0 })); core.position.set(0, 0, -30); core.renderOrder = 4; tunScene.add(core);
let tunMirrorOn = true;
function placeTunnel(travel, twist, warp = 0){
  STREAM.uTravel.value = travel; STREAM.uTwist.value = twist;
  rails.visible = twist < .05; if (mirror) mirror.visible = twist < .35 && tunMirrorOn && !F.dbg.noMirror;
  beamMat.opacity = 1 - twist * .85;
  web.visible = twist > .02; webMat.opacity = twist;
  tunBG.copy(FOG0).lerp(FOG1, twist).lerp(FOG2, warp); tunScene.fog.color.copy(tunBG); tunScene.fog.near = 4 - warp * 2.5; tunScene.fog.far = 34 - warp * 16;
  core.visible = warp > .01; core.material.opacity = warp * .72; core.scale.setScalar(14 + warp * 26);   // light at the end, not a white-out
  tlP.intensity = 16 * twist;
}
function renderTunnel(target){
  renderer.setRenderTarget(target); renderer.render(tunScene, tunCam);
  const ac = renderer.autoClear; renderer.autoClear = false; renderer.clearDepth(); renderer.render(tunLogo, tunCam); renderer.autoClear = ac;
  renderer.setRenderTarget(null);
}
const screenRT = new THREE.WebGLRenderTarget(1024, 640, { samples: small ? 0 : 4 });
screenRT.texture.repeat.set(1, -1); screenRT.texture.offset.set(0, 1);   // glTF UVs run top-down
let screenAsp = 1.6;
const DISP = { x: 1.34, y: 1.14 };          // a larger, wider display than the baked one
const sheenTex = canvasTex(512, 256, (g, W, H) => { const gr = g.createLinearGradient(0, 0, W, H * .6);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.38, 'rgba(255,255,255,0)'); gr.addColorStop(.47, 'rgba(255,255,255,.55)'); gr.addColorStop(.53, 'rgba(255,255,255,.2)'); gr.addColorStop(.6, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,.08)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H); });
sheenTex.wrapS = THREE.ClampToEdgeWrapping;
const sheen = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: sheenTex, transparent: true, opacity: .16, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
const floorShadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: canvasTex(256, 128, (g, W, H) => { const gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2); gr.addColorStop(0, 'rgba(10,14,30,.5)'); gr.addColorStop(.5, 'rgba(10,14,30,.18)'); gr.addColorStop(1, 'rgba(10,14,30,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); }), transparent: true, depthWrite: false, toneMapped: false }));
floorShadow.rotation.x = -Math.PI / 2; floorShadow.scale.set(3.6, 1.4, 1);
// The display, built in code like a real flat panel (black, thin glass border, a slightly taller chin,
// a slim housing behind, a tapered neck and a V foot). The screen glass sits at z 0, sw x sh, on the origin;
// behind it a shallow well for the picture that shows once the glass breaks.
function buildMonitor(sw, sh, well){
  const root = new THREE.Group(); root.name = 'MonitorModel';
  const B = .035, CH = .085, D = .045, DROP = .46;
  const glossy = c => new THREE.MeshPhysicalMaterial({ color: c, metalness: 0, roughness: .22, clearcoat: 1, clearcoatRoughness: .08, envMapIntensity: .9 });
  const frameMat = glossy('#050608'), chinMat = new THREE.MeshPhysicalMaterial({ color: '#0A0B0E', roughness: .35, clearcoat: .6, clearcoatRoughness: .2 });
  const backMat = new THREE.MeshPhysicalMaterial({ color: '#0E0F12', roughness: .55, envMapIntensity: .8 });
  const standMat = new THREE.MeshPhysicalMaterial({ color: '#0B0C0F', metalness: .1, roughness: .42, clearcoat: .4, clearcoatRoughness: .3, envMapIntensity: 1.2 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); root.add(m); return m; };
  const fw = sw + 2 * B, top = sh / 2 + B, bot = -sh / 2 - CH, fh = top - bot, cy = (top + bot) / 2, floorY = bot - DROP;
  root.userData.floorY = floorY;
  // the border: a ring around the glass, its face flush just behind it
  const ring = new THREE.Shape(); { const x = -fw / 2, y = bot, r = .012;
    ring.moveTo(x + r, y); ring.lineTo(x + fw - r, y); ring.quadraticCurveTo(x + fw, y, x + fw, y + r); ring.lineTo(x + fw, top - r); ring.quadraticCurveTo(x + fw, top, x + fw - r, top);
    ring.lineTo(x + r, top); ring.quadraticCurveTo(x, top, x, top - r); ring.lineTo(x, y + r); ring.quadraticCurveTo(x, y, x + r, y); }
  const hole = new THREE.Path(); hole.moveTo(-sw / 2, -sh / 2); hole.lineTo(-sw / 2, sh / 2); hole.lineTo(sw / 2, sh / 2); hole.lineTo(sw / 2, -sh / 2); hole.closePath(); ring.holes.push(hole);
  const rg = new THREE.ExtrudeGeometry(ring, { depth: D, bevelEnabled: false, curveSegments: 4 }); rg.translate(0, 0, -D - .002);
  add(rg, frameMat, 0, 0, 0);
  add(new THREE.BoxGeometry(fw - .01, CH - .004, .004), chinMat, 0, -sh / 2 - CH / 2, -.0015);
  // the well behind the glass, hidden from the front by the border
  const wd = well - D, wz = -D - wd / 2;
  // only a thin outer skin: seen through the broken glass the picture behind runs right up to the border (inner walls read as a thick frame)
  add(new THREE.BoxGeometry(fw - .008, .008, wd), backMat, 0, top - .008, wz); add(new THREE.BoxGeometry(fw - .008, .008, wd), backMat, 0, bot + .008, wz);
  add(new THREE.BoxGeometry(.008, fh - .02, wd), backMat, -fw / 2 + .008, cy, wz); add(new THREE.BoxGeometry(.008, fh - .02, wd), backMat, fw / 2 - .008, cy, wz);
  // the back of the panel, then the housing that bulges out of it
  add(new RoundedBoxGeometry(fw - .008, fh - .008, .04, 3, .015), backMat, 0, cy, -well - .02);
  const bz = -well - .1, hb = add(new RoundedBoxGeometry(fw * .55, fh * .5, .2, 4, .07), backMat, 0, cy - fh * .06, bz);
  // a small wordmark on the chin and a power light at its right end
  const logo = add(new THREE.PlaneGeometry(.5, .0625), new THREE.MeshBasicMaterial({ map: canvasTex(512, 64, (g, W, H) => { g.fillStyle = '#5A5F6B'; g.font = '600 40px Sora, Nunito, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Frame3D', W / 2, H / 2 + 2); }), transparent: true, toneMapped: false }), 0, -sh / 2 - CH / 2, .001);
  add(new THREE.CircleGeometry(.008, 16), new THREE.MeshBasicMaterial({ color: '#7FD7FF', toneMapped: false }), fw / 2 - .12, -sh / 2 - CH / 2, .001);
  // the neck: narrow at the top, wider at the foot, leaning back a touch, rising into the housing
  const nz = bz - .12, nTop = hb.position.y + .1, nBot = floorY + .04, ns = new THREE.Shape();
  ns.moveTo(-.22, nBot); ns.lineTo(.22, nBot); ns.lineTo(.15, nTop); ns.lineTo(-.15, nTop); ns.closePath();
  const ng = new THREE.ExtrudeGeometry(ns, { depth: .07, bevelEnabled: true, bevelThickness: .015, bevelSize: .015, bevelSegments: 3 }); ng.translate(0, 0, -.035);
  add(ng, standMat, 0, 0, nz).rotation.x = -.06;
  // the foot: a hub under the neck and two long legs out to the front corners
  const piece = (pts, thick) => { const sh2 = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(sh2, { depth: thick - .02, bevelEnabled: true, bevelThickness: .01, bevelSize: .01, bevelSegments: 3, curveSegments: 8 }); g.rotateX(-Math.PI / 2); g.translate(0, .01, 0); return add(g, standMat, 0, floorY, 0); };
  const hz = nz - .02, T = .045, hubS = new THREE.Shape(); { const w = .62, h = .36, r = .1, x = -w / 2, y = -h / 2;
    hubS.moveTo(x + r, y); hubS.lineTo(x + w - r, y); hubS.quadraticCurveTo(x + w, y, x + w, y + r); hubS.lineTo(x + w, y + h - r); hubS.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    hubS.lineTo(x + r, y + h); hubS.quadraticCurveTo(x, y + h, x, y + h - r); hubS.lineTo(x, y + r); hubS.quadraticCurveTo(x, y, x + r, y); }
  piece(hubS.getPoints(12).map(v => [v.x, hz - v.y]), T + .01);
  [-1, 1].forEach(sx => { const hx = .16 * sx, ex = 1.5 * sx, ez = .6, h2 = hz + .04, dx = ex - hx, dz = ez - h2, L = Math.hypot(dx, dz), px = -dz / L, pz = dx / L, w0 = .15, w1 = .08;
    piece([[hx + px * w0, h2 + pz * w0], [ex + px * w1, ez + pz * w1], [ex - px * w1 + dx / L * .04, ez - pz * w1 + dz / L * .04], [hx - px * w0, h2 - pz * w0]], T); });
  return root;
}
// loaded after the first screen is up (not counted by the loader), so the page opens fast
function loadShatter(){ const tL = performance.now(); lazyGltf.load('assets/models/shatter.gltf.json', g => { pmAsync('gltf:monitor (fetch+parse+draco)', tL); const tB = performance.now();
  oof.root = g.scene; oofScene.add(g.scene);
  const SCREEN = new THREE.MeshBasicMaterial({ map: screenRT.texture, toneMapped: false });
  const MF = gradMat('#5D58FB', '#2F80FF'), MT = gradMat('#3F86FF', '#8B3DDF', { rough: .12 }), MS = gradMat('#2B3FB8', '#3A1F86', { rough: .3 });
  const shardBox = new THREE.Box3();
  g.scene.traverse(o => {
    if (!o.isMesh) return; const n = o.material.name;
    if (n === 'mark_frame') o.material = MF; else if (n === 'mark_tile') o.material = MT; else if (n === 'mark_side') o.material = MS;
    else if (n === 'shard_page' || n === 'page') o.material = SCREEN;
    else if (n === 'glass_edge') o.material = new THREE.MeshPhysicalMaterial({ color: '#CFEAFF', roughness: .05, clearcoat: 1, envMapIntensity: 2 });
  });
  // the old box frame and stand give way to the display built in code
  ['browser_bar', 'dot0', 'dot1', 'dot2', 'bezel', 'back', 'neck', 'foot'].forEach(k => { const o = g.scene.getObjectByName(k); if (o) o.visible = false; });
  const mon = buildMonitor(3.2 * DISP.x, 2 * DISP.y, .1); g.scene.add(mon);
  // the picture behind the glass sits right behind it (it was deep in a box), so the broken glass shows it edge to edge under a thin border
  const pg = g.scene.getObjectByName('page'); if (pg){ pg.position.z = -.07; pg.scale.x *= 1.01; pg.scale.z *= 1.01; }
  const disp = new THREE.Group(); disp.scale.set(DISP.x, DISP.y, 1); g.scene.add(disp);
  [...g.scene.children].forEach(o => { if (o.name === 'Monitor' || o.name.startsWith('shard_')) disp.add(o); });
  // glass: a soft diagonal reflection that drifts against the camera, gone once the screen fills the view
  sheen.scale.set(3.2 * DISP.x, 2 * DISP.y, 1); sheen.position.set(0, 0, .055); g.scene.add(sheen);
  floorShadow.position.set(0, mon.userData.floorY + .003, -.3); g.scene.add(floorShadow);
  g.scene.updateMatrixWorld(true);
  disp.traverse(o => { if (o.isMesh && o.material === SCREEN && o.name.startsWith('shard')) shardBox.expandByObject(o); });
  const sz = shardBox.getSize(new THREE.Vector3()); if (sz.y > 0) screenAsp = sz.x / sz.y;
  screenRT.setSize(1024, Math.round(1024 / screenAsp));
  // a copy of the mark floats inside the tunnel; before it breaks out it settles exactly where the real one waits behind the glass
  const mk = g.scene.getObjectByName('Mark');
  if (mk){ oof.mark = mk; const boost = new THREE.Group(); mk.parent.add(boost); boost.add(mk); oof.boost = boost; const c = mk.clone(true); c.position.set(0, 0, 0); c.rotation.set(0, 0, 0); c.scale.set(1, 1, 1); tunPivot.add(c); oof.tmark = c;
    const bb = new THREE.Box3().setFromObject(c); oof.mctr = bb.getCenter(new THREE.Vector3()); const bs = bb.getSize(new THREE.Vector3()); oof.msize = Math.max(bs.x, bs.y, bs.z); }
  oof.shards = []; disp.traverse(o => { if (/^shard_\d+$/.test(o.name)) oof.shards.push(o); });
  oof.mixer = new THREE.AnimationMixer(g.scene);
  g.animations.forEach(c => { const a = oof.mixer.clipAction(c); a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; a.play(); oof.dur = Math.max(oof.dur, c.duration); });
  oof.mixer.setTime(0);
  pmAsync('build:monitor', tB);
  whenStill(() => { warm(oofScene, oofCam, 'monitor'); whenStill(loadQuest, nearEl('#get', 2)); }, nearEl('#dive-stage', 1.3));
}); }
const SCR_H = 2 * DISP.y, TD = 6, _hv = 2 * TD * Math.tan(THREE.MathUtils.degToRad(17));   // monitor screen is 2 units tall; tunnel camera sees _hv at the mark's depth
const PULL = 5.7;   // camera distance after pulling out: the monitor fills about three quarters of the height
// the distance at which the glass just covers the whole view, for this camera and this window (cover, not contain),
// and how much of the screen's height is then in view: the corridor camera uses that slice, so the swap is invisible
const T17 = Math.tan(THREE.MathUtils.degToRad(17)), SCR_HW = 1.6 * DISP.x, SCR_HH = DISP.y;
const fillZ = cam => { const t = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2); return Math.min(SCR_HH / t, SCR_HW / (t * cam.aspect)) * .96; };
const fillFov = (cam, z) => 2 * THREE.MathUtils.radToDeg(Math.atan(z * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / SCR_HH * T17));
// a zoom that grows the picture evenly with the scroll (moving the camera evenly makes it rush at the end)
const zoomZ = (z0, z1, e) => 1 / THREE.MathUtils.lerp(1 / z0, 1 / z1, e);
let rtW = 0; const RT_MAX = Math.min(LITE ? 2048 : 4096, renderer.capabilities.maxTextureSize);
const _tiltE = new THREE.Euler(), _tiltQ = new THREE.Quaternion();
const markTilt = t => _tiltQ.setFromEuler(_tiltE.set(.14 + .05 * Math.sin(t * .8), -.26 + .12 * Math.sin(t * .55), .05 * Math.sin(t * .6)));
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qi = new THREE.Quaternion();
function tunnelPose(t, travel, look, twist, settle, warp = 0){
  placeTunnel(travel, twist, warp);
  const c = oof.tmark; if (!c) return;
  // free float in the corridor
  const free = 1.5 / (oof.msize || 2.5);                         // ~1 unit across: well inside the 3.6 x 2.4 corridor
  _a.set(look.x * .3 + Math.sin(t * .6) * .12, -.22 + look.y * .2 + Math.sin(t * .8) * .08, -TD);
  _qa.setFromEuler(new THREE.Euler(.1 + Math.sin(t * .5) * .16 + look.y * .2, -.3 + Math.sin(t * .45 + travel * .04) * .55 + look.x * .25, Math.sin(t * .35) * .1));
  // rest pose = where the real mark is, seen through the glass (screen -> tunnel camera units)
  const k = _hv / SCR_H, m = oof.mark;
  const mz = m ? m.position.z : -.5, ms = m ? m.scale.x : .42, grow = PULL / Math.max(1, PULL - (mz + .5));
  _b.set((m ? m.position.x : .55) * k, (m ? m.position.y : .15) * k, -TD);
  _qb.copy(markTilt(t)).multiply(m ? m.quaternion : _qi);
  const e = easeIO(settle);
  c.position.lerpVectors(_a, _b, e);
  c.quaternion.slerpQuaternions(_qa, _qb, e);
  c.scale.setScalar(THREE.MathUtils.lerp(free, ms * k * grow, e));
  if (e < 1) c.position.sub(_v.copy(oof.mctr).multiplyScalar(c.scale.x * (1 - e)));   // spin round its own middle while free
  shadow.position.set(c.position.x, -TUN.H / 2 + .012, c.position.z); shadow.scale.setScalar(1.3 * c.scale.x * (oof.msize || 2.5)); shadow.material.opacity = (1 - e) * .9 * (1 - twist);
  halo.position.set(c.position.x + (1 - e) * 0, c.position.y, c.position.z - .6); halo.scale.setScalar(4.2); halo.material.opacity = (1 - e) * .75;
  tl1.position.set(Math.cos(t) * 2.5 - 1, Math.sin(t) * 1.5, -4.5); tl2.position.set(-Math.cos(t) * 2.5 + 1, -Math.sin(t) * 1.5, -4.5);
  const lk = 1 - e;
  tunCam.position.set(look.x * .25 * lk, look.y * .15 * lk, 0); tunCam.lookAt(look.x * .08 * lk, look.y * .05 * lk, -10);
  tunCam.rotation.z += twist * Math.sin(t * .6) * .08 * lk;
}
const dwords = [...document.querySelectorAll('#dive-words .w')];
const fadeK = $('#fade-k'), fadeW = $('#fade-w'), cap = $('#dive-cap'), dlabel = $('#dive-label');
const tLook = new THREE.Vector2();
let wasBroke = false, breakT = -9;
const easeO3 = x => 1 - Math.pow(1 - x, 3);
// behind the monitor: a blue-violet glow instead of flat black
const backGlow = new THREE.Mesh(new THREE.PlaneGeometry(26, 15), new THREE.MeshBasicMaterial({ map: canvasTex(256, 256, (g, W, H) => { const gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2); gr.addColorStop(0, 'rgba(47,128,255,.85)'); gr.addColorStop(.4, 'rgba(70,90,240,.36)'); gr.addColorStop(1, 'rgba(10,20,60,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); }), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
backGlow.position.set(0, 0, -3.2); oofScene.add(backGlow);
// extra glass: small bright splinters that burst from the screen and fly past the camera
const NSP = mobile ? 90 : 220, spl = [];
const splGeo = new THREE.BufferGeometry(); splGeo.setAttribute('position', new THREE.Float32BufferAttribute([-.5, -.3, 0, .5, -.12, 0, -.08, .5, 0], 3));
const splMesh = new THREE.InstancedMesh(splGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color('#BFD0FF').multiplyScalar(1.4), transparent: true, opacity: .8, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), NSP);
splMesh.frustumCulled = false; splMesh.visible = false; oofScene.add(splMesh);
for (let i = 0; i < NSP; i++){ const a = rnd(0, Math.PI * 2), r = Math.sqrt(Math.random()); spl.push({ x: Math.cos(a) * r * 1.2, y: Math.sin(a) * r * .95, dx: Math.cos(a) * rnd(.6, 3.6), dy: Math.sin(a) * rnd(.5, 2.6) + rnd(-.3, .5), dz: rnd(1.2, 8.5), s: rnd(.03, .15), rx: rnd(-6, 6), ry: rnd(-6, 6), ph: rnd(0, 6) }); }
const _se = new THREE.Euler();
function glassBurst(k, t){
  splMesh.visible = k > 0 && k < .995; if (!splMesh.visible) return;
  splMesh.material.opacity = .85 * (1 - seg(k, .7, 1));
  for (let i = 0; i < NSP; i++){ const q = spl[i];
    _q.setFromEuler(_se.set(q.ph + q.rx * k + t * .4, q.ph * 2 + q.ry * k, q.ph));
    splMesh.setMatrixAt(i, _m.compose(_v.set(q.x + q.dx * k, q.y + q.dy * k - k * k * .5, .05 + q.dz * k), _q, _s.setScalar(q.s)));
  }
  splMesh.instanceMatrix.needsUpdate = true;
}
addView($('#dive-stage'), oofScene, oofCam, function(t, dt){
  dive.s += (dive.p - dive.s) * Math.min(1, dt * 14);
  // the stage is full-bleed: cover the scrollbar strip too, so no light edge shows (and no colour fringe on it)
  if (this.rect.width > innerWidth - 40) this.rect = { left: 0, right: innerWidth, top: this.rect.top, bottom: this.rect.bottom, width: innerWidth, height: this.rect.height };
  const p = reduce ? .97 : dive.s, b = this.rect;
  // A zoom into the screen · B fly down the light tunnel with the mark · C pull back out · D the mark breaks the glass
  const A = seg(p, 0, .16), Bf = seg(p, .16, .66), C = seg(p, .66, .74), Dd = seg(p, .74, .96), Wd = seg(p, .2, .4);
  tLook.lerp(new THREE.Vector2(F.mouse.nx || 0, F.mouse.ny || 0), .05);
  const twist = seg(Bf, .4, .7), warp = easeIO(seg(Bf, .74, .99));   // box corridor, then vortex, then the vortex opens into light and stays that way on the monitor
  if (oof.shards && p <= .66) for (const o of oof.shards) o.visible = true;
  if (oof.mixer && p > .66){ oof.mixer.setTime(easeIO(Dd) * oof.dur * .999);
    // flying glass leaves the shot before it reaches the camera (it used to fill a corner, or cover the caption on phones)
    // and a big piece near the edge of the frame is dropped before only its corner pokes in
    const zMax = b.width < b.height ? 1.8 : 2.4;
    for (const o of oof.shards){ o.getWorldPosition(_v); const near = _v.distanceTo(oofCam.position) < 6.5; _v.project(oofCam);
      o.visible = o.position.z < .03 || (o.position.z < zMax && !(near && (Math.abs(_v.x) > .85 || Math.abs(_v.y) > .85))); } }   // glass still in its frame always shows (corners hid on the way out)
  tunnelPose(t, easeIO(Bf) * 70 + warp * warp * 30 + t * 1.4, tLook, twist, seg(p, .64, .73), warp);
  ca.uniforms.uAmt.value = p > .16 && p < .66 ? (.003 + twist * .012) * seg(p, .16, .22) * (1 - seg(p, .6, .66)) : 0; ca.enabled = ca.uniforms.uAmt.value > 0;
  // hand-off: the copy in the screen disappears the moment the real mark reaches the glass
  // hand-off at the instant the glass breaks: the copy in the screen before, the real mark after (the burst hides the swap)
  const broke = p > .74 && oof.mixer && oof.mixer.time >= 1.45;
  if (oof.tmark) oof.tmark.visible = !broke; if (oof.boost) oof.boost.visible = broke || p <= .16;
  if (broke && !wasBroke) breakT = t; wasBroke = !!broke;
  const since = t - breakT, shk = broke ? Math.exp(-since * 5) : 0;
  glassBurst(broke ? easeO3(seg(Dd, .28, 1)) : 0, t);
  backGlow.material.opacity = seg(p, .68, .78) * .8 + shk * .6;
  const inside = p > .16 && p < .66;
  tunMirrorOn = p > .06 && p < .66;          // the screen shows the mirror too, so the hand-over into the corridor matches
  // the outside camera first, so both sides of the hand-over know where the glass fills the view
  fitCam(oofCam, b, 30);
  const FZ = fillZ(oofCam), FOV_IN = fillFov(oofCam, FZ);
  // the screen is drawn at the window's own sharpness while it is big, so nothing sharpens at the swap
  let want = p < .8 ? Math.max(1024, Math.min(RT_MAX, Math.ceil(Math.max(b.width, b.height * screenAsp) * PR / .96 / 64) * 64)) : 1024;   // one size for the whole zoom: no resize half way, no upscaled picture at the end
  if (F.dbg.rtCap) want = Math.min(want, F.dbg.rtCap);
  if (want !== rtW){ rtW = want; screenRT.setSize(rtW, Math.round(rtW / screenAsp)); }
  if (inside){
    this.scene = tunScene; this.camera = tunCam; this.after = tunLogo;
    // starts on exactly the slice of the corridor the glass showed, opens out to the corridor's own view, and closes again before the way out
    const o = easeIO(seg(p, .16, .26)) * (1 - easeIO(seg(p, .58, .66)));
    tunCam.aspect = b.width / b.height; tunCam.fov = THREE.MathUtils.lerp(FOV_IN, 34, o); tunCam.updateProjectionMatrix();
  } else {
    // the screen shows the same tunnel, live
    tunCam.aspect = screenAsp; tunCam.fov = 34; tunCam.updateProjectionMatrix();
    renderTunnel(screenRT);
    this.scene = oofScene; this.camera = oofCam; this.after = null;
    // phones: start so the display spans most of the width, not a small box in empty space
    const Z0 = b.width < b.height ? Math.min(7, SCR_HW * 1.25 / (Math.tan(THREE.MathUtils.degToRad(oofCam.fov) / 2) * oofCam.aspect)) : 9.6;
    sheen.material.opacity = .16 * (1 - seg(p, .08, .15)) * (p <= .16 ? 1 : 0);
    sheen.material.map.offset.x = -oofCam.position.x * .08;
    if (p <= .16){ const e = easeIO(A); oofCam.position.set(.35 * (1 - e), .15 * (1 - e), zoomZ(Z0, FZ, e)); oofCam.lookAt(0, 0, 0); if (oof.mixer) oof.mixer.setTime(0); if (oof.root) oof.root.rotation.set(0, 0, 0); }
    else {
      const c = easeIO(C), dz = easeIO(seg(Dd, .35, 1));
      oofCam.position.set(.15 * c + shk * Math.sin(t * 71) * .05, .05 * c + dz * .2 + shk * Math.sin(t * 93) * .04, zoomZ(FZ, PULL, c) + dz * .7); oofCam.lookAt(.08 * c, dz * .25, 0);
      if (oof.boost){   // the mark turns about its own centre with the same tilt as in the screen, then settles centred, a touch closer
        const g = easeIO(seg(Dd, .45, 1)), m = oof.mark, S = 1 - g * .4, q = markTilt(t);
        oof.boost.quaternion.copy(q); oof.boost.scale.setScalar(S);
        _v.copy(m.position).multiplyScalar(S).applyQuaternion(q);
        oof.boost.position.set(m.position.x * S * (1 - .7 * g) - _v.x, m.position.y * S * (1 - .7 * g) - _v.y + .18 * g, m.position.z * S + .2 * g - _v.z);
      }
      if (oof.root && C >= 1){ oof.root.rotation.y += ((F.mouse.nx * .05) - oof.root.rotation.y) * .05; oof.root.rotation.x += ((-F.mouse.ny * .025) - oof.root.rotation.x) * .05; }
    }
  }
  fadeK.style.opacity = 0;
  // no white flash at either end: the hand-over is seamless now; only the break itself gives a short flash of light
  fadeW.style.opacity = (broke ? Math.exp(-since * 7) * .35 : 0).toFixed(3);
  // the whole line arrives once, out of the depth above the mark, holds, and flies past the camera
  dwords.forEach((w, i) => {
    const u = seg(p, .185, .37), a = ease(seg(u, 0, .22)), o = seg(u, .7, 1);
    w.style.opacity = (a * (1 - o)).toFixed(3);
    w.style.transform = `translate3d(-50%,-50%,0) translate3d(0,${(-o * o * 9).toFixed(2)}vh,0) scale(${(.55 + a * .45 + Math.pow(o, 2.4) * 3.2).toFixed(3)})`;
  });
  cap.classList.toggle('on', p > .9);
  dlabel.style.opacity = p < .1 ? 1 : 0;
});
ScrollTrigger.create({ trigger: '#dive', start: 'top top', end: 'bottom bottom', scrub: true, onUpdate: s => dive.p = s.progress });

/* ================= FINALE: Quest turntable + sticker burst ================= */
const fin = { y0: -.45, p: 0, s: 0, mixer: null, dur: 1, root: null, drag: 0, dragV: 0, baseFov: 30 };
const qScene = new THREE.Scene(); qScene.environment = envTex;
const qCam = new THREE.PerspectiveCamera(30, 16 / 9, .1, 100);
const qView = addView($('#quest-stage'), qScene, qCam, function(t, dt){
  fin.s += (fin.p - fin.s) * Math.min(1, dt * 12); fin.drag += fin.dragV; fin.dragV *= .92;
  if (fin.mixer) fin.mixer.setTime(clamp01(fin.s * 1.25) * fin.dur * .999);
  if (fin.root){
    fin.root.rotation.y = fin.drag + F.mouse.nx * .18 + Math.sin(t * .35) * .22; fin.root.rotation.x = -F.mouse.ny * .08 + Math.sin(t * .5) * .03;   // a slow sway so it never sits still
    fin.root.position.y = fin.y0 + Math.sin(t * .9) * .04;
    fin.root.scale.setScalar((.62 + Math.min(1, fin.s * 2) * .1) * (this.rect.width < 720 ? 1.45 : 1));
  }
  fitCam(qCam, this.rect, fin.baseFov);
}, { ready: false });
const ql1 = new THREE.DirectionalLight('#ffffff', .45); ql1.position.set(-3, 4, 6); qScene.add(ql1);
const ql2 = new THREE.PointLight('#F05A5A', 34, 0, 1.4); ql2.position.set(-5, .8, -2); qScene.add(ql2);
const ql3 = new THREE.PointLight('#4CC9F0', 34, 0, 1.4); ql3.position.set(5, .8, -2); qScene.add(ql3);
const ql4 = new THREE.PointLight('#5D58FB', 6, 0, 1.4); ql4.position.set(0, -4, 3); qScene.add(ql4);
// loaded after the first screen is up (not counted by the loader), so the page opens fast
function loadQuest(){ const tL = performance.now(); lazyGltf.load('assets/models/quest.gltf.json', g => { pmAsync('gltf:quest (fetch+parse+draco)', tL);
  const pivot = new THREE.Group(); pivot.add(g.scene); qScene.add(pivot); fin.root = pivot;
  if (g.cameras[0]){ const c = g.cameras[0]; qCam.position.copy(c.getWorldPosition(new THREE.Vector3())); qCam.quaternion.copy(c.getWorldQuaternion(new THREE.Quaternion())); fin.baseFov = c.fov; }
  g.scene.traverse(o => { if (o.isMesh && o.material){ o.material.envMapIntensity = .2; if (o.material.color && o.material.color.getHSL({}).l > .7) o.material.color.multiplyScalar(.62); if ('clearcoat' in o.material){ o.material.clearcoat = Math.max(o.material.clearcoat, .8); o.material.clearcoatRoughness = .05; } } });
  fin.mixer = new THREE.AnimationMixer(g.scene);
  g.animations.forEach(c => { fin.mixer.clipAction(c).play(); fin.dur = Math.max(fin.dur, c.duration); });
  whenStill(() => { warm(qScene, qCam, 'quest').then(() => { qView.ready = true; }); }, nearEl('#get', 1.2));
}); }
ScrollTrigger.create({ trigger: '#get', start: 'top bottom', end: 'bottom bottom', scrub: true, onUpdate: s => fin.p = s.progress });
let dragging = false, px0 = 0; const qs = $('#quest-stage');
qs.addEventListener('pointerdown', e => { dragging = true; px0 = e.clientX; qs.setPointerCapture(e.pointerId); });
qs.addEventListener('pointermove', e => { if (!dragging) return; fin.dragV = (e.clientX - px0) * .004; px0 = e.clientX; });
qs.addEventListener('pointerup', () => dragging = false);
const stks = [...document.querySelectorAll('.stk')];
const narrow = innerWidth < 720;
// phones: fewer stickers, kept to the side margins beside the headset so none sits on the copy
const spots = narrow ? [[-.42, -.13], [.42, -.17], [-.43, .03], [.43, .02], [-.4, .15], [.41, .14]]
  : [[-.4, -.24], [.4, -.26], [-.42, .03], [.41, .01], [-.27, .27], [.27, .28], [-.16, .31], [.17, .32]];   // desktop: sides and lower middle; clear of the headline, the button and the edges
stks.forEach((s, i) => { if (i >= spots.length) s.style.display = 'none'; });
stks.forEach((s, i) => { if (!spots[i]) return; s.dataset.x = spots[i][0]; s.dataset.y = spots[i][1]; s.dataset.r = rnd(-24, 24); s.dataset.d = rnd(.4, 1.2); gsap.set(s, { xPercent: -50, yPercent: -50, scale: 0 }); });
let stkShown = false;
function burst(on){
  if (on === stkShown) return; stkShown = on;
  stks.forEach((s, i) => gsap.to(s, on ? { scale: 1, rotation: +s.dataset.r, duration: 1.1, ease: 'elastic.out(1,.55)', delay: i * .045, overwrite: 'auto' } : { scale: 0, rotation: 0, duration: .4, ease: 'power2.in', overwrite: 'auto' }));
}
ScrollTrigger.create({ trigger: '#get', start: 'top 20%', end: 'bottom 60%', onToggle: s => burst(s.isActive) });
const stkPos = stks.map(() => ({ x: 0, y: 0 }));
// only work while the finale is near the screen; move with `translate` (no layout), never left/top
let stkNear = false; ScrollTrigger.create({ trigger: '#get', start: 'top bottom', end: 'bottom top', onToggle: s => stkNear = s.isActive });
gsap.ticker.add(() => {
  if (!stkNear && !stkShown) return;
  const W = innerWidth, H = innerHeight;
  stks.forEach((s, i) => { const d = +s.dataset.d, o = stkPos[i], tx = stkShown ? s.dataset.x * W + F.mouse.nx * 24 * d : 0, ty = stkShown ? s.dataset.y * H - F.mouse.ny * 18 * d : 0;
    const nar = W < 720; const tx2 = nar ? Math.sign(tx) * Math.max(Math.abs(tx), W * .4) : tx; o.x += (tx2 - o.x) * .08; o.y += (ty - o.y) * .08;
    const tt = performance.now() / 1000, bob = stkShown ? Math.sin(tt * (.7 + d * .5) + i * 1.7) * 10 * d : 0, lean = stkShown ? Math.max(-14, Math.min(14, (F.vel || 0) / 120)) * d : 0;
    s.style.translate = `${o.x.toFixed(1)}px ${(o.y + bob - lean).toFixed(1)}px`; s.style.rotate = stkShown ? `${(Math.sin(tt * .6 + i) * 4 * d).toFixed(2)}deg` : '0deg'; });
});
if (reduce) burst(true);

/* ground: light -> night as the dive's screen fills the view, light panel again at the footer */
const dark = { k: 0 };
const diveLen = () => document.getElementById('dive').offsetHeight - innerHeight;
ScrollTrigger.create({ trigger: '#dive', start: () => 'top+=' + diveLen() * .5 + ' top', end: () => 'top+=' + diveLen() * .56 + ' top', scrub: true, onUpdate: s => dark.k = s.progress });
const setDark = () => { const fr = $('#footer').getBoundingClientRect().top, dv = $('#dive').getBoundingClientRect().top; const db = $('#dive').getBoundingClientRect().bottom;
  document.body.classList.toggle('is-dark', (dark.k > .5 && dv < 0 && fr > 70) || (dv < 0 && db > 70 && dive.p > .12) || $('#top').getBoundingClientRect().bottom > 60); revealCheck(); };
setDark();
ScrollTrigger.create({ start: 0, end: 'max', onUpdate: setDark });

/* ---------------- reveals, odometers, ribbons, loop ---------------- */
document.querySelectorAll('.rl').forEach(el => ScrollTrigger.create({ trigger: el, start: 'top 88%', onEnter: () => el.classList.add('in') }));
// no `once: true` anywhere: a trigger that kills itself inside a refresh (a page opened at #dive passes them all at once) throws in ScrollTrigger 3.12.5 and stops the 3D views
addEventListener('scroll', () => requestAnimationFrame(revealCheck), {passive: true});
addEventListener('hashchange', () => { let el = null; try { el = document.querySelector(location.hash); } catch (e){} if (el) lenis ? lenis.scrollTo(el, { duration: 1.2, easing: easeIO, offset: -40 }) : el.scrollIntoView(); });
document.querySelectorAll('[data-odo]').forEach(el => ScrollTrigger.create({ trigger: el, start: 'top 90%', onEnter: () => el.querySelectorAll('.col').forEach(c => c.style.transform = `translateY(${-c.dataset.d}em)`) }));
if (!reduce){
  gsap.utils.toArray('.work').forEach((c, i) => {
    const im = c.querySelector('.img'), pic = c.querySelector('.img img'), txt = c.querySelectorAll('.tags, h3, p');
    const st = im._gl = { reveal: 0, zoom: 1.35 };   // read by the WebGL card (works bend below)
    const tl = gsap.timeline({ scrollTrigger: { trigger: c, start: 'top 92%', toggleActions: 'play none none none' }, delay: (i % 2) * .12 });
    tl.from(c, { y: 70, duration: 1.4, ease: 'expo.out' }, 0)
      .fromTo(im, { clipPath: 'inset(100% 0% 0% 0% round 18px)' }, { clipPath: 'inset(0% 0% 0% 0% round 18px)', duration: 1.3, ease: 'expo.out', clearProps: 'clipPath' }, 0)
      .from(pic, { scale: 1.35, duration: 1.8, ease: 'expo.out', clearProps: 'scale' }, 0)
      .to(st, { reveal: 1, duration: 1.3, ease: 'expo.out' }, 0).to(st, { zoom: 1, duration: 1.8, ease: 'expo.out' }, 0)
      .from(txt, { y: 24, opacity: 0, duration: 1, ease: 'expo.out', stagger: .06 }, .25);
  });
  gsap.utils.toArray('.stat').forEach((c, i) => gsap.from(c, { y: 60, duration: 1.1, ease: 'expo.out', delay: i * .07, scrollTrigger: { trigger: c, start: 'top 95%', toggleActions: 'play none none none' } }));
}
// Brand ribbons, drawn in WebGL so they pass BEHIND the page text and the cards (DOM sits above the canvas).
const ribScene = new THREE.Scene();
const ribView = addView(fullEl, ribScene, new THREE.Camera(), function(){}, { flat: true, name: 'ribbons' });
ribView.vis = () => ribScene.children.some(m => m.visible);
views.splice(views.indexOf(ribView), 1); views.unshift(ribView);      // draw first, under every other view
function ribbon(host, build){
  const key = host.dataset.ribbon;
  const stops = key === 'a' ? ['#3F7BFF', '#5D58FB'] : ['#4CC9F0', '#2F9BF0'];
  const U = { uOff: { value: new THREE.Vector2() }, uView: { value: new THREE.Vector2(innerWidth, innerHeight) }, uProg: { value: reduce ? 1 : 0 },
    uLen: { value: 1 }, uHW: { value: 20 }, c0: { value: new THREE.Color(stops[0]) }, c1: { value: new THREE.Color(stops[1]) } };
  // a flat band of even width with round ends, the way a marker line reads
  const mat = new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `attribute float aL; attribute float aS; uniform vec2 uOff, uView; varying float vL, vS;
      void main(){ vec2 px = position.xy + uOff; vL = aL; vS = aS; gl_Position = vec4(px.x / uView.x * 2. - 1., 1. - px.y / uView.y * 2., 0., 1.); }`,
    fragmentShader: `uniform float uProg, uLen, uHW; uniform vec3 c0, c1; varying float vL, vS;
      void main(){
        float head = uProg * uLen;                      // the line grows from its start
        float along = vL, across = vS * uHW;
        float dEdge = abs(across);
        if (along > head - uHW) dEdge = length(vec2(along - (head - uHW), across));   // round tip
        if (along < uHW) dEdge = length(vec2(uHW - along, across));                   // round tail
        float aa = fwidth(dEdge) * 1.2 + .5;
        float a = 1. - smoothstep(uHW - aa, uHW, dEdge);
        if (a <= 0.) discard;
        gl_FragColor = vec4(mix(c0, c1, smoothstep(0., uLen, along)), a);
        #include <colorspace_fragment>
      }` });
  const dom = false;
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat); mesh.frustumCulled = false; mesh.visible = false; if (!dom) ribScene.add(mesh);
  let dPath = null, dLen = 1;
  const make = () => {
    const w = host.clientWidth, h = host.clientHeight, th = innerWidth < 720 ? 22 : 36, ext = th;   // strip is a bit wider than the line for the round ends
    const P = build(w, h, host);
    let d = `M${P[0][0]},${P[0][1]}`;
    for (let i = 0; i < P.length - 1; i++){ const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
      d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`; }
    const svgNS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(svgNS, 'svg'), path = document.createElementNS(svgNS, 'path');
    if (dom){
      host.innerHTML = ''; host.style.zIndex = '-1';   // behind the section text, above the canvas
      const gid = 'rg-' + key;
      host.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${w}" y2="0"><stop offset="0" stop-color="${stops[0]}"/><stop offset="1" stop-color="${stops[1]}"/></linearGradient></defs><path fill="none" stroke="url(#${gid})" stroke-width="${th}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      dPath = host.querySelector('path'); dPath.setAttribute('d', d); dLen = dPath.getTotalLength();
      dPath.style.strokeDasharray = `${dLen} ${dLen + th * 2}`; dPath.style.strokeDashoffset = dLen * (1 - U.uProg.value);
      return;
    }
    // The same curve as the path above, walked by arc length in plain JS. It used to ask an SVG path for up to
    // 9000 points (getPointAtLength walks the whole path each time): about 0.7 s of frozen page while the hero
    // was starting, the "one second stop" at the top. Same points to well under a pixel.
    const cx = [P[0][0]], cy = [P[0][1]];
    for (let i = 0; i < P.length - 1; i++){ const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
      const ax = p1[0], ay = p1[1], bx = p1[0] + (p2[0] - p0[0]) / 6, by = p1[1] + (p2[1] - p0[1]) / 6, ex = p2[0] - (p3[0] - p1[0]) / 6, ey = p2[1] - (p3[1] - p1[1]) / 6, fx = p2[0], fy = p2[1];
      const steps = Math.max(12, Math.ceil((Math.hypot(bx - ax, by - ay) + Math.hypot(ex - bx, ey - by) + Math.hypot(fx - ex, fy - ey)) / 1.5));
      for (let s = 1; s <= steps; s++){ const t = s / steps, u = 1 - t, w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
        cx.push(w0 * ax + w1 * bx + w2 * ex + w3 * fx); cy.push(w0 * ay + w1 * by + w2 * ey + w3 * fy); } }
    const cum = new Float64Array(cx.length); for (let k = 1; k < cx.length; k++) cum[k] = cum[k - 1] + Math.hypot(cx[k] - cx[k - 1], cy[k] - cy[k - 1]);
    const at = l => { let lo = 0, hi = cum.length - 1; while (hi - lo > 1){ const m = (lo + hi) >> 1; if (cum[m] <= l) lo = m; else hi = m; }
      const f = cum[hi] > cum[lo] ? (l - cum[lo]) / (cum[hi] - cum[lo]) : 0; return { x: cx[lo] + (cx[hi] - cx[lo]) * f, y: cy[lo] + (cy[hi] - cy[lo]) * f }; };
    const L = cum[cum.length - 1], N = Math.min(3000, Math.max(800, Math.round(L / 2))), pos = [], aL = [], aS = [], idx = [];
    for (let i = 0; i < N; i++){
      const l = L * i / (N - 1), q = at(l), q2 = at(Math.min(L, l + 2)), q1 = at(Math.max(0, l - 2));
      let tx = q2.x - q1.x, ty = q2.y - q1.y; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      const nx = -ty * ext / 2, ny = tx * ext / 2;
      pos.push(q.x + nx, q.y + ny, 0, q.x - nx, q.y - ny, 0); aL.push(l, l); aS.push(1, -1);
      if (i < N - 1){ const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aL', new THREE.Float32BufferAttribute(aL, 1)); g.setAttribute('aS', new THREE.Float32BufferAttribute(aS, 1)); g.setIndex(idx);
    mesh.geometry.dispose(); mesh.geometry = g; U.uLen.value = L; U.uHW.value = th / 2;
  };
  if (!dom) host.innerHTML = '';
  make();
  if (!dom) gsap.ticker.add(() => { const r = host.getBoundingClientRect(); U.uOff.value.set(r.left, r.top); U.uView.value.set(innerWidth, innerHeight); mesh.visible = r.bottom > -200 && r.top < innerHeight + 200; });
  const setProg = v => { U.uProg.value = v; if (dPath) dPath.style.strokeDashoffset = dLen * (1 - v); };
  if (!reduce) ScrollTrigger.create({ trigger: host.parentElement, start: 'top 80%', end: 'bottom 35%', scrub: dom ? true : 1, onUpdate: s => setProg(s.progress) });
  let rw = innerWidth; addEventListener('resize', () => { if (innerWidth === rw) return; rw = innerWidth; make(); ScrollTrigger.refresh(); });   // phone address bar changes only the height: ignore it
}
// a: enters from the left edge, makes one loop round the card, then leaves to the right in a long S
ribbon($('[data-ribbon="a"]'), (w, h, host) => {
  const hb = host.getBoundingClientRect(), c = reelCard.getBoundingClientRect();
  const L = c.left - hb.left, T = c.top - hb.top, R = L + c.width, B = T + c.height, H = c.height;
  const cp = document.querySelector('.st-copy').getBoundingClientRect();
  if (cp.top > c.bottom - 10){   // one column (phones): pass above the card, then under the paragraph, never across text
    const Bb = cp.bottom - hb.top;
    return [[-120, T - 34], [w * .3, T - 26], [L + c.width * .75, T - 40], [R + 60, T + H * .5], [w + 90, Bb - 30], [w * .5, Bb + 55], [-120, Bb + 85]];
  }
  return [[-120, T - H * .55], [w * .22, T - H * .5], [L + c.width * .5, T - 60], [L - 70, T + H * .45], [L + c.width * .3, B + 60], [R + 50, B - H * .05], [w * .8, B + H * .18], [w + 120, B - H * .05]];
});
// b: one calm arc from the left edge to the right edge
ribbon($('[data-ribbon="b"]'), (w, h) => [[-120, h * .82], [w * .22, h * .55], [w * .48, h * .2], [w * .78, h * .2], [w + 120, h * .42]]);

/* ---------------- WORKS: the six photos are drawn in WebGL and bend with scroll speed ----------------
   Lusion-style "wheel": the faster you scroll, the more the cards curve as if wrapped on a drum: points far
   from the middle of the screen lag behind, so the outer edges bow. At rest they are flat and still. */
{
  const wScene = new THREE.Scene(), wCam = new THREE.OrthographicCamera(0, 1, 0, -1, -10, 10);
  const geo = new THREE.PlaneGeometry(1, 1, 32, 20); geo.translate(.5, -.5, 0);   // x 0..1, y 0..-1 (top-left origin)
  const cards = [...document.querySelectorAll('.work .img')].map(el => {
    const img = el.querySelector('img');
    const u = { uTex: { value: null }, uImg: { value: new THREE.Vector2(16, 11) }, uPos: { value: new THREE.Vector2() }, uSize: { value: new THREE.Vector2(1, 1) },
      uScreen: { value: new THREE.Vector2(1, 1) }, uVel: { value: 0 }, uReveal: { value: 1 }, uZoom: { value: 1 }, uR: { value: 18 } };
    const tx = new THREE.Texture(); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; u.uTex.value = tx;
    const load = () => imgLoader.load(AV((mobile && img.dataset.m) || img.getAttribute('src')), im => {
      tx.image = im; tx.needsUpdate = true; u.uImg.value.set(im.width, im.height); card.ready = true; el.classList.add('gl'); });
    const m = new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: `uniform vec2 uPos, uSize, uScreen; uniform float uVel; varying vec2 vL;
        void main(){
          vL = vec2(position.x, -position.y);                               // 0..1, y down
          // the card shrinks a little toward its own centre while moving (so it never leaves its slot),
          // then the half far from the middle of the screen sinks: a slight drum tilt with a soft bow
          vec2 c = uPos + uSize * .5;
          vec2 px = c + (vL - .5) * uSize * (1. - .075 * abs(uVel));
          float xs = (px.x - uScreen.x * .5) / (uScreen.x * .5);           // -1..1 across the screen
          px.y += uVel * xs * xs * uScreen.y * .024;
          gl_Position = projectionMatrix * viewMatrix * vec4(px.x, -px.y, 0., 1.);
        }`,
      fragmentShader: `uniform sampler2D uTex; uniform vec2 uImg, uSize; uniform float uReveal, uZoom, uR; varying vec2 vL;
        void main(){
          // rounded rectangle, revealed from the bottom up
          vec2 p = vL * uSize; float top = (1. - uReveal) * uSize.y;
          vec2 c = vec2(uSize.x * .5, (top + uSize.y) * .5), h = vec2(uSize.x * .5, (uSize.y - top) * .5);
          vec2 q = abs(p - c) - h + uR; float sd = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - uR;
          float a = 1. - smoothstep(-.75, .75, sd);
          if (a <= 0.) discard;
          // object-fit: cover, with the reveal zoom
          float ra = uSize.x / uSize.y, ia = uImg.x / uImg.y;
          vec2 s = ra > ia ? vec2(1., ia / ra) : vec2(ra / ia, 1.);
          vec2 uv = (vec2(vL.x, 1. - vL.y) - .5) * s / uZoom + .5;
          gl_FragColor = vec4(texture2D(uTex, uv).rgb, a);
          #include <colorspace_fragment>
        }` });
    const mesh = new THREE.Mesh(geo, m); mesh.frustumCulled = false; wScene.add(mesh);
    const card = { el, u, mesh, load, asked: false, ready: false };
    return card;
  });
  // spring: the curve builds while you scroll, then settles back with a soft overshoot (not an instant snap)
  let vel = 0, vv = 0, lastT = performance.now();
  addView(fullEl, wScene, wCam, function(){
    this.flat = true; this.name = 'cards';
    this.vis = () => cards.some(c => c.mesh.visible);
    const W = innerWidth, H = innerHeight;
    wCam.right = W; wCam.bottom = -H; wCam.updateProjectionMatrix();
    const now = performance.now(), dt = Math.min(.05, (now - lastT) / 1000); lastT = now;
    const fresh = !lenis || now - (F.velT || 0) < 90;   // no scroll event lately = standing still
    const target = fresh ? Math.max(-1, Math.min(1, (F.vel || 0) / 1400)) : 0;
    vv += ((target - vel) * 38 - vv * 10) * dt; vel += vv * dt;
    if (reduce) vel = 0;
    for (const c of cards){
      const r = c.el.getBoundingClientRect(), on = c.ready && r.bottom > -120 && r.top < H + 120;
      if (!c.asked && r.top < H * 3){ c.asked = true; c.load(); }   // lazy: fetch when two screens away
      c.mesh.visible = on; if (!on) continue;
      const st = c.el._gl || { reveal: 1, zoom: 1 };
      c.u.uPos.value.set(r.left, r.top); c.u.uSize.value.set(r.width, r.height); c.u.uScreen.value.set(W, H);
      c.u.uVel.value = vel; c.u.uReveal.value = st.reveal; c.u.uZoom.value = st.zoom;
    }
  });
  document.documentElement.classList.add('gl-works');
}

/* ---------------- more motion: magnetic pills ---------------- */
if (!reduce && F.fine){
  document.querySelectorAll('.pill').forEach(b => {
    b.classList.add('mag');
    b.addEventListener('pointermove', e => { const r = b.getBoundingClientRect(); gsap.to(b, { x: (e.clientX - r.left - r.width / 2) * .3, y: (e.clientY - r.top - r.height / 2) * .35, duration: .5, ease: 'power3.out' }); });
    b.addEventListener('pointerleave', () => gsap.to(b, { x: 0, y: 0, duration: .9, ease: 'elastic.out(1,.4)' }));
  });
}

/* ---------------- main loop ---------------- */
document.documentElement.classList.add('gl-ready');
const clock = new THREE.Clock();
const idleCol = new THREE.Color(); let idleDrawn = false;
gsap.ticker.add(() => { const f0 = performance.now(); try { frame(); } catch (e){ if (!window.__f3dErr){ window.__f3dErr = String(e && e.stack || e); console.error(e); } } F.lastFrameMs = performance.now() - f0; });
function frame(){
  const dt = Math.min(.05, clock.getDelta()), t = F.dbg.tFix ?? clock.elapsedTime;   // tFix: frozen time, for same-frame test shots
  if (!lenis) F.vel *= .9;
  for (const v of views){
    v.rect = v.el.getBoundingClientRect();
    v.visible = v.rect.bottom > 0 && v.rect.top < innerHeight && v.rect.width > 0;
    if (v.visible && v.ready){ v.update.call(v, t, dt); v.on = v.vis ? v.vis() : true; } else v.on = false;
  }
  clearCol.copy(GROUND).lerp(NIGHT, dark.k);
  grain.uniforms.uTime.value = t;
  if (F.dbg.noBloom !== undefined) bloom.enabled = !F.dbg.noBloom;
  if (!views.some(v => v.on)){   // only the plain ground shows: skip bloom, SMAA and grain, and draw nothing while it stays the same
    if (!idleDrawn || !idleCol.equals(clearCol)){ renderer.setRenderTarget(null); renderer.setClearColor(clearCol, 1); renderer.clear(); idleCol.copy(clearCol); idleDrawn = true; }
    return;
  }
  idleDrawn = false;
  // Only flat views on screen (feature cards, reel card, ribbons) and no SMAA or grain in this tier: the post
  // chain would change nothing you can see (their colours sit below the bloom threshold), so draw them
  // straight to the screen and skip a full-screen render target, bloom chain and output pass per frame.
  if (!smaa && !grain.enabled && views.every(v => !v.on || v.flat)){
    renderer.setRenderTarget(null); renderer.setClearColor(clearCol, 1); renderer.clear();
    const ac = renderer.autoClear; renderer.autoClear = false;
    for (const v of views) if (v.on){ renderer.clearDepth(); renderer.render(v.scene, v.camera); }
    renderer.autoClear = ac; adapt(dt); return;
  }
  composer.render(dt);
  adapt(dt);
}
// No automatic quality steps any more. Changing the pixel ratio re-creates the canvas and every post-process
// target (a 200-300 ms stall each time), and the slow frames of the dive made it step down and up again right
// there: that was the stutter under "Where flat pages become places." The owner wants the full look always.
function adapt(){}
F.dbg = F.dbg || {}; F.renderer = renderer;   // debug handle (programs, memory) for the logs and tests
// Resize the GL buffers at once when the width changes; height-only changes (phone address bar) wait until scrolling settles.
let gw = innerWidth, gTo = 0;
const glSize = () => { idleDrawn = false; renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); bloom.setSize(innerWidth / BLOOM_DIV, innerHeight / BLOOM_DIV); };
addEventListener('resize', () => { clearTimeout(gTo); if (innerWidth !== gw){ gw = innerWidth; glSize(); } else gTo = setTimeout(glSize, 400); });
