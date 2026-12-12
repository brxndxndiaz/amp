// @ts-nocheck
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { AfterimagePass } from "three/addons/postprocessing/AfterimagePass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { sense } from "./analyse";
import { buildRoom, COL } from "./scene";
import { makeDJ } from "./avatar";
import { makeCrowd } from "./crowd";
import { setFigureCompiler } from "./figure";
import { bakeStatic } from "./bake";
import { dotTex } from "./tex";
import { makeScreen } from "./screen";


/**
 * The amp lounge, as a listener sees the room: the DJ at the controller, the crowd, the lights, all following the
 * mix this phone plays (1.5 s behind the DJs). Nothing here plays sound or changes the mix: the decks, the mixer,
 * the effects and the reactions come from the room through `host`. The DJ's moves are read from what the DJs do
 * (a track loaded, play, the filter, the crossfader, BEAT FX, a jump on the pads); their look comes with the room.
 */
export function mountLounge(canvas, host) {
const decks = host.decks;
const held = new Set();
let stopped = false, raf = 0, club = false;
const [A, B] = decks;
const phone = matchMedia("(max-width: 760px)").matches || /Mobi|Android/i.test(navigator.userAgent);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- renderer, camera ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
let pr = Math.min(devicePixelRatio || 1, phone ? 1.5 : 2);
renderer.setPixelRatio(pr);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
// people's shaders compile without blocking a frame (KHR_parallel_shader_compile where the browser has it)
setFigureCompiler((obj) => renderer.compileAsync(obj, camera, scene));
scene.background = new THREE.Color(0x07050a);
scene.fog = new THREE.FogExp2(0x0b070d, 0.05);
const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 30);
camera.position.set(0.3, 1.95, 2.75);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, phone ? 1.5 : 1.42, -1.15); // phones frame the DJs (no audience there), so a touch higher
controls.enablePan = false; controls.enableDamping = true; controls.dampingFactor = 0.06;
controls.minDistance = 1.6; controls.maxDistance = 4.6;
controls.minAzimuthAngle = -0.75; controls.maxAzimuthAngle = 0.75;
controls.minPolarAngle = 1.05; controls.maxPolarAngle = 1.62;
controls.rotateSpeed = 0.5; controls.zoomSpeed = 0.6;
controls.autoRotate = !still; controls.autoRotateSpeed = 0.18;
let touched = 0;
controls.addEventListener("start", () => { touched = performance.now(); controls.autoRotate = false; });
controls.addEventListener("end", () => { touched = performance.now(); });

// ---------- the room ----------
const R = buildRoom(scene, { phone });
const booth = R.booth;
// The laptop shows both decks' waveforms, as amp's screen does; the same picture runs above the booth controls.
const screen = makeScreen(decks, phone ? 0.5 : 1);

