// @ts-nocheck
// The lounge's people (see lounge3d/sheet/STYLE.md): each person is ONE skinned mesh, every part on the skeleton —
// a continuous body whose arms and legs bend without seams, garments as regions, hems and pieces, a head about a
// sixth of the height, a face of few elements (eyes, brows, mouth on their own bones so they blink, lift and talk),
// hair with a silhouette, hands whose fingers and thumb curl into a fist, shoes with a toe and a sole.
// One mesh means a handful of draw calls a person (one per material). Original figures; no likeness of anyone.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const mat = (color, roughness = 0.85, o = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...o });
const smooth = (x) => x * x * (3 - 2 * x);

/** Builds: half-widths at the shoulders, chest, waist and hips (m, for 1.7 m), depth front to back, limb thickness. */
export const BUILDS = {
  slim: { shoulder: 0.165, chest: 0.14, waist: 0.12, hip: 0.135, depth: 0.68, limb: 0.95 },
  broad: { shoulder: 0.19, chest: 0.165, waist: 0.14, hip: 0.14, depth: 0.7, limb: 1.1 },
  curvy: { shoulder: 0.16, chest: 0.15, waist: 0.12, hip: 0.165, depth: 0.74, limb: 1.0 },
  solid: { shoulder: 0.185, chest: 0.17, waist: 0.165, hip: 0.16, depth: 0.82, limb: 1.12 },
};

const BONES = ["hips", "spine", "chest", "neck", "head", "eyeL", "eyeR", "browL", "browR", "mouth",
  "shL", "upL", "foL", "haL", "fiL", "thuL", "shR", "upR", "foR", "haR", "fiR", "thuR",
  "thL", "shinL", "ftL", "thR", "shinR", "ftR"];
const BI = Object.fromEntries(BONES.map((n, i) => [n, i]));

