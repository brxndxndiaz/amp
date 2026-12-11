// @ts-nocheck
// The lounge's people (see lounge3d/sheet/STYLE.md): how a body is made is in figureBuild.ts (shared with the worker
// that builds bodies off the page); this file runs those workers, keeps finished bodies, and assembles a person.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import FigureWorker from "./figureWorker.ts?worker";
import { BI, BONES, BUILDS, FIELDS, OUTFITS, PIECES, Q, V, clamp, cloth, combine, dists, extract, fieldsFor, figuresReady, geometryOf, hurry, job, join, joints, mat, outfit, outfitNow, piece, pieces, pump, pumping, shapes, simplifierReady, smax, smin, sstep, surface, toArrays, transfers, when } from "./figureBuild";
export { BUILDS, mat, figuresReady };

// Bodies are built in Web Workers, off the page's thread: the page keeps drawing while they are made. Each build
// (slim, broad, …) goes to the same worker, so its shared pieces are made once. Finished bodies are kept in the
// browser (IndexedDB, keyed by the worker's own versioned URL), so a second visit shows everyone at once.
/** The page can hand over a way to compile a body's shaders without blocking (three's compileAsync). */
let precompile = null;
export const setFigureCompiler = (fn) => { precompile = fn; };
const VERSION = import.meta.url; // this module's hashed URL: changes whenever the code does
let pool = null, seq = 0;
const waiting = new Map(), DONE = new Map();
function workers() {
  if (pool !== null) return pool;
  try {
    const n = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 1));
    pool = Array.from({ length: n }, () => {
      const w = new FigureWorker(), slot = { w, busy: false, queue: [] };
      w.onmessage = (e) => { const cb = waiting.get(e.data.id); waiting.delete(e.data.id); slot.busy = false; cb?.(e.data.value); next(slot); };
      w.onerror = () => { pool = []; }; // workers unavailable: build here instead
      return slot;
    });
  } catch { pool = []; }
  return pool;
}
function next(slot) {
  if (slot.busy || !slot.queue.length) return;
  const i = Math.max(0, slot.queue.findIndex((q) => q.first)), q = slot.queue.splice(i, 1)[0];
  slot.busy = true; waiting.set(q.id, q.cb); slot.w.postMessage(q.msg);
}
let dbp = null;
const db = () => (dbp ??= new Promise((res) => { try { const r = indexedDB.open("amp-figures", 1); r.onupgradeneeded = () => r.result.createObjectStore("bodies"); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch { res(null); } }));
const stored = async (key) => { const d = await db(); if (!d) return null; return new Promise((res) => { try { const t = d.transaction("bodies").objectStore("bodies").get(key); t.onsuccess = () => res(t.result ?? null); t.onerror = () => res(null); } catch { res(null); } }); };
const store = async (key, v) => { const d = await db(); if (!d) return; try { d.transaction("bodies", "readwrite").objectStore("bodies").put(v, key); } catch {} };
/** A person's body arrays: from the browser's store, a worker, or (sync, or no workers) built here. */
function bodyFor(B, buildName, topKind, botKind, hands, first, sync) {
  const key = [buildName, topKind, botKind, hands].join("|");
  if (DONE.has(key)) { const j = DONE.get(key); if (first && j.slot) { const q = j.slot.queue.find((x) => x.key === key); if (q) q.first = true; } return j; }
  const j = { done: false, value: null, cbs: [], finish(v) { j.done = true; j.value = v; for (const cb of j.cbs) cb(v); j.cbs = []; } };
  DONE.set(key, j);
  if (sync || typeof Worker === "undefined") { const l = outfit(B, buildName, topKind, botKind, hands, first, sync); when([l], () => j.finish(l.value)); return j; }
  const skey = VERSION + "|" + key;
  stored(skey).then((hit) => {
    if (hit) return j.finish(hit);
    const ws = workers();
    if (!ws.length) { const l = outfit(B, buildName, topKind, botKind, hands, first, false); when([l], () => { j.finish(l.value); store(skey, l.value); }); return; }
    const slot = ws[Object.keys(BUILDS).indexOf(buildName) % ws.length], id = ++seq;
    j.slot = slot;
    slot.queue.push({ id, key, first, msg: { id, buildName, topKind, botKind, hands }, cb: (v) => { j.finish(v); store(skey, v); } });
    next(slot);
  });
  return j;
}

/**
 * A person. o: { height, build, skin, top, bottom, shoe, shirt, hat, topKind (tee | long | hoodie | jacket),
 * botKind (pants | shorts | skirt), hair: { style, color }, beard, hands (false: the caller brings its own),
 * first (build ahead of others), sync (build now, blocking) }. Shown once `ready` (then `onReady()` is called).
 */
export function makeFigure(o) {
  const H = o.height ?? 1.7, k = H / 1.7, buildName = o.build ?? "slim", B = BUILDS[buildName];
  const topKind = o.topKind ?? "tee", botKind = o.botKind ?? "pants", hands = o.hands !== false;
  const at = joints(k, B), bones = {};
  // bones are never drawn: hidden, the renderer skips them when it walks the scene (their matrices still update)
  const list = BONES.map((n) => { const b = new THREE.Bone(); b.name = n; b.visible = false; bones[n] = b; return b; });
  const parentOf = { hips: null, spine: "hips", chest: "spine", neck: "chest", head: "neck", eyeL: "head", eyeR: "head", browL: "head", browR: "head", mouth: "head" };
  for (const S of ["L", "R"]) Object.assign(parentOf, { ["sh" + S]: "chest", ["up" + S]: "sh" + S, ["fo" + S]: "up" + S, ["ha" + S]: "fo" + S, ["fi" + S]: "ha" + S, ["thu" + S]: "ha" + S, ["th" + S]: "hips", ["shin" + S]: "th" + S, ["ft" + S]: "shin" + S });
  for (const n of BONES) { const p = parentOf[n]; bones[n].position.copy(p ? at[n].clone().sub(at[p]) : at[n]); if (p) bones[p].add(bones[n]); }
  for (const [b, c] of [["upL", "foL"], ["foL", "haL"], ["upR", "foR"], ["foR", "haR"], ["thL", "shinL"], ["shinL", "ftL"], ["thR", "shinR"], ["shinR", "ftR"]]) bones[b].userData.dir = at[c].clone().sub(at[b]).normalize();
  const R = 0.122 * k, headC = at.headC;

  const M = {
    skin: mat(o.skin, 0.52), top: cloth(o.top), bottom: cloth(o.bottom), shirt: cloth(o.shirt ?? 0xe9e6df),
    hair: mat(o.hair?.color ?? 0x16110e, 0.78), hat: cloth(o.hat ?? 0x2e2a36), eye: mat(0x140e0b, 0.3), mouth: mat(0x3a1712, 0.8),
    shoe: mat(o.shoe ?? 0x1a1a1e, 0.6), sole: mat(0xcfc8bd, 0.7), cord: mat(0xefe9e4, 0.6), lapel: cloth(new THREE.Color(o.top).multiplyScalar(0.62).getHex()),
  };
  // Small parts that never change colour share one material, their colours in the vertices: one draw call for all of them.
  M.detail = mat(0xffffff, 0.7);
  const DETAIL = new Set(["hair", "eye", "mouth", "shoe", "sole", "cord"]);
  const G = Object.fromEntries(Object.keys(M).map((m) => [m, []]));
  const indexed = (g) => { if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]); return g; };
  const withColor = (g) => { indexed(g); if (!g.attributes.color) g.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3)); return g; };
  /** A rigid part on one bone: geometry built around the origin, placed at world (rest) position `p` with rotation and scale. */
  const part = (geom, bone, m, p, rot = [0, 0, 0], scale = [1, 1, 1]) => {
    const g = geom.clone();
    if (g.attributes.uv) g.deleteAttribute("uv");
    g.applyMatrix4(new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), V(...scale)));
    const n = g.attributes.position.count;
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? BI[bone] : 0)), 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    if (DETAIL.has(m)) { const c = M[m].color, n2 = g.attributes.position.count, col = new Float32Array(n2 * 3); for (let i = 0; i < n2; i++) { col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b; } g.setAttribute("color", new THREE.BufferAttribute(col, 3)); G.detail.push(withColor(g)); return; }
    G[m].push(withColor(g));
  };

  // ---------- the body and its clothes: built a slice at a time (see job()); until then the person is hidden ----------
  let onTop = null;
  const dress = (F) => {
    onTop = F.onTop;
    // a knit edge: a smooth tube laid on the garment along its neckline and at each cuff, for a clean edge at any distance
    // out from the limb's axis to the first point where the garment ends (not into a neighbouring body part)
    const march = (o, dir) => { let r2 = 0.015; while (r2 < 0.14 && F.topSolid(o.x + dir.x * r2, o.y + dir.y * r2, o.z + dir.z * r2) < 0) r2 += 0.0012; return o.clone().addScaledVector(dir, r2 - 0.0006); };
    const ring = (pts, rad, only) => {
      const g2 = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 64, rad, 7, true); g2.deleteAttribute("uv");
      const ps = g2.attributes.position, n = ps.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) F.weightsAt(ps.getX(i), ps.getY(i), ps.getZ(i), only).forEach(([b, w2], j) => { si[4 * i + j] = b; sw[4 * i + j] = w2; });
      g2.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4)); g2.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
      g2.scale(k, k, k); G.top.push(withColor(g2));
    };
    if (F.topKind !== "hoodie") {
      const pts = [];
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2, rr = F.neckR + 0.0015, x = Math.sin(a) * rr, zc = Math.cos(a) * rr, z = zc > 0 ? zc / 0.72 : zc / 1.05;
        let y = 1.5; for (let j = 0; j < 80; j++) { const d2 = F.topSolid(x, y, z); if (d2 < 0.0004) break; y -= Math.max(d2, 0.0006); }
        pts.push(V(x, y, z));
      }
      ring(pts, F.topKind === "jacket" ? 0.008 : 0.0065, ["torso", "neck"]);
    }
    if (F.topKind === "tee" || F.topKind === "jacket") for (const [i, Sd] of [[0, "L"], [1, "R"]]) {
      const a = F.S.arms[i], j1 = F.at["up" + Sd], el = F.at["fo" + Sd], wr = F.at["ha" + Sd], t = F.sleeve - 0.0015 / a.len;
      const onFore = t > a.tE, p0 = onFore ? el.clone().lerp(wr, (t - a.tE) / (1 - a.tE)) : j1.clone().lerp(el, t / a.tE), dir = (onFore ? wr.clone().sub(el) : el.clone().sub(j1)).normalize();
      const u = V().crossVectors(dir, V(0, 0, 1)).normalize(), w2 = V().crossVectors(dir, u).normalize(), pts = [];
      for (let q = 0; q < 28; q++) { const ang = (q / 28) * Math.PI * 2; pts.push(march(p0, u.clone().multiplyScalar(Math.cos(ang)).addScaledVector(w2, Math.sin(ang)))); }
      ring(pts, 0.0062, ["arm" + Sd]);
    }
    /** A flat piece laid on the top's front: half-width w(y) round centre cx(y), lifted `lift`, skinned like the torso. */
    const decal = (m, y0, y1, w, lift, cx = () => 0, strip = 0) => {
      const rows = 12, cols = 4, pos = [], si = [], sw = [];
      const pt = (i, j) => { const y = y0 + (y1 - y0) * (i / rows), c = cx(y), x = strip ? c + (j / cols - 0.5) * strip : c + (j / cols * 2 - 1) * w(y); return [x * k, y * k, (onTop(x, y) + lift) * k]; };
      const tb = (y) => { const w1 = sstep(0.95, 1.12, y), w2 = sstep(1.14, 1.3, y); return [[BI.hips, 1 - w1], [BI.spine, w1 * (1 - w2)], [BI.chest, w2], [0, 0]]; };
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) for (const [a, b] of [[0, 0], [1, 1], [1, 0], [0, 0], [0, 1], [1, 1]]) {
        const v = pt(i + a, j + b); pos.push(...v); const bs = tb(v[1] / k); si.push(...bs.map((q) => q[0])); sw.push(...bs.map((q) => q[1]));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
      g.computeVertexNormals(); G[m].push(withColor(g));
    };
    if (topKind === "hoodie") for (const s of [-1, 1]) {
      // drawstrings, hanging from the hood's front over the chest
      const x = s * 0.034, y = 1.3; part(new THREE.CylinderGeometry(0.0042, 0.0042, 0.13 * k, 6), "chest", "cord", V(x * k, y * k, (onTop(x, y) + 0.004) * k));
    }
    if (topKind === "jacket") {
      // the shirt in a V from the collar to mid-chest; lapel edges a shade darker
      const vTop = 1.35, vBot = 1.15, half = (y) => 0.068 * ((y - vBot) / (vTop - vBot));
      decal("shirt", vBot, vTop, half, 0.0015);
      for (const s of [-1, 1]) decal("lapel", vBot, vTop, (y) => half(y) + 0.016, 0.0028, (y) => s * (half(y) + 0.009), 0.017);
    }
  };
  if (botKind === "skirt") {
    const top = 1.0 * k, len = 0.41 * k, g = new THREE.LatheGeometry([0, 0.25, 0.5, 0.75, 1].map((t) => new THREE.Vector2(B.hip * k * (1.1 + 0.2 * t * t + 0.04 * Math.sin(Math.PI * t)), top - len * t)).reverse(), 32);
    const ps = g.attributes.position; for (let i = 0; i < ps.count; i++) ps.setZ(i, ps.getZ(i) * B.depth * 1.3);
    g.computeVertexNormals();
    part(g, "hips", "bottom", V(0, 0, 0));
    const inner = g.clone(); inner.scale(0.985, 1, 0.985); const a = inner.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 2]; a[i + 2] = t; }
    inner.computeVertexNormals(); part(inner, "hips", "bottom", V(0, 0, 0));
  }
  // ---------- shoes: a rounded toe and a sole that follows it ----------
  for (const S of ["L", "R"]) {
    const f = at["ft" + S];
    part(new THREE.CapsuleGeometry(0.047 * k, 0.15 * k, 6, 12), "ft" + S, "shoe", V(f.x, f.y - 0.012 * k, f.z + 0.055 * k), [Math.PI / 2, 0, 0], [1.05, 1, 0.78]);
    part(new RoundedBoxGeometry(0.095 * k, 0.022 * k, 0.25 * k, 2, 0.01), "ft" + S, "sole", V(f.x, f.y - 0.047 * k, f.z + 0.055 * k));
  }
  // ---------- the head: an egg with a jaw that tapers, soft nose and ears ----------
  {
    const skull = new THREE.SphereGeometry(R, 28, 20);
    const p = skull.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      x *= 0.86; z *= 0.94;
      if (y < 0) { const d = -y / R; x *= 1 - 0.22 * d * d; z *= 1 + 0.06 * d * (z > 0 ? 1 : -0.5); } // the jaw narrows, the chin comes forward
      if (y > 0 && z > 0) z *= 1 - 0.05 * (y / R); // a slightly sloping forehead
      p.setXYZ(i, x, y, z);
    }
    skull.computeVertexNormals();
    part(skull, "head", "skin", headC);
    for (const s of [-1, 1]) part(new THREE.SphereGeometry(R * 0.2, 10, 8), "head", "skin", headC.clone().add(V(s * R * 0.83, -R * 0.06, -R * 0.03)), [0, 0, 0], [0.5, 1, 0.8]);
    part(new THREE.SphereGeometry(R * 0.15, 12, 8), "head", "skin", headC.clone().add(V(0, -R * 0.12, R * 0.92)), [0, 0, 0], [0.9, 0.95, 1.05]);
    for (const [s, S] of [[1, "L"], [-1, "R"]]) {
      part(new THREE.SphereGeometry(R * 0.115, 12, 8), "eye" + S, "eye", at["eye" + S], [0, 0, 0], [0.85, 1.15, 0.45]);
      part(new THREE.CapsuleGeometry(R * 0.042, R * 0.2, 3, 6), "brow" + S, "hair", at["brow" + S], [0, 0, Math.PI / 2 + s * 0.12]);
    }
    part(new THREE.SphereGeometry(R * 0.2, 14, 10), "mouth", "mouth", at.mouth, [0, 0, 0], [1, 1, 0.35]);
    if (o.beard) {
      const bd = new THREE.SphereGeometry(R * 1.015, 22, 8, 0, Math.PI, Math.PI * 0.73, Math.PI * 0.27);
      const bp = bd.attributes.position; for (let i = 0; i < bp.count; i++) { let x = bp.getX(i) * 0.88, y = bp.getY(i), z = bp.getZ(i) * 0.98; const d = Math.max(0, -y / R); x *= 1 - 0.2 * d * d; bp.setXYZ(i, x, y, z * (1 + 0.06 * d)); }
      bd.computeVertexNormals(); part(bd, "head", "hair", headC.clone().add(V(0, -R * 0.02, R * 0.01)));
    }
    hair(part, o.hair?.style ?? "short", headC, R);
  }

  // ---------- one mesh ----------
  const assemble = () => {
    const geoms = [], mats = [];
    for (const [m, l] of Object.entries(G)) if (l.length) { geoms.push(mergeGeometries(l)); mats.push(M[m]); }
    const g = mergeGeometries(geoms, true); g.computeBoundingSphere();
    return { g, mats };
  };
  const first = assemble();
  const body = new THREE.SkinnedMesh(first.g, first.mats);
  body.frustumCulled = false; body.visible = false;
  body.add(bones.hips);
  const group = new THREE.Group(); group.add(body);
  body.updateMatrixWorld(true);
  body.bind(new THREE.Skeleton(list)); // bound in the rest pose now; the full body is swapped in when it is ready
  let alive = true;
  const fig = {};
  const oj = bodyFor(B, buildName, topKind, botKind, hands, !!o.first, !!o.sync);
  when([oj], () => {
    if (!alive) return;
    const out = oj.value;
    for (const [m, a] of [["skin", out.skin], ["top", out.top], ["bottom", out.bottom]]) if (a) G[m].push(geometryOf(a, k));
    dress(fieldsFor(B, buildName, topKind, botKind, hands));
    const { g, mats } = assemble();
    body.geometry.dispose(); body.geometry = g; body.material = mats;
    const show = () => { if (!alive) return; body.visible = true; fig.ready = true; fig.onReady?.(); };
    if (!precompile) return show();
    body.visible = true; const p = precompile(group); body.visible = false; // compiled off the frame, then shown
    Promise.resolve(p).then(show, show);
  });

  const q = new THREE.Quaternion(), qp = new THREE.Quaternion(), d = V();
  /** Point a limb bone from world point `from` towards `to`. */
  const qs = new THREE.Quaternion(), qi = new THREE.Quaternion();
  const aim = (name, from, to) => {
    const b = bones[name];
    if (name === "upL" || name === "upR") { // the shoulder takes a third of the turn, so the armpit bends instead of folding
      const shb = bones["sh" + name[2]];
      shb.parent.getWorldQuaternion(qp);
      d.subVectors(to, from).normalize().applyQuaternion(qp.invert());
      shb.quaternion.copy(qi.identity()).slerp(qs.setFromUnitVectors(b.userData.dir, d), 0.35);
      shb.updateMatrixWorld(true);
    }
    b.parent.getWorldQuaternion(qp);
    d.subVectors(to, from).normalize().applyQuaternion(qp.invert());
    b.quaternion.copy(q.setFromUnitVectors(b.userData.dir, d));
  };
  const hand = (S, curl) => {
    const s = S === "L" ? 1 : -1, fd = bones["fo" + S].userData.dir;
    // fingers fold towards the palm (which faces the body); the thumb comes across in front of them
    bones["fi" + S].quaternion.setFromAxisAngle(V().crossVectors(fd, V(-s, 0, 0)).normalize(), 1.85 * Math.pow(Math.max(0, curl), 2.2));
    bones["thu" + S].rotation.set(0, -s * curl * curl * 0.7, -s * curl * curl * 0.25);
  };
  const lengths = { armU: at.upL.distanceTo(at.foL), armF: at.foL.distanceTo(at.haL), legT: at.thL.distanceTo(at.shinL), legS: at.shinL.distanceTo(at.ftL) };
  return Object.assign(fig, {
    ready: !!fig.ready, group, body, bones, at, aim, materials: M, lengths,
    hands: { L: { curl: (c) => hand("L", c) }, R: { curl: (c) => hand("R", c) } },
    face: {
      setMouth(open, smile = 0.5) { bones.mouth.scale.set(0.55 + 0.25 * open + 0.2 * smile, 0.12 + open * 0.9, 1); bones.mouth.position.y = at.mouth.y - at.head.y - R * 0.06 * open; },
      setEyes(v) { bones.eyeL.scale.y = bones.eyeR.scale.y = Math.max(0.1, v); },
      setBrows(up) { for (const [s, S] of [[1, "L"], [-1, "R"]]) { bones["brow" + S].position.y = at["brow" + S].y - at.head.y + R * 0.07 * up; bones["brow" + S].rotation.z = s * -0.2 * up; } },
    },
    /** Change a material's colour (and a cloth's sheen with it). */
    tint(m, c) { M[m].color.set(c); if (M[m].sheenColor) M[m].sheenColor.set(c).lerp(new THREE.Color(0xffffff), 0.3); },
    dispose() { alive = false; body.geometry.dispose(); for (const m of Object.values(M)) m.dispose(); },
  });
}