const screenTex = new THREE.CanvasTexture(screen.canvas); screenTex.colorSpace = THREE.SRGBColorSpace; screenTex.anisotropy = 4;
booth.screen.material = new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false });
// Everything in the room that never moves, merged into one mesh per material (a handful of draw calls instead of
// hundreds). Kept apart: whatever the booth hands to the scene (knobs, jogs, faders, pads, screen, anchors), and the
// window's sky, the lava lamp and the string lights, which animate.
{
  const keep = [R.sky, R.bulbs, R.lava?.glass, ...(R.lava?.blobs ?? [])];
  const collect = (v, d) => { if (!v || d > 4) return; if (v.isObject3D) { keep.push(v); return; } if (Array.isArray(v)) { for (const x of v) collect(x, d + 1); return; } if (typeof v === "object" && !v.isMaterial && !v.isTexture && !v.isColor && !v.isVector3) for (const k in v) collect(v[k], d + 1); };
  for (const k in booth) if (k !== "ctrl") collect(booth[k], 0); // the controller itself never moves; its knobs, faders, jogs and pads do
  const liveMats = [...(R.neon ?? []).map((n) => n.mat), ...(booth.cones ?? []).map((c) => c.led?.material)].filter(Boolean);
  const baked = bakeStatic(scene, scene.children.slice(), keep, liveMats);
  // phones: the booth's small moving parts cast no shadow (the shadow map is too coarse to show them there)
  if (phone) for (const o of keep) o?.traverse?.((x) => { if (x.isMesh && x !== R.sky) x.castShadow = false; });
  if (location.search.includes("debug")) console.log("room baked", baked);
}
let screenAt = 0;
// ---------- who's at the booth: one DJ in the middle, or two back to back, each on their own deck's side ----------
const crew = new Map(); // key → avatar (key: the DJ's client id, or "one" when alone)
let dj = null;
const SIDE_X = 0.33;
function syncCrew() {
  const list = (host.djs?.() ?? []).slice().sort((x, y) => (x.home < y.home ? -1 : 1));
  const want = list.length >= 2 ? list.slice(0, 2).map((p) => ({ key: p.id, home: p.home, look: p.look, x: p.home === "a" ? SIDE_X : -SIDE_X })) : [{ key: "one", home: list[0]?.home ?? null, look: list[0]?.look ?? {}, x: 0 }];
  for (const [k, a] of crew) if (!want.some((w) => w.key === k)) { a.dispose(); crew.delete(k); }
  for (const w of want) {
    let a = crew.get(w.key);
    if (!a) { a = makeDJ(scene, booth, w.look, { x: w.x }); a.lookKey = JSON.stringify(w.look ?? {}); crew.set(w.key, a); if (phone) for (const arm of Object.values(a.arms)) arm.H.hand.traverse((x) => { x.castShadow = false; }); }
    const lk = JSON.stringify(w.look ?? {});
    if (lk !== a.lookKey) { a.lookKey = lk; a.setLook(w.look ?? {}); }
    a.home = w.home;
  }
  const all = [...crew.values()];
  for (const a of all) a.partnerX = all.length > 1 ? all.find((o) => o !== a).x : 0;
  dj = all[0];
}
syncCrew();
/** The DJ playing deck `ch` (back to back: that deck's DJ; alone: the one DJ). */
const djFor = (ch) => { for (const a of crew.values()) if (a.home === ch) return a; return dj; };
/** The DJ a mixer change came from, else the DJ of the deck it moved towards. */
const djBy = (id, ch) => crew.get(id) ?? djFor(ch);
// phones show the DJs and the booth only: no audience is built or drawn (a phone browser can't carry a full room, and
// a listener there is watching the DJs). Reactions float up over the lounge instead (Lounge.svelte).
const noCrowd = { people: [], you: null, youDo: new Set(), count: () => 0, setCount() {}, react() {}, update() {} };
const crowd = phone ? noCrowd : makeCrowd(scene, { phone });
crowd.setCount(7);