/** A tube through rings {p, rx, rz, bones:[[i,w]…]} (rest pose), optionally closed at either end. */
function tube(rings, around, capStart = false, capEnd = false) {
  const pos = [], idx = [], si = [], sw = [], n = rings.length;
  const pushSkin = (bones) => { const b = [...bones, [0, 0], [0, 0], [0, 0]].slice(0, 4); si.push(b[0][0], b[1][0], b[2][0], b[3][0]); sw.push(b[0][1], b[1][1], b[2][1], b[3][1]); };
  for (let i = 0; i < n; i++) {
    const r = rings[i], dir = V().subVectors(rings[Math.min(n - 1, i + 1)].p, rings[Math.max(0, i - 1)].p).normalize();
    let x = V(1, 0, 0); if (Math.abs(dir.dot(x)) > 0.9) x = V(0, 0, 1);
    const z = V().crossVectors(x, dir).normalize(); x = V().crossVectors(dir, z).normalize();
    for (let k = 0; k < around; k++) {
      const a = (k / around) * Math.PI * 2, v = r.p.clone().addScaledVector(x, Math.cos(a) * r.rx).addScaledVector(z, Math.sin(a) * r.rz);
      pos.push(v.x, v.y, v.z); pushSkin(r.bones);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < around; k++) { const a = i * around + k, b = i * around + ((k + 1) % around); idx.push(a, a + around, b, b, a + around, b + around); }
  const cap = (i, flip) => { const r = rings[i], c = pos.length / 3; pos.push(r.p.x, r.p.y, r.p.z); pushSkin(r.bones); for (let k = 0; k < around; k++) { const a = i * around + k, b = i * around + ((k + 1) % around); if (flip) idx.push(c, b, a); else idx.push(c, a, b); } };
  if (capStart) cap(0, false);
  if (capEnd) cap(n - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Points along a two-bone limb a→b→c, blending the bones over ±blend around the joint; `r(t)` gives [rx, rz]. */
function limb(a, b, c, ia, ib, r, n, t0 = 0, t1 = 1, blend = 0.06) {
  const L1 = a.distanceTo(b), L2 = b.distanceTo(c), L = L1 + L2, out = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + (t1 - t0) * (i / n), s = t * L, p = s <= L1 ? a.clone().lerp(b, s / L1) : b.clone().lerp(c, (s - L1) / L2);
    const w = smooth(Math.min(1, Math.max(0, (s - (L1 - blend)) / (2 * blend)))), [rx, rz] = r(t);
    out.push({ p, rx, rz, bones: w <= 0 ? [[ia, 1]] : w >= 1 ? [[ib, 1]] : [[ia, 1 - w], [ib, w]] });
  }
  return out;
}

/**
 * A person. o: { height, build, skin, top, bottom, shoe, shirt, hat, topKind (tee | long | hoodie | jacket),
 * botKind (pants | shorts | skirt), hair: { style, color }, beard, hands (false: the caller brings its own) }.
 */
export function makeFigure(o) {
  const H = o.height ?? 1.7, k = H / 1.7, B = BUILDS[o.build ?? "slim"], lw = B.limb;
  const at = {}, bones = {};
  const list = BONES.map((n) => { const b = new THREE.Bone(); b.name = n; bones[n] = b; return b; });
  const set = (n, parent, w) => { at[n] = w.clone(); bones[n].position.copy(parent ? w.clone().sub(at[parent]) : w); if (parent) bones[parent].add(bones[n]); };
  const R = 0.122 * k, headC = V(0, 1.575 * k, 0.005); // the head: radius and centre
  set("hips", null, V(0, 0.9 * k, 0)); set("spine", "hips", V(0, 1.06 * k, 0)); set("chest", "spine", V(0, 1.26 * k, 0)); set("neck", "chest", V(0, 1.41 * k, 0)); set("head", "neck", V(0, 1.48 * k, 0));
  set("eyeL", "head", headC.clone().add(V(R * 0.33, R * 0.08, R * 0.86))); set("eyeR", "head", headC.clone().add(V(-R * 0.33, R * 0.08, R * 0.86)));
  set("browL", "head", headC.clone().add(V(R * 0.34, R * 0.31, R * 0.86))); set("browR", "head", headC.clone().add(V(-R * 0.34, R * 0.31, R * 0.86)));
  set("mouth", "head", headC.clone().add(V(0, -R * 0.42, R * 0.86)));
  const armU = 0.3 * k, armF = 0.27 * k, legT = 0.43 * k, legS = 0.41 * k;
  const shX = (B.shoulder - 0.04 * B.limb) * k; // the arm joint sits inside the torso's shoulder, which covers the top of the arm
  for (const [s, S] of [[1, "L"], [-1, "R"]]) {
    const sh = V(s * shX, 1.34 * k, -0.01), el = sh.clone().add(V(s * 0.03, -armU, -0.02)), wr = el.clone().add(V(s * 0.012, -armF, 0.03));
    set("sh" + S, "chest", sh); set("up" + S, "sh" + S, sh); set("fo" + S, "up" + S, el); set("ha" + S, "fo" + S, wr);
    set("fi" + S, "ha" + S, wr.clone().add(V(0, -0.07 * k, 0))); set("thu" + S, "ha" + S, wr.clone().add(V(-s * 0.03 * k, -0.035 * k, 0.012)));
    const hp = V(s * Math.min(0.08 * lw, B.hip * 0.5) * k, 0.87 * k, 0), kn = hp.clone().add(V(0, -legT, 0.012)), an = kn.clone().add(V(0, -legS, -0.012));
    set("th" + S, "hips", hp); set("shin" + S, "th" + S, kn); set("ft" + S, "shin" + S, an);
  }
  for (const [b, c] of [["upL", "foL"], ["foL", "haL"], ["upR", "foR"], ["foR", "haR"], ["thL", "shinL"], ["shinL", "ftL"], ["thR", "shinR"], ["shinR", "ftR"]]) bones[b].userData.dir = at[c].clone().sub(at[b]).normalize();

  // ---------- materials, and the geometry each gets ----------
  const M = {
    skin: mat(o.skin, 0.6), top: mat(o.top, 0.92), bottom: mat(o.bottom, 0.92), shirt: mat(o.shirt ?? 0xe9e6df, 0.9),
    hair: mat(o.hair?.color ?? 0x16110e, 0.9), hat: mat(o.hat ?? 0x2e2a36, 0.95), eye: mat(0x140e0b, 0.35), mouth: mat(0x3a1712, 0.8),
    shoe: mat(o.shoe ?? 0x1a1a1e, 0.65), lapel: mat(new THREE.Color(o.top).multiplyScalar(0.62), 0.92), sole: mat(0xcfc8bd, 0.7), cord: mat(0xefe9e4, 0.6),
  };
  const G = Object.fromEntries(Object.keys(M).map((m) => [m, []]));
  /** A rigid part on one bone: geometry built around the origin, placed at world (rest) position `p` with rotation and scale. */
  const part = (geom, bone, m, p, rot = [0, 0, 0], scale = [1, 1, 1]) => {
    const g = geom.index ? geom.toNonIndexed() : geom.clone();
    g.deleteAttribute("uv");
    g.applyMatrix4(new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), V(...scale)));
    const n = g.attributes.position.count;
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? BI[bone] : 0)), 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    G[m].push(g);
  };
  const tubeTo = (m, t) => { const g = t.toNonIndexed(); if (g.attributes.uv) g.deleteAttribute("uv"); G[m].push(g); };

  // ---------- torso: the crotch to the neck, wide at the chest, rounding into the shoulders ----------
  const prof = [ // [y (×k), half-width, depth factor]
    [0.87, B.hip * 0.4, 0.6], [0.895, B.hip * 0.9, 0.8], [0.93, B.hip * 1.0, 0.9], [0.98, B.waist * 1.02, 1], [1.06, B.waist, 1],
    [1.16, B.chest * 0.98, 1], [1.25, B.chest, 1.02], [1.31, B.shoulder * 0.97, 0.9], [1.36, B.shoulder, 0.8], [1.39, B.shoulder * 0.9, 0.72], [1.415, B.shoulder * 0.6, 0.62], [1.43, 0.058, 0.95],
  ];
  const torsoBones = (y) => {
    const s = (lo, hi) => smooth(Math.min(1, Math.max(0, (y - lo) / (hi - lo)))), w1 = s(0.95 * k, 1.12 * k), w2 = s(1.14 * k, 1.3 * k);
    return [[BI.hips, 1 - w1], [BI.spine, w1 * (1 - w2)], [BI.chest, w2]].filter((b) => b[1] > 0.001);
  };
  const rings = [];
  for (let i = 0; i < prof.length - 1; i++) for (let j = 0; j < 2; j++) {
    const f = j / 2, a = prof[i], b = prof[i + 1], y = (a[0] + (b[0] - a[0]) * f) * k, w = (a[1] + (b[1] - a[1]) * smooth(f)) * k;
    rings.push({ p: V(0, y, 0), rx: w, rz: w * B.depth * (a[2] + (b[2] - a[2]) * f), bones: torsoBones(y) });
  }
  { const l = prof[prof.length - 1]; rings.push({ p: V(0, l[0] * k, 0), rx: l[1] * k, rz: l[1] * k * B.depth, bones: torsoBones(l[0] * k) }); }
  const waistY = 0.97 * k, hemY = (o.topKind === "jacket" ? (o.botKind === "skirt" ? 0.995 : 0.9) : o.topKind === "tee" ? 0.93 : 0.95) * k;
  tubeTo("bottom", tube(rings.filter((r) => r.p.y <= waistY + 0.01), 18, true, false));
  const above = rings.filter((r) => r.p.y > hemY + 0.004);
  const topRings = [{ ...above[0], p: V(0, hemY, 0) }, ...above].map((r) => (r.p.y < waistY + 0.06 ? { ...r, rx: r.rx * 1.08, rz: r.rz * 1.1 } : r));
  tubeTo("top", tube(topRings, 18));
  const rAt = (y) => rings.reduce((best, r) => (Math.abs(r.p.y - y) < Math.abs(best.p.y - y) ? r : best));
  const band = (y, w, f, m) => { const r = rAt(y); tubeTo(m, tube([{ ...r, p: V(0, y - w / 2, 0), rx: r.rx * f, rz: r.rz * f }, { ...r, p: V(0, y + w / 2, 0), rx: r.rx * f, rz: r.rz * f }], 18)); };
  band(hemY + 0.008 * k, 0.016 * k, 1.095, "top"); // the hem
  // neck, short: from inside the chest to under the jaw
  tubeTo("skin", tube([0, 0.5, 1].map((t) => ({ p: V(0, (1.37 + 0.14 * t) * k, 0.005), rx: 0.052 * k, rz: 0.054 * k, bones: t < 0.45 ? [[BI.chest, 1]] : [[BI.neck, 1]] })), 12));

  // ---------- arms: a rounded deltoid, sleeves to the elbow (tee) or wrist, a cuff ----------
  const armR = (t) => { const base = (0.047 - 0.017 * t) * k * lw, delt = Math.exp(-Math.pow(t / 0.12, 2)) * 0.014 * k * lw; return [base + delt, (base + delt) * 0.92]; };
  for (const S of ["L", "R"]) {
    const a = at["up" + S].clone(), b = at["fo" + S], c = at["ha" + S];
    const sleeve = o.topKind === "tee" ? 0.4 : 0.95;
    // the top of the arm closes in a dome under the torso's shoulder
    const dome = (r) => (t) => { const [x, z] = r(t), d = Math.min(1, t / 0.05); const f = Math.sqrt(Math.max(0, 1 - (1 - d) * (1 - d))); return [x * Math.max(0.15, f), z * Math.max(0.15, f)]; };
    const sl = (t) => { const [x, z] = armR(t); return [x * 1.07, z * 1.07]; };
    tubeTo("top", tube(limb(a, b, c, BI["up" + S], BI["fo" + S], dome(sl), 14, 0, sleeve), 14, true, false));
    tubeTo("skin", tube(limb(a, b, c, BI["up" + S], BI["fo" + S], armR, 10, sleeve - 0.04, 1), 14, false, true));
    tubeTo("top", tube(limb(a, b, c, BI["up" + S], BI["fo" + S], (t) => { const [x, z] = armR(t); return [x * 1.18, z * 1.18]; }, 1, sleeve - 0.022, sleeve), 14));
  }
  // ---------- legs: trousers to the ankle, shorts above the knee (with a hem), bare under a skirt ----------
  const legR = (t) => { const knee = Math.exp(-Math.pow((t - 0.52) / 0.07, 2)) * 0.005, calf = Math.exp(-Math.pow((t - 0.67) / 0.1, 2)) * 0.011, r = Math.min((0.082 - 0.052 * t + knee + calf) * lw, B.hip * 0.53) * k; return [r, r * (1.05 + 0.12 * Math.max(0, 1 - t / 0.3))]; }; // the thigh is deep at the top, meeting the hips
  for (const S of ["L", "R"]) {
    const a = at["th" + S].clone().add(V(0, 0.04 * k, 0)), b = at["shin" + S], c = at["ft" + S];
    const cover = o.botKind === "pants" ? 1 : o.botKind === "shorts" ? 0.38 : 0;
    const wide = (f) => (t) => { const [x, z] = legR(t), top = 1; return [x * f * top, z * f * top]; };
    if (cover > 0) tubeTo("bottom", tube(limb(a, b, c, BI["th" + S], BI["shin" + S], wide(cover < 1 ? 1.12 : 1.05), 18, 0, cover), 14, false, cover === 1));
    if (cover < 1) tubeTo("skin", tube(limb(a, b, c, BI["th" + S], BI["shin" + S], legR, 16, Math.max(0, cover - 0.04), 1), 14, false, true));
    if (cover > 0 && cover < 1) tubeTo("bottom", tube(limb(a, b, c, BI["th" + S], BI["shin" + S], wide(1.2), 1, cover - 0.025, cover), 14));
  }

  // ---------- garment pieces ----------
  const front = (y) => rAt(y).rz; // how far the body's front is at height y
  /** A piece laid on the torso's front: half-width w(y) around centre cx(y) (or a strip of width `strip`), lifted `lift`. */
  const decal = (m, y0, y1, w, lift, cx = () => 0, strip = 0) => {
    const ellZ = (x, y) => { const r = rAt(y), lo = rings.filter((q) => q.p.y <= y).pop() ?? r, hi = rings.find((q) => q.p.y >= y) ?? r, f = hi.p.y > lo.p.y ? (y - lo.p.y) / (hi.p.y - lo.p.y) : 0, rx = lo.rx + (hi.rx - lo.rx) * f, rz = lo.rz + (hi.rz - lo.rz) * f; return rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2)) * (y < waistY + 0.06 ? 1.1 : 1); };
    const rows = 10, cols = 4, pos = [], si = [], sw = [];
    const pt = (i, j) => { const y = y0 + (y1 - y0) * (i / rows), c = cx(y), x = strip ? c + (j / cols - 0.5) * strip : c + (j / cols * 2 - 1) * w(y); return [x, y, ellZ(x, y) + lift]; };
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) for (const [a, b] of [[0, 0], [1, 1], [1, 0], [0, 0], [0, 1], [1, 1]]) {
      const v = pt(i + a, j + b); pos.push(...v); const bs = [...torsoBones(v[1]), [0, 0], [0, 0], [0, 0]].slice(0, 4); si.push(...bs.map((q) => q[0])); sw.push(...bs.map((q) => q[1]));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
    g.computeVertexNormals(); G[m].push(g);
  };
  if (o.topKind === "hoodie") {
    // the hood lies folded on the shoulders behind the neck
    part(new THREE.TorusGeometry(0.085 * k, 0.034 * k, 10, 22), "chest", "top", V(0, 1.4 * k, -0.045 * k), [1.25, 0, 0], [1.2, 1, 0.75]);
    for (const s of [-1, 1]) part(new THREE.CylinderGeometry(0.004, 0.004, 0.13 * k, 6), "chest", "cord", V(s * 0.032 * k, 1.29 * k, front(1.29 * k) + 0.004));
  }
  if (o.topKind === "jacket") {
    // the shirt shows in a V from the collar to mid-chest, laid on the chest's curve; lapel edges a shade darker
    const vTop = 1.39 * k, vBot = 1.17 * k, half = (y) => 0.075 * k * ((y - vBot) / (vTop - vBot));
    decal("shirt", vBot, vTop, half, 0.003);
    for (const s of [-1, 1]) decal("lapel", vBot, vTop, (y) => half(y) + 0.016 * k, 0.0045, (y) => s * (half(y) + 0.008 * k), 0.016 * k);
  }
  if (o.botKind === "skirt") {
    const top = 0.985 * k, len = 0.4 * k, g = new THREE.LatheGeometry([0, 0.25, 0.5, 0.75, 1].map((t) => new THREE.Vector2(B.hip * k * (1.08 + 0.2 * t * t + 0.04 * Math.sin(Math.PI * t)), top - len * t)).reverse(), 28);
    const sk = g.clone(); g.dispose();
    const ps = sk.attributes.position; for (let i = 0; i < ps.count; i++) ps.setZ(i, ps.getZ(i) * B.depth * 1.25);
    sk.computeVertexNormals();
    part(sk, "hips", "bottom", V(0, 0, 0));
    const inner = sk.clone(); inner.scale(0.985, 1, 0.985); const ix = inner.index; if (ix) { const a = ix.array; for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 2]; a[i + 2] = t; } }
    inner.computeVertexNormals(); part(inner, "hips", "bottom", V(0, 0, 0)); // its inside, seen from below
  }
  // ---------- shoes: a rounded toe and a sole that follows it ----------
  for (const S of ["L", "R"]) {
    const f = at["ft" + S];
    part(new THREE.CapsuleGeometry(0.047 * k, 0.15 * k, 6, 12), "ft" + S, "shoe", V(f.x, f.y - 0.012 * k, f.z + 0.055 * k), [Math.PI / 2, 0, 0], [1.05, 1, 0.78]);
    part(new RoundedBoxGeometry(0.095 * k, 0.022 * k, 0.25 * k, 2, 0.01), "ft" + S, "sole", V(f.x, f.y - 0.047 * k, f.z + 0.055 * k));
  }
  // ---------- hands: palm, four fingers in one curved piece, a thumb that can close over them ----------
  if (o.hands !== false) for (const [s, S] of [[1, "L"], [-1, "R"]]) {
    const w = at["ha" + S];
    part(new THREE.CapsuleGeometry(0.03 * k, 0.04 * k, 4, 10), "ha" + S, "skin", V(w.x, w.y - 0.032 * k, w.z), [0, 0, 0], [1.25, 1, 0.85]);
    part(new THREE.CapsuleGeometry(0.026 * k, 0.045 * k, 4, 10), "fi" + S, "skin", V(w.x, w.y - 0.1 * k, w.z), [0, 0, 0], [1.3, 1, 0.58]);
    part(new THREE.CapsuleGeometry(0.0115 * k, 0.034 * k, 4, 8), "thu" + S, "skin", V(w.x - s * 0.031 * k, w.y - 0.052 * k, w.z + 0.012), [0, 0, -s * 0.28]);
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
    // a beard along the jaw, below the mouth, round the chin (not over the face)
    if (o.beard) {
      const bd = new THREE.SphereGeometry(R * 1.015, 22, 8, 0, Math.PI, Math.PI * 0.73, Math.PI * 0.27);
      const bp = bd.attributes.position; for (let i = 0; i < bp.count; i++) { let x = bp.getX(i) * 0.88, y = bp.getY(i), z = bp.getZ(i) * 0.98; const d = Math.max(0, -y / R); x *= 1 - 0.2 * d * d; bp.setXYZ(i, x, y, z * (1 + 0.06 * d)); }
      bd.computeVertexNormals(); part(bd, "head", "hair", headC.clone().add(V(0, -R * 0.02, R * 0.01)));
    }
    hair(part, o.hair?.style ?? "short", headC, R);
  }

  // ---------- one mesh ----------
  const geoms = [], mats = [];
  for (const [m, list2] of Object.entries(G)) if (list2.length) { geoms.push(mergeGeometries(list2)); mats.push(M[m]); }
  const geom = mergeGeometries(geoms, true);
  geom.computeBoundingSphere();
  const body = new THREE.SkinnedMesh(geom, mats);
  body.frustumCulled = false;
  body.add(bones.hips);
  const group = new THREE.Group(); group.add(body);
  body.updateMatrixWorld(true);
  body.bind(new THREE.Skeleton(list));

  const q = new THREE.Quaternion(), qp = new THREE.Quaternion(), d = V();
  /** Point a limb bone from world point `from` towards `to`. */
  const aim = (name, from, to) => {
    const b = bones[name];
    b.parent.getWorldQuaternion(qp);
    d.subVectors(to, from).normalize().applyQuaternion(qp.invert());
    b.quaternion.copy(q.setFromUnitVectors(b.userData.dir, d));
  };
  const hand = (S, curl) => {
    const s = S === "L" ? 1 : -1;
    bones["fi" + S].rotation.x = -curl * 1.45; // fingers roll forward into the palm
    bones["thu" + S].rotation.set(-curl * 0.6, 0, s * curl * 0.9); // the thumb closes across them
  };
  return {
    group, body, bones, at, aim, materials: M,
    lengths: { armU, armF, legT, legS },
    hands: { L: { curl: (c) => hand("L", c) }, R: { curl: (c) => hand("R", c) } },
    face: {
      setMouth(open, smile = 0.5) { bones.mouth.scale.set(0.55 + 0.25 * open + 0.2 * smile, 0.12 + open * 0.9, 1); bones.mouth.position.y = at.mouth.y - at.head.y - R * 0.06 * open; },
      setEyes(v) { bones.eyeL.scale.y = bones.eyeR.scale.y = Math.max(0.1, v); },
      setBrows(up) { for (const [s, S] of [[1, "L"], [-1, "R"]]) { bones["brow" + S].position.y = at["brow" + S].y - at.head.y + R * 0.07 * up; bones["brow" + S].rotation.z = s * -0.2 * up; } },
    },
    dispose() { geom.dispose(); for (const m of mats) m.dispose(); },
  };
}