/** Hair with a silhouette, as parts on the head bone. */
function hair(part, style, c, R) {
  const P = (x, y, z) => c.clone().add(V(x, y, z));
  const shell = (r, theta) => new THREE.SphereGeometry(r, 26, 12, 0, Math.PI * 2, 0, theta);
  // the hairline: lower at the back and sides than at the front
  const base = (m = "hair") => part(shell(R * 1.04, Math.PI * 0.6), "head", m, P(0, R * 0.03, -R * 0.06), [-0.42, 0, 0], [0.9, 1.04, 1]);
  switch (style) {
    case "bald": break;
    case "buzz": part(shell(R * 1.035, Math.PI * 0.52), "head", "hair", P(0, R * 0.01, -R * 0.05), [-0.42, 0, 0], [0.9, 1.02, 0.98]); break;
    case "short": base(); part(new THREE.SphereGeometry(R * 0.55, 12, 8), "head", "hair", P(R * 0.15, R * 0.72, R * 0.33), [0, 0, 0], [1.2, 0.5, 0.9]); break;
    case "curly": base(); for (let i = 0; i < 24; i++) { const a = i * 2.4, e = 0.15 + ((i * 7) % 24) / 24 * 1.1; part(new THREE.SphereGeometry(R * 0.26, 8, 6), "head", "hair", P(Math.cos(a) * Math.cos(e) * R * 0.92, R * 0.15 + Math.sin(e) * R * 0.85, Math.sin(a) * Math.cos(e) * R * 0.92 - R * 0.12)); } break;
    case "afro": part(new THREE.SphereGeometry(R * 1.42, 22, 16), "head", "hair", P(0, R * 0.62, -R * 0.78), [0, 0, 0], [1.05, 0.92, 0.9]); part(shell(R * 1.035, Math.PI * 0.52), "head", "hair", P(0, R * 0.01, -R * 0.05), [-0.42, 0, 0], [0.9, 1.02, 0.98]); break;
    case "bun": base(); part(new THREE.SphereGeometry(R * 0.42, 12, 10), "head", "hair", P(0, R * 1.0, -R * 0.45)); break;
    case "ponytail": { base(); part(new THREE.SphereGeometry(R * 0.24, 10, 8), "head", "hair", P(0, -R * 0.12, -R * 0.98)); // gathered low at the back
      const tail = new THREE.CylinderGeometry(R * 0.3, R * 0.12, R * 1.3, 12, 4); const tp = tail.attributes.position; for (let i = 0; i < tp.count; i++) { const y = tp.getY(i) / (R * 1.25) + 0.5; tp.setZ(i, tp.getZ(i) - R * 0.25 * (1 - y) * (1 - y)); } tail.computeVertexNormals();
      part(tail, "head", "hair", P(0, -R * 0.78, -R * 1.02), [0.12, 0, 0], [1.45, 1, 0.75]); break; }
    case "long": base(); part(new THREE.CapsuleGeometry(R * 0.85, R * 1.5, 6, 14), "head", "hair", P(0, -R * 0.78, -R * 0.5), [0, 0, 0], [1.12, 1, 0.5]);
      for (const s of [-1, 1]) part(new THREE.CapsuleGeometry(R * 0.22, R * 1.3, 4, 10), "head", "hair", P(s * R * 0.74, -R * 0.75, -R * 0.28), [0.1, 0, 0], [1, 1, 0.75]); break;
    case "braids": base(); for (const s of [-1, 1]) for (let i = 0; i < 7; i++) part(new THREE.SphereGeometry(R * 0.17, 8, 6), "head", "hair", P(s * R * (0.7 - i * 0.01), -R * (0.15 + i * 0.3), R * (0.12 + i * 0.05))); break;
    case "beanie": base("hair"); part(shell(R * 1.1, Math.PI / 2), "head", "hat", P(0, R * 0.18, -R * 0.02), [-0.2, 0, 0], [0.92, 1.12, 1.0]); part(new THREE.TorusGeometry(R * 1.0, R * 0.17, 8, 30), "head", "hat", P(0, R * 0.22, -R * 0.04), [Math.PI / 2 - 0.2, 0, 0], [0.93, 1, 1]); break;
    case "cap": base(); part(shell(R * 1.07, Math.PI / 2), "head", "hat", P(0, R * 0.2, -R * 0.02), [0, 0, 0], [0.92, 0.82, 1.0]); part(new THREE.CylinderGeometry(R * 0.72, R * 0.72, R * 0.06, 20, 1, false, -Math.PI / 2, Math.PI), "head", "hat", P(0, R * 0.2, R * 0.82), [0.18, 0, 0], [1.15, 1, 1.15]); break;
  }
}