// ---------- lights ----------
// a soft warm fill from the back of the room, so the crowd isn't just silhouettes
const fill = new THREE.SpotLight(0xffc9a0, 6, 7, 0.75, 1, 1.4); fill.position.set(0.2, 2.7, 2.8); fill.target.position.set(0, 0.9, -0.4); scene.add(fill, fill.target);
const hemi = new THREE.HemisphereLight(0x5a4870, 0x1a0c12, 0.5); scene.add(hemi);
const down = new THREE.SpotLight(0xffcf9a, 15, 6, 0.55, 0.8, 1.4); down.position.set(0.45, 2.85, 0.35); down.target.position.set(0, 1.0, -1.3); scene.add(down, down.target);
// (in front of the booth, far enough that a cap or a head shades the face a little, not the chest)
down.castShadow = true; down.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048); down.shadow.bias = -0.0004; down.shadow.normalBias = 0.02;
down.shadow.focus = 0.62; down.shadow.radius = phone ? 4 : 6; // the shadow map covers the booth, not the whole cone, and its edges are soft
const wash = new THREE.SpotLight(0xffffff, 0, 4.5, 0.75, 0.95, 1.2); wash.position.set(0, 0.15, -1.9); wash.target.position.set(0, 2.7, -2.2); scene.add(wash, wash.target);
// two moving heads on the floor behind the desk, with visible beams in the haze
const beamMat = () => new THREE.ShaderMaterial({
  uniforms: { color: { value: new THREE.Color() }, k: { value: 0 }, len: { value: 3.2 } },
  vertexShader: "varying float vD; varying vec3 vN; varying vec3 vP; void main(){ vD = -position.y; vec4 wp = modelMatrix * vec4(position, 1.0); vP = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * wp; }",
  fragmentShader: "uniform vec3 color; uniform float k; uniform float len; varying float vD; varying vec3 vN; varying vec3 vP; void main(){ float t = clamp(vD / len, 0.0, 1.0); vec3 v = normalize(cameraPosition - vP); float e = pow(abs(dot(normalize(vN), v)), 1.6); gl_FragColor = vec4(color * k * e * pow(1.0 - t, 1.5), 1.0); }",
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
});
const beams = [-1, 1].map((s) => {
  const base = new THREE.Vector3(s * 1.15, 0.12, -1.85);
  const fx = new THREE.Group(); fx.position.copy(base); scene.add(fx);
  const dark = new THREE.MeshStandardMaterial({ color: 0x18161c, roughness: 0.5, metalness: 0.4 });
  const foot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.14), dark); foot.position.y = -0.09; fx.add(foot);
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 16), dark); fx.add(head);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.04, 16), new THREE.MeshBasicMaterial({ toneMapped: false })); lens.position.y = 0.061; lens.rotation.x = -Math.PI / 2; head.add(lens);
  const geo = new THREE.ConeGeometry(0.24, 3.2, 40, 1, true); geo.translate(0, -1.6, 0);
  const cone = new THREE.Mesh(geo, beamMat()); cone.position.copy(base); cone.frustumCulled = false; scene.add(cone);
  const spot = new THREE.SpotLight(0xffffff, 0, 6, 0.16, 0.6, 1); spot.position.copy(base); scene.add(spot, spot.target);
  return { s, base, head, lens, cone, spot };
});

// haze
const hazeN = phone ? 160 : 320, hazeGeo = new THREE.BufferGeometry(), hazePos = new Float32Array(hazeN * 3), hazeV = new Float32Array(hazeN);
for (let i = 0; i < hazeN; i++) { hazePos[i * 3] = (Math.random() - 0.5) * 6; hazePos[i * 3 + 1] = 0.2 + Math.random() * 2.6; hazePos[i * 3 + 2] = -2.1 + Math.random() * 2.6; hazeV[i] = 0.3 + Math.random(); }
hazeGeo.setAttribute("position", new THREE.BufferAttribute(hazePos, 3));
const hazeMat = new THREE.PointsMaterial({ size: 0.016, map: dotTex(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.35, color: 0xffe6d6 });
scene.add(new THREE.Points(hazeGeo, hazeMat));

// ---------- post: bloom for everything that glows, trails while ECHO is held ----------
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: phone ? 2 : 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.75, 0.55, 0.82);
composer.addPass(bloom);
const trails = new AfterimagePass(0.86); trails.enabled = false; composer.addPass(trails);
composer.addPass(new OutputPass());

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); composer.setSize(w, h); composer.setPixelRatio(pr);
  bloom.resolution.set(w / 2, h / 2);
  const aspect = w / h; camera.aspect = aspect;
  // frame the booth, from the desk front to the lamp sign, in the part of the screen the drawer doesn't cover
  const over = host.cover ? Math.min(h * 0.45, host.cover()) : 0;
  const free = h - over, freeAspect = w / free;
  // a tall screen shows the booth; a wide one, the room round it; a phone, the DJs at the controller (two side by
  // side still fit: about 1.7 m across at the booth)
  const across = phone && freeAspect < 1 ? 24 : freeAspect < 1 ? 34 : 50;
  const vFree = Math.max(phone ? 26 : 31, 2 * Math.atan(Math.tan((across * Math.PI) / 360) / freeAspect) * 180 / Math.PI);
  camera.fov = 2 * Math.atan(Math.tan((vFree * Math.PI) / 360) * (free + 2 * over) / free) * 180 / Math.PI;
  if (over) camera.setViewOffset(w, h + over, 0, over, w, h); else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}