/** Hair with a silhouette, as parts on the head bone. */
function hair(part, style, c, R) {
  const P = (x, y, z) => c.clone().add(V(x, y, z));
  const shell = (r, theta) => new THREE.SphereGeometry(r, 26, 12, 0, Math.PI * 2, 0, theta);
  // the hairline: lower at the back and sides than at the front
  const base = (m = "hair") => part(shell(R * 1.04, Math.PI * 0.56), "head", m, P(0, R * 0.03, -R * 0.06), [-0.42, 0, 0], [0.9, 1.04, 1]);
  switch (style) {
    case "bald": break;
    case "buzz": part(shell(R * 1.035, Math.PI * 0.52), "head", "hair", P(0, R * 0.01, -R * 0.05), [-0.42, 0, 0], [0.9, 1.02, 0.98]); break;
    case "short": base(); part(new THREE.SphereGeometry(R * 0.55, 12, 8), "head", "hair", P(R * 0.15, R * 0.72, R * 0.33), [0, 0, 0], [1.2, 0.5, 0.9]); break;
    case "curly": base(); for (let i = 0; i < 24; i++) { const a = i * 2.4, e = 0.15 + ((i * 7) % 24) / 24 * 1.1; part(new THREE.SphereGeometry(R * 0.26, 8, 6), "head", "hair", P(Math.cos(a) * Math.cos(e) * R * 0.92, R * 0.15 + Math.sin(e) * R * 0.85, Math.sin(a) * Math.cos(e) * R * 0.92 - R * 0.12)); } break;
    case "afro": part(new THREE.SphereGeometry(R * 1.42, 22, 16), "head", "hair", P(0, R * 0.62, -R * 0.78), [0, 0, 0], [1.05, 0.92, 0.9]); part(shell(R * 1.035, Math.PI * 0.52), "head", "hair", P(0, R * 0.01, -R * 0.05), [-0.42, 0, 0], [0.9, 1.02, 0.98]); break;
    case "bun": base(); part(new THREE.SphereGeometry(R * 0.42, 12, 10), "head", "hair", P(0, R * 1.0, -R * 0.45)); break;
    case "ponytail": base(); part(new THREE.SphereGeometry(R * 0.26, 10, 8), "head", "hair", P(0, R * 0.05, -R * 1.0)); part(new THREE.CapsuleGeometry(R * 0.24, R * 0.9, 4, 10), "head", "hair", P(0, -R * 0.62, -R * 1.02), [-0.12, 0, 0], [1, 1, 0.85]); break;
    case "long": base(); part(new THREE.CapsuleGeometry(R * 0.85, R * 1.5, 6, 14), "head", "hair", P(0, -R * 0.78, -R * 0.5), [0, 0, 0], [1.12, 1, 0.5]);
      for (const s of [-1, 1]) part(new THREE.CapsuleGeometry(R * 0.22, R * 1.3, 4, 10), "head", "hair", P(s * R * 0.74, -R * 0.75, -R * 0.28), [0.1, 0, 0], [1, 1, 0.75]); break;
    case "braids": base(); for (const s of [-1, 1]) for (let i = 0; i < 7; i++) part(new THREE.SphereGeometry(R * 0.17, 8, 6), "head", "hair", P(s * R * (0.7 - i * 0.01), -R * (0.15 + i * 0.3), R * (0.12 + i * 0.05))); break;
    case "beanie": base("hair"); part(shell(R * 1.1, Math.PI / 2), "head", "hat", P(0, R * 0.18, -R * 0.02), [-0.2, 0, 0], [0.92, 1.12, 1.0]); part(new THREE.TorusGeometry(R * 1.0, R * 0.17, 8, 30), "head", "hat", P(0, R * 0.22, -R * 0.04), [Math.PI / 2 - 0.2, 0, 0], [0.93, 1, 1]); break;
    case "cap": base(); part(shell(R * 1.07, Math.PI / 2), "head", "hat", P(0, R * 0.2, -R * 0.02), [0, 0, 0], [0.92, 0.82, 1.0]); part(new THREE.CylinderGeometry(R * 0.72, R * 0.72, R * 0.06, 20, 1, false, -Math.PI / 2, Math.PI), "head", "hat", P(0, R * 0.2, R * 0.82), [0.18, 0, 0], [1.15, 1, 1.15]); break;
  }
}