// ---------- the room drives it: the DJ's moves come from what the DJs do in amp ----------
let cheerUntil = 0;
const cheer = () => { cheerUntil = performance.now() + 2200; };
const was = { a: { playing: false, filter: 0, id: "", pos: 0, at: 0 }, b: { playing: false, filter: 0, id: "", pos: 0, at: 0 }, xf: 0, fx: "" };
const loading = new Set();
function watchDJ(now) {
  for (const d of decks) {
    const w = was[d.ch], id = d.trackId();
    const loaded = id !== w.id;
    if (loaded) { if (id) { loading.add(d.ch); setTimeout(() => loading.delete(d.ch), 900); } w.id = id; }
    const me = djFor(d.ch);
    if (d.playing !== w.playing) { me.tap(d.ch, d.ch + ".play"); if (d.playing && (d === A ? B : A).playing) cheer(); w.playing = d.playing; }
    if (Math.abs(d.filter - w.filter) > 0.004) { me.ride("f" + d.ch, d.ch + ".filter", crew.size > 1 ? (d.ch === "a" ? "b" : "a") : d.ch, { knob: booth.decks[d.ch].filter }); w.filter = d.filter; }
    // a jump in the track (a hot cue, a loop, BEAT JUMP): a finger on the pads
    const pos = d.buf ? d.heard() : 0, expect = w.pos + ((now - w.at) / 1000) * (d.playing ? d.rate : 0);
    if (d.buf && w.at && !loaded && Math.abs(pos - expect) > 0.35) me.tap(d.ch, d.ch + ".pads");
    w.pos = pos; w.at = now;
  }
  const xf = host.xfader();
  if (Math.abs(xf - was.xf) > 0.004) {
    const before = was.xf, who = djBy(host.mixBy?.(), xf > before ? "b" : "a");
    // the crossfader is in the middle: back to back, the DJ reaches it with the inner hand
    who.ride("xf", "xf", crew.size > 1 ? (who.home === "a" ? "b" : "a") : undefined);
    if (A.playing && B.playing && Math.sign(before) !== Math.sign(xf) && xf !== 0) { cheer(); fiveAt = now + 700; }
    was.xf = xf;
  }
  // back to back: when a mix lands (the crossfader all the way over), a high five over the mixer
  if (fiveAt && now > fiveAt && crew.size > 1 && Math.abs(host.xfader()) > 0.9) {
    fiveAt = 0;
    const at = booth.anchors.xf.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.42, -0.12));
    for (const a of crew.values()) a.five(a.home === "a" ? "b" : "a", at.clone().add(new THREE.Vector3(a.x > 0 ? 0.025 : -0.025, 0, 0)));
  }
  if (fiveAt && now > fiveAt + 4000) fiveAt = 0;
  // BEAT FX on: a finger held on the effect's button, as on the controller (echo, sweep or roll, the nearest the booth has)
  const fx = [...held].join();
  if (fx !== was.fx) {
    for (const name of ["echo", "sweep", "roll"]) { if (held.has(name) && !was.fx.includes(name)) { djBy(host.mixBy?.(), name === "echo" ? "a" : "b").hold("fx." + name, "fx." + name, crew.size > 1 ? undefined : name === "echo" ? "a" : "b"); cheer(); } if (!held.has(name) && was.fx.includes(name)) for (const a of crew.values()) a.release("fx." + name); }
    was.fx = fx;
  }
}
let fiveAt = 0;
const syncRoom = () => {
  const n = Math.max(0, Math.min(12, host.listeners()));
  if (n !== crowd.count()) crowd.setCount(n);
  syncCrew();
};
const ro = new ResizeObserver(resize); ro.observe(canvas); resize();

// ---------- what the room hears ----------
const S = { I: 0, kick: 0, hat: 0, mid: 0, mixB: 0.5, energy: 0, flash: 0, lastBeat: null, chase: 0, lift: 1, calmDrop: 0, big: 0, fps: 60 };
const flashes = [];
const col = new THREE.Color(), tmpC = new THREE.Color(), warm = COL.warm.clone();
let last = performance.now();
let hudKey = "", settledAt = 0, slowW = 0, fastW = 0, flips = 0;
const win = { t: performance.now(), n: 0 }, prMax = pr;

function frame() {
  if (stopped) return;
  raf = requestAnimationFrame(frame);
  const now = performance.now(), dtReal = Math.min(0.25, (now - last) / 1000), dt = Math.min(0.05, dtReal); last = now;
  // the screens, at up to 30 frames a second
  if (now - screenAt > (phone ? 66 : 33)) { screenAt = now; screen.draw(); screenTex.needsUpdate = true; } // each update is a texture upload
  S.fps += (1 / Math.max(dt, 1e-3) - S.fps) * 0.05;
  // Resolution follows what this device can keep up with, measured over 1 s windows once the room has settled
  // (everyone built, 3 s on): down a step after two slow windows, back up after four fast ones, at most four
  // changes (each one reallocates the canvas, which is a visible hitch).
  {
    const built = crowd.people.every((p) => !p.g.visible || p.f.ready) && [...crew.values()].every((d) => d.ready !== false);
    if (!built) settledAt = 0; else if (!settledAt) settledAt = now;
    win.n++;
    if (now - win.t >= 1000) {
      const fps = (win.n * 1000) / (now - win.t); win.t = now; win.n = 0;
      if (settledAt && now - settledAt > 3000 && flips < 4) {
        if (fps < 45) { fastW = 0; if (++slowW >= 2 && pr > 0.75) { pr = Math.max(0.75, pr - 0.25); renderer.setPixelRatio(pr); resize(); slowW = 0; flips++; } }
        else if (fps > 57) { slowW = 0; if (++fastW >= 4 && pr < prMax) { pr = Math.min(prMax, pr + 0.25); renderer.setPixelRatio(pr); resize(); fastW = 0; flips++; } }
        else { slowW = 0; fastW = 0; }
      }
    }
  }

  held.clear(); for (const x of host.fx()) held.add(x);
  watchDJ(now); syncRoom();
  const a = sense(A), b = sense(B), live = [a, b].filter(Boolean);
  const wt = live.reduce((s, x) => s + x.w, 0);
  const mixv = (k) => (wt ? live.reduce((s, x) => s + x[k] * x.w, 0) / wt : 0);
  const L = live.sort((x, y) => y.w - x.w)[0] || null;
  S.kick = Math.max(mixv("low"), S.kick * 0.86); S.hat = Math.max(mixv("high"), S.hat * 0.8); S.mid += (mixv("mid") - S.mid) * 0.08;
  S.mixB += ((wt ? (b ? b.w : 0) / wt : 0.5) - S.mixB) * 0.08;
  S.energy += ((wt ? Math.min(1, wt) : 0) - S.energy) * 0.03;
  S.lift += ((L && L.brk ? 0 : 1) - S.lift) * 0.02;
  if (L && S.lastBeat !== L.beat) {
    S.lastBeat = L.beat; S.chase++;
    if (L.sinceDrop < L.beatSec * 16 && (L.barBeat === 0 || L.sinceDrop < L.beatSec * 4)) {
      if (club) { while (flashes.length && now - flashes[0] > 1000) flashes.shift(); if (flashes.length < 3) { flashes.push(now); S.flash = 1; } }
      else S.calmDrop = 1;
    }
  }
  const roll = held.has("roll"), echo = held.has("echo"), sweep = held.has("sweep");
  const pulse = L ? Math.exp(-L.phase * 5) : 0;
  if (live.length) col.copy(COL.a).lerp(COL.b, S.mixB); else col.copy(warm);
  if (sweep && L) col.setHSL(((now / 1000) / (L.beatSec * 4)) % 1, 0.9, 0.6);
  const dropLift = L && L.sinceDrop < L.beatSec * 64 ? 1 : 0;
  S.I += ((L ? L.I : 0) - S.I) * 0.04;
  S.big += (Math.pow(S.I, 1.5) * S.lift * S.energy - S.big) * 0.05;
  const E = S.energy, step = roll && L ? Math.floor((getCtx().currentTime / (L.beatSec / 2)) % 2) : 0;

  // room light: dims in a breakdown, the window glows; the drop opens it up
  hemi.intensity = 0.4 + 0.25 * E * (0.4 + 0.6 * S.lift);
  R.lamp.intensity = 2.0 + S.mid * 0.6;
  const brkGlow = (1 - S.lift) * E;
  R.sky.material.color.setScalar(0.75 + brkGlow * 0.8); R.windowLight.intensity = 0.3 + brkGlow * 1.5;
  wash.color.copy(col); wash.intensity = (0.5 + 9 * S.kick) * E * (0.35 + 0.65 * S.big) + S.calmDrop * 6;
  booth.stripLight.color.copy(col); booth.stripLight.intensity = (0.3 + 2.5 * S.kick) * E;
  // the neon lamp: each half lit by how much its deck is heard, pumping with the kick
  const k = 0.55 + 0.45 * Math.max(S.kick, pulse * 0.6);
  R.neon.forEach(({ mat, col: c }, i) => { const w = live.length ? (i ? (b ? b.w : 0) : (a ? a.w : 0)) * k : 0.18; mat.color.copy(c).multiplyScalar(0.25 + w * 3.2); });
  R.signLight.color.copy(col); R.signLight.intensity = 0.2 + 0.8 * E * k;
  // fairy lights twinkle with the hats; ROLL stutters them
  for (let i = 0; i < R.bulbs.count; i++) {
    const tw = 0.5 + 0.5 * Math.sin(now / 300 + i * 1.7);
    let I = 0.35 + S.hat * (0.8 + 1.4 * tw) * E + 0.15 * tw;
    if (roll) I = (i % 2 === step ? 2.2 : 0.2) * (0.5 + S.hat);
    tmpC.copy(i % 3 === 0 ? warm : live.length ? col : warm).multiplyScalar(I * 1.6); R.bulbs.setColorAt(i, tmpC);
  }
  R.bulbs.instanceColor.needsUpdate = true;
  // the desk strip: a chase stepping on the beat, kicks light it up, ROLL freezes it into a stutter
  {
    const n = booth.strip.count, head = roll ? S.chase - step : S.chase;
    for (let i = 0; i < n; i++) {
      const d = (((i - head * 4) % n) + n) % n, near = Math.exp(-Math.min(d, n - d) * 0.45);
      tmpC.copy(col).multiplyScalar((0.15 + 1.6 * near * E + 1.4 * S.kick * E) * 1.5); booth.strip.setColorAt(i, tmpC);
    }
    booth.strip.instanceColor.needsUpdate = true;
  }
  // moving heads: up when the track is up, swinging over two beats, wobbling with SWEEP, frozen by ROLL
  for (const bm of beams) {
    const on = S.big > 0.05 && L ? S.big : 0;
    const sw = L && !roll ? Math.sin(((L.beat % 2) + L.phase) * Math.PI) : 0;
    const ang = bm.s * (0.28 + 0.22 * sw) + (sweep ? Math.sin(now / 280) * 0.35 : 0);
    const dir = new THREE.Vector3(Math.sin(ang), Math.cos(ang), 0.12 + 0.1 * Math.cos(now / 2300 + bm.s)).normalize();
    bm.cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    bm.head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const I = on * (0.35 + 0.65 * S.kick);
    bm.cone.material.uniforms.color.value.copy(col); bm.cone.material.uniforms.k.value = I * 0.55;
    bm.cone.visible = I > 0.01;
    bm.lens.material.color.copy(col).multiplyScalar(0.2 + I * 4);
    bm.spot.color.copy(col); bm.spot.intensity = I * 40; bm.spot.target.position.copy(bm.base).addScaledVector(dir, 3);
  }
  // monitors pump with the kick
  for (const c of booth.cones) { c.cone.position.z = c.base + S.kick * 0.008 * E; c.led.material.color.copy(live.length ? col : warm).multiplyScalar(1 + S.kick * 2); }
  // lava lamp drifts with the mids
  R.lava.blobs.forEach((bl, i) => { bl.position.set(Math.sin(now / 1700 + i) * 0.01, 0.1 + 0.08 * (0.5 + 0.5 * Math.sin(now / 1000 * (0.3 + S.mid * 0.8) + i * 2.1)), Math.cos(now / 1900 + i) * 0.01); });
  // haze rises a little faster with the music
  for (let i = 0; i < hazeN; i++) { hazePos[i * 3 + 1] += dt * 0.03 * hazeV[i] * (0.4 + E * 2); hazePos[i * 3] += Math.sin(now / 1500 + i) * dt * 0.01; if (hazePos[i * 3 + 1] > 2.85) hazePos[i * 3 + 1] = 0.2; }
  hazeGeo.attributes.position.needsUpdate = true;
  hazeMat.color.copy(col).lerp(warm, 0.6); hazeMat.opacity = 0.18 + S.mid * 0.2 + S.big * 0.15;

  // ---------- the controller shows what the decks are doing ----------
  for (const d of decks) {
    const D = booth.decks[d.ch], c = d.ch === "a" ? COL.a : COL.b, s = d === A ? a : b;
    D.marker.rotation.y = d.buf ? -(d.heard() / 1.8) * Math.PI * 2 : 0;
    D.ringMat.color.copy(c).multiplyScalar(d.an ? 0.4 + (s ? 2.2 * s.w * (0.4 + 0.6 * Math.exp(-s.phase * 4)) : 0) : 0.08);
    D.play.material.emissiveIntensity = d.playing ? 0.8 + 1.5 * (s ? Math.exp(-s.phase * 5) : 0) : d.an ? 0.25 + 0.25 * Math.sin(now / 250) : 0.05;
    D.cue.material.emissiveIntensity = d.an ? 0.3 : 0.05;
    D.sync.material.emissiveIntensity = d.an && Math.abs(d.bpmNow() - (d === A ? B : A).bpmNow()) < 0.01 ? 0.9 : 0.08;
    D.filter.rotation.y = -d.filter * 2.4;
    const rolling = roll && L && L.d === d;
    D.pads.forEach((p, i) => { p.material.emissiveIntensity = rolling ? (i === 0 || i === 1 ? 2 : 0.3) : 0.12 + (s ? 0.25 * s.w : 0); });
    const lvl = s ? Math.min(1, (s.low * 0.7 + s.mid * 0.5) * s.w) : 0;
    D.meter.forEach((mm, i) => { const lit = i / D.meter.length < lvl; mm.material.color.setRGB(...(lit ? (i > 7 ? [3, 0.3, 0.2] : i > 5 ? [2.6, 1.6, 0.2] : [0.4, 2.2, 0.8]) : [0.05, 0.05, 0.05])); });
  }
  booth.xcap.position.x = -host.xfader() * 0.045;
  // the browse knob turns while a track is loading (scrolling to it)
  if (loading.size) { booth.browse.rotation.y += dt * 3; for (const ch of loading) djFor(ch).ride("load" + ch, "browse", crew.size > 1 ? (ch === "a" ? "b" : "a") : ch, { knob: booth.browse, linger: 0.6 }); }
  for (const [name, mesh] of Object.entries(booth.fx)) mesh.material.emissiveIntensity = held.has(name) ? 2.5 : 0.06;

  // ---------- the DJ ----------
  const quietA = A.playing && A.an && A.audible() < 0.2, quietB = B.playing && B.an && B.audible() < 0.2;
  const loudA = A.playing && A.audible() > 0.3, loudB = B.playing && B.audible() > 0.3;
  const cue = quietA && loudB ? 1 : quietB && loudA ? -1 : 0;
  const room = { playing: !!L, phase: L ? L.phase : 0, beat: L ? L.beat : 0, bar: L ? L.bar : 0, barBeat: L ? L.barBeat : 0, energy: E, I: L ? L.I : 0, kick: S.kick, kickBar: L ? L.kickBar : 0, mid: S.mid, brk: L ? L.brk : false, dropBeats: L ? L.sinceDrop / L.beatSec : 1e9, toDropBeats: L ? L.toDrop / L.beatSec : 1e9, returnBeats: L ? L.sinceReturn / L.beatSec : 1e9 };
  for (const a of crew.values()) {
    if (crew.size < 2) { a.duty = "solo"; a.update(dtReal, room, { cue, playing: { a: A.playing, b: B.playing } }); continue; }
    // back to back: each DJ plays their own deck and cues their own track; the one whose deck the room hears is mixing
    const mine = a.home === "a" ? A : B, theirs = mine === A ? B : A;
    const busy = Object.values(a.arms).some((x) => x.task && x.task.kind !== "five");
    a.duty = busy || (mine.playing && mine.audible() > 0.3 && !(theirs.playing && theirs.audible() > mine.audible())) || (mine.playing && mine.audible() < 0.2 && theirs.playing) ? "on" : "off";
    const myCue = a.home === "a" ? (cue === 1 ? 1 : 0) : (cue === -1 ? -1 : 0);
    a.update(dtReal, room, { cue: myCue, playing: { a: a.home === "a" && A.playing, b: a.home === "b" && B.playing } });
  }
  crowd.update(dtReal, { dj: [...crew.values()].map((a) => a.st.gesture).find(Boolean) ?? null, cheer: now < cheerUntil, playing: !!L, phase: L ? L.phase : 0, beat: L ? L.beat : 0, bar: L ? L.bar : 0, barBeat: L ? L.barBeat : 0, I: L ? L.I * Math.min(1, E * 1.2) : 0, kickBar: L ? L.kickBar : 0, brk: L ? L.brk : false, dropBeats: L ? L.sinceDrop / L.beatSec : 1e9, toDropBeats: L ? L.toDrop / L.beatSec : 1e9 });

  // ---------- drop: a flash (club, at most 3 a second) or a swell (calm); trails while ECHO is held ----------
  renderer.toneMappingExposure = 1.05 + S.flash * 1.4 + S.calmDrop * 0.25;
  S.flash *= 0.75; S.calmDrop *= 0.97;
  trails.enabled = echo; trails.uniforms.damp.value = 0.88;
  bloom.strength = 0.65 + 0.35 * S.kick * E;

  if (controls.autoRotate) { const az = controls.getAzimuthalAngle(); if (az > 0.22) controls.autoRotateSpeed = Math.abs(controls.autoRotateSpeed); if (az < -0.22) controls.autoRotateSpeed = -Math.abs(controls.autoRotateSpeed); }
  else if (!still && now - touched > 8000) controls.autoRotate = true;
  controls.update(dt);
  composer.render(dt);
  host.frame?.(L);
}

raf = requestAnimationFrame(frame);
return { decks, scene, get dj() { return dj; }, crew, crowd, audience: !phone, S, held, renderer, camera, controls, booth, get club() { return club; },
  /** Someone in the room reacted: one of the crowd does it; your own, you do. */
  react(what, self) { if (self) { crowd.youDo.add(what); setTimeout(() => crowd.youDo.delete(what), 1600); } else crowd.react(what); },
  setClub(on) { club = !!on && !still; },
  destroy() { stopped = true; for (const a of crew.values()) a.dispose(); crew.clear(); cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); scene.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; for (const x of Array.isArray(m) ? m : m ? [m] : []) { x.map?.dispose?.(); x.dispose?.(); } }); composer.dispose?.(); renderer.dispose(); },
};
}
