// @ts-nocheck
// The lounge's people (see lounge3d/sheet/STYLE.md). Each person is ONE skinned mesh.
// The body is a single surface, not parts: it is defined as a distance field (shapes for the pelvis, belly, ribcage,
// shoulder girdle, neck, arms, hands and legs, blended smoothly into each other), so shoulders, armpits, the neck and
// the hips flow the way a body does, and turned into a mesh. Clothes are layers of their own with real thickness,
// cut at their hems: a lip at every hem and cuff, a ribbed band where there is one, folds at the elbows, bunching
// above a hoodie's hem, trousers stacking at the ankle. Shadow is baked into the creases (armpits, crotch, collar).
// Each vertex is skinned to the bones whose shapes it is made of, so joints bend without seams.
// The head, face, hair and shoes are parts on their bones. Original figures; no likeness of anyone.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";

// Surfaces are simplified with meshoptimizer (WebAssembly): edge collapses that keep the shape within ~1 mm, with
// open edges locked so nothing tears. Resolves when it is ready; bodies built before that are simply not simplified.
let simplifierReady = false, simplifierSettled = false;
export const figuresReady = MeshoptSimplifier.ready.then(() => { simplifierReady = true; }).catch(() => {}).finally(() => { simplifierSettled = true; });

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const mat = (color, roughness = 0.85, o = {}) => new THREE.MeshStandardMaterial({ color, roughness, vertexColors: true, ...o });
const cloth = (color) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.92, sheen: 1, sheenRoughness: 0.55, sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.3), vertexColors: true });
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);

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

/** Joint positions for height factor k. The bind pose has the arms out a little and the legs slightly apart, so
 * no hand or thigh touches anything it should not be joined to. Everything is linear in k. */
function joints(k, B) {
  const v = (x, y, z) => V(x * k, y * k, z * k), at = {}, R = 0.122;
  at.hips = v(0, 0.9, 0); at.spine = v(0, 1.06, 0); at.chest = v(0, 1.26, 0); at.neck = v(0, 1.41, 0); at.head = v(0, 1.48, 0);
  const hc = [0, 1.575, 0.005];
  at.headC = v(...hc);
  at.eyeL = v(hc[0] + R * 0.33, hc[1] + R * 0.08, hc[2] + R * 0.86); at.eyeR = v(hc[0] - R * 0.33, hc[1] + R * 0.08, hc[2] + R * 0.86);
  at.browL = v(hc[0] + R * 0.34, hc[1] + R * 0.31, hc[2] + R * 0.86); at.browR = v(hc[0] - R * 0.34, hc[1] + R * 0.31, hc[2] + R * 0.86);
  at.mouth = v(hc[0], hc[1] - R * 0.42, hc[2] + R * 0.86);
  const shX = B.shoulder - 0.04 * B.limb, a1 = 0.62, a2 = 0.45;
  for (const [s, S] of [[1, "L"], [-1, "R"]]) {
    const sh = [s * shX, 1.34, -0.01], el = [sh[0] + s * Math.sin(a1) * 0.3, sh[1] - Math.cos(a1) * 0.3, sh[2] - 0.02];
    const fd = V(s * Math.sin(a2), -Math.cos(a2), 0.1).normalize(), wr = [el[0] + fd.x * 0.27, el[1] + fd.y * 0.27, el[2] + fd.z * 0.27];
    at["sh" + S] = v(...sh); at["up" + S] = v(...sh); at["fo" + S] = v(...el); at["ha" + S] = v(...wr);
    at["fi" + S] = v(wr[0] + fd.x * 0.086, wr[1] + fd.y * 0.086, wr[2] + fd.z * 0.086); // the knuckles
    at["thu" + S] = v(wr[0] + fd.x * 0.02, wr[1] + fd.y * 0.02, wr[2] + fd.z * 0.02 + 0.022);
    const hp = [s * Math.min(0.08 * B.limb, B.hip * 0.5), 0.87, 0], kn = [hp[0] + s * 0.022, hp[1] - 0.43, 0.012], an = [kn[0] + s * 0.004, kn[1] - 0.41, -0.012];
    at["th" + S] = v(...hp); at["shin" + S] = v(...kn); at["ft" + S] = v(...an);
  }
  return at;
}

// ---------------------------------------------------------------- the body as a distance field

/** The shapes of a body (at k = 1), the bone each moves with, and what part of the body it is. */
function shapes(B, at, hands) {
  const P = [], lw = B.limb, d = B.depth;
  const cone = (a, b, r1, r2, bone, cls, t0 = 0, t1 = 1) => P.push({ sx: (a.x + b.x) / 2, sy: (a.y + b.y) / 2, sz: (a.z + b.z) / 2, sr: a.distanceTo(b) / 2 + Math.max(r1, r2), c: 0, ax: a.x, ay: a.y, az: a.z, bx: b.x - a.x, by: b.y - a.y, bz: b.z - a.z, bb: a.distanceToSquared(b), r1, r2, bone: BI[bone], cls, t0, t1 }) - 1;
  const ell = (c, rx, ry, rz, bone, cls) => P.push({ sx: c.x, sy: c.y, sz: c.z, sr: Math.max(rx, ry, rz), c: 1, cx: c.x, cy: c.y, cz: c.z, rx, ry, rz, bone: BI[bone], cls, t0: 0, t1: 0 }) - 1;
  const S = {};
  S.pelvis = ell(V(0, 0.9, 0.0), B.hip * 1.0, 0.115, B.hip * d * 0.98, "hips", "torso");
  S.glutes = ell(V(0, 0.86, -B.hip * d * 0.32), B.hip * 0.86, 0.095, B.hip * d * 0.72, "hips", "torso");
  S.belly = ell(V(0, 1.04, 0.004), B.waist * 1.02, 0.13, B.waist * d * 1.05, "spine", "torso");
  S.rib = ell(V(0, 1.22, 0.0), B.chest, 0.17, B.chest * d * 1.08, "chest", "torso");
  S.girdle = cone(V(-(B.shoulder - 0.05), 1.36, -0.012), V(B.shoulder - 0.05, 1.36, -0.012), 0.052, 0.052, "chest", "torso");
  S.neck = cone(V(0, 1.33, -0.008), V(0, 1.52, 0.012), 0.054, 0.049, "neck", "neck");
  S.arms = [];
  for (const [s, Sd] of [[1, "L"], [-1, "R"]]) {
    const sh = at["up" + Sd], el = at["fo" + Sd], wr = at["ha" + Sd], cls = "arm" + Sd, L1 = sh.distanceTo(el), L2 = el.distanceTo(wr), tE = L1 / (L1 + L2);
    const fd = wr.clone().sub(el).normalize(), side = V(-s, 0, 0); // towards the body
    const a = {
      up: cone(sh, el, 0.05 * lw, 0.039 * lw, "up" + Sd, cls, 0, tE),
      delt: ell(sh.clone().add(V(s * 0.016, -0.035, 0)), 0.052 * lw, 0.075, 0.056 * lw, "sh" + Sd, cls), // the shoulder: on its own bone, which takes part of every raise
      fo: cone(el, wr, 0.04 * lw, 0.028 * lw, "fo" + Sd, cls, tE, 1),
      tE, len: L1 + L2,
    };
    if (hands) {
      // the palm faces the body; the fingers are one shape; the thumb sits in front
      a.palm = ell(wr.clone().addScaledVector(fd, 0.046), 0.0155, 0.048, 0.038, "ha" + Sd, "hand");
      a.fing = ell(wr.clone().addScaledVector(fd, 0.1), 0.012, 0.043, 0.035, "fi" + Sd, "hand");
      const t0 = wr.clone().addScaledVector(fd, 0.025).add(V(0, 0, 0.03)).addScaledVector(side, 0.004);
      a.thumb = cone(t0, t0.clone().addScaledVector(fd, 0.05).add(V(0, 0, 0.012)).addScaledVector(side, 0.012), 0.0125, 0.0105, "thu" + Sd, "hand");
    }
    S.arms.push(a);
  }
  S.legs = [];
  for (const Sd of ["L", "R"]) {
    const hp = at["th" + Sd], kn = at["shin" + Sd], an = at["ft" + Sd], cls = "leg" + Sd, L1 = hp.distanceTo(kn), L2 = kn.distanceTo(an), tK = L1 / (L1 + L2);
    const r0 = Math.min(0.084 * lw, B.hip * 0.56);
    S.legs.push({
      th: cone(hp.clone().add(V(0, 0.03, 0)), kn, r0, 0.054 * lw, "th" + Sd, cls, 0, tK),
      sh: cone(kn, an, 0.052 * lw, 0.036 * lw, "shin" + Sd, cls, tK, 1),
      calf: ell(kn.clone().lerp(an, 0.3).add(V(0, 0, -0.016)), 0.05 * lw, 0.1, 0.054 * lw, "shin" + Sd, cls),
      len: L1 + L2,
    });
  }
  return { P, S, hands };
}

/** Distances to every shape at a point, into D (and the position along a limb into T). */
function dists(P, x, y, z, D, T) {
  for (let i = 0; i < P.length; i++) {
    const p = P[i], bx = x - p.sx, by = y - p.sy, bz = z - p.sz, far = Math.sqrt(bx * bx + by * by + bz * bz) - p.sr;
    if (far > 0.09) { D[i] = far; T[i] = 0; continue; } // far away: its bounding sphere is close enough
    if (p.c === 0) {
      const px = x - p.ax, py = y - p.ay, pz = z - p.az;
      const t = clamp((px * p.bx + py * p.by + pz * p.bz) / p.bb, 0, 1);
      const dx = px - p.bx * t, dy = py - p.by * t, dz = pz - p.bz * t;
      D[i] = Math.sqrt(dx * dx + dy * dy + dz * dz) - (p.r1 + (p.r2 - p.r1) * t);
      T[i] = p.t0 + (p.t1 - p.t0) * t;
    } else {
      const px = (x - p.cx) / p.rx, py = (y - p.cy) / p.ry, pz = (z - p.cz) / p.rz;
      const k0 = Math.sqrt(px * px + py * py + pz * pz), k1 = Math.sqrt((px / p.rx) ** 2 + (py / p.ry) ** 2 + (pz / p.rz) ** 2);
      D[i] = k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(p.rx, p.ry, p.rz);
      T[i] = 0;
    }
  }
}
/** The body's surface from the shapes: blended where a body blends, kept apart where it does not (leg from leg). */
function combine(S, D) {
  let u = smin(D[S.rib], D[S.girdle], 0.05);
  u = smin(u, D[S.neck], 0.035);
  for (const a of S.arms) {
    let d = smin(D[a.up], D[a.delt], 0.025);
    d = smin(d, D[a.fo], 0.02);
    if (a.palm !== undefined) { d = smin(d, D[a.palm], 0.014); d = smin(d, D[a.fing], 0.016); d = smin(d, D[a.thumb], 0.008); }
    u = smin(u, d, 0.03);
  }
  let lo = smin(D[S.belly], D[S.pelvis], 0.07);
  lo = smin(lo, D[S.glutes], 0.05);
  const t = smin(lo, u, 0.08);
  let best = 1e9;
  for (const l of S.legs) { let d = smin(D[l.th], D[l.sh], 0.02); d = smin(d, D[l.calf], 0.035); best = Math.min(best, smin(t, d, 0.045)); }
  return best;
}

/** A surface from a distance function over a box (naive surface nets, evaluated finely only near the surface). */
function* extract(fn, box, h) {
  const C = 4;
  const n = (lo, hi) => { const c = Math.ceil((hi - lo) / h / C) * C; return c + 1; };
  const nx = n(box[0], box[3]), ny = n(box[1], box[4]), nz = n(box[2], box[5]);
  const X = (i) => box[0] + i * h, Y = (j) => box[1] + j * h, Z = (k) => box[2] + k * h;
  const id = (i, j, k) => i + nx * (j + ny * k);
  const F = new Float32Array(nx * ny * nz), ev = new Uint8Array(nx * ny * nz); // ev: evaluated finely (near the surface)
  const cx = (nx - 1) / C + 1, cy = (ny - 1) / C + 1, cz = (nz - 1) / C + 1, G = new Float32Array(cx * cy * cz);
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) G[i + cx * (j + cy * k)] = fn(X(i * C), Y(j * C), Z(k * C));
  const band = C * h * 1.2;
  for (let k = 0; k < nz; k++) { yield; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const g = G[Math.round(i / C) + cx * (Math.round(j / C) + cy * Math.round(k / C))];
    const q = id(i, j, k); if (Math.abs(g) < band) { F[q] = fn(X(i), Y(j), Z(k)); ev[q] = 1; } else F[q] = g;
  } }
  const pos = [], vid = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1), cid = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    if (!ev[id(i, j, k)]) continue; // far from the surface: nothing here
    let m = 0;
    for (let c = 0; c < 8; c++) { v[c] = F[id(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))]; if (v[c] < 0) m |= 1 << c; }
    if (m === 0 || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const [a, b] of E) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]);
      sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; sz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t; cnt++;
    }
    vid[cid(i, j, k)] = pos.length / 3;
    pos.push(X(i) + (sx / cnt) * h, Y(j) + (sy / cnt) * h, Z(k) + (sz / cnt) * h);
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    if (!ev[id(i, j, k)]) continue;
    const f0 = F[id(i, j, k)] < 0;
    if (j > 0 && k > 0 && f0 !== (F[id(i + 1, j, k)] < 0)) quad(vid[cid(i, j - 1, k - 1)], vid[cid(i, j, k - 1)], vid[cid(i, j, k)], vid[cid(i, j - 1, k)], f0);
    if (i > 0 && k > 0 && f0 !== (F[id(i, j + 1, k)] < 0)) quad(vid[cid(i - 1, j, k - 1)], vid[cid(i - 1, j, k)], vid[cid(i, j, k)], vid[cid(i, j, k - 1)], f0);
    if (i > 0 && j > 0 && f0 !== (F[id(i, j, k + 1)] < 0)) quad(vid[cid(i - 1, j - 1, k)], vid[cid(i, j - 1, k)], vid[cid(i, j, k)], vid[cid(i - 1, j, k)], f0);
  }
  return { pos, idx };
}

// ---------------------------------------------------------------- building, a slice at a time
// Making a body is real work (a few hundred ms per piece on a laptop), so it never blocks a frame: every piece is a
// generator, run in slices of a few ms between frames. Pieces are shared: the skin per build, a top per build and
// top, a bottom per build and bottom; a person combines them. Until a person's body is ready, they are not shown.
const Q = [];
let pumping = false;
function pump() {
  if (!simplifierSettled) { figuresReady.then(() => setTimeout(pump, 0)); return; } // start once the simplifier is ready
  const end = performance.now() + 7;
  while (Q.length && performance.now() < end) { const j = Q[0], r = j.it.next(); if (r.done) { Q.shift(); j.finish(r.value); } }
  if (Q.length) setTimeout(pump, 0); else pumping = false;
}
/** A job: `gen` is a generator; `first` puts it ahead of the others (the DJs); `sync` runs it now. */
function job(gen, first = false, sync = false) {
  const j = { done: false, value: null, cbs: [], it: gen, finish(v) { j.done = true; j.value = v; for (const cb of j.cbs) cb(v); j.cbs = []; } };
  if (sync) { let r; while (!(r = gen.next()).done); j.finish(r.value); return j; }
  if (first) Q.unshift(j); else Q.push(j);
  if (!pumping) { pumping = true; setTimeout(pump, 0); }
  return j;
}
const when = (jobs, cb) => { let n = jobs.length; if (!n) return cb(); for (const j of jobs) { const go = () => { if (--n === 0) cb(); }; if (j.done) go(); else j.cbs.push(go); } };
/** Move a job (and what it waits on) to the front of the queue. */
const hurry = (j) => { const i = Q.indexOf(j); if (i > 0) { Q.splice(i, 1); Q.unshift(j); } };

const FIELDS = new Map();
/** The distance fields of a body and an outfit (at k = 1). */
function fieldsFor(B, buildName, topKind, botKind, hands) {
  const key = [buildName, topKind, botKind, hands].join("|");
  if (FIELDS.has(key)) return FIELDS.get(key);
  const at = joints(1, B), { P, S } = shapes(B, at, hands);
  const D = new Float64Array(P.length), T = new Float64Array(P.length);
  const body = (x, y, z) => { dists(P, x, y, z, D, T); return combine(S, D); };
  const near = () => { let b = 0; for (let i = 1; i < D.length; i++) if (D[i] < D[b]) b = i; return b; };
  const armOf = (cls) => S.arms[cls === "armL" ? 0 : 1], legOf = (cls) => S.legs[cls === "legL" ? 0 : 1];

  // the outfit
  const sleeve = topKind === "tee" ? 0.36 : 0.93;
  const hemY = topKind === "jacket" ? (botKind === "skirt" ? 0.965 : 0.9) : topKind === "tee" ? 0.93 : 0.94, collarY = 1.4;
  const thickT = topKind === "hoodie" ? 0.015 : topKind === "jacket" ? 0.013 : 0.011;
  const cover = botKind === "pants" ? 1 : botKind === "shorts" ? 0.4 : 0, waistY = 0.985, thickB = botKind === "shorts" ? 0.005 : 0.0035;
  const ribbed = topKind === "hoodie" || topKind === "long";
  // the hood, down: a soft roll round the back of the neck and a fold lying on the upper back
  const hoodD = (x, y, z) => {
    const cy = 1.415, cz = -0.012, a = 0.25, ry = (y - cy) * Math.cos(a) - (z - cz) * Math.sin(a), rz = (y - cy) * Math.sin(a) + (z - cz) * Math.cos(a);
    const q = Math.sqrt(x * x / 1.15 + rz * rz) - 0.09, tor = Math.sqrt(q * q + ry * ry) - 0.032;
    const back = (() => { const px = x / 0.1, py = (y - 1.35) / 0.075, pz = (z + 0.1) / 0.042, k0 = Math.sqrt(px * px + py * py + pz * pz), k1 = Math.sqrt((px / 0.1) ** 2 + (py / 0.075) ** 2 + (pz / 0.042) ** 2); return (k0 * (k0 - 1)) / k1; })();
    return smin(tor + Math.max(0, z) * 0.35, back, 0.03); // thinner at the front, where it lies flat round the neckline
  };
  // A garment's edge is not cut: the cloth tapers in under the skin past its hem, so the edge is wherever cloth and
  // skin meet, which the GPU draws as a clean line. Just inside the edge the cloth rolls into a lip (or a ribbed band).
  const fit = (e, thick, lip, band) => {
    const t = -0.007 + (thick + 0.007) * sstep(-0.026, 0.002, e); // e: how far inside the garment (m); < 0 outside it
    return t + lip * sstep(-0.006, 0.004, e) * (1 - sstep(band, band + 0.01, e));
  };
  // the neckline goes round the neck, a little lower at the front (> 0: inside the garment)
  const neckline = (x, y, z) => Math.sqrt(x * x + (z > 0 ? z * 0.72 : z * 1.05) ** 2) - (topKind === "hoodie" ? 0.07 : topKind === "jacket" ? 0.078 : 0.074) + Math.max(0, 1.36 - y) * 2;
  const topSolid = (x, y, z) => {
    const d = body(x, y, z), i = near(), cls = P[i].cls;
    let e = -1, w = 0, lip = 0.0022, band = 0.022;
    if (cls === "torso" || ((cls === "legL" || cls === "legR") && y > hemY - 0.05)) {
      e = y - hemY;
      if (ribbed) { lip = 0.0032; band = 0.032; if (topKind === "hoodie" && e > 0.04 && e < 0.15) w += 0.0035 * Math.sin(((e - 0.04) / 0.042) * Math.PI * 2) * (1 - (e - 0.04) / 0.11); }
      if (y > 1.3) { const ec = neckline(x, y, z); if (ec < e) { e = ec; lip = 0; band = 0.02; } }
    } else if (cls === "neck") { e = neckline(x, y, z); lip = 0; band = 0.02; }
    else if (cls === "armL" || cls === "armR") {
      const a = armOf(cls), t = D[a.fo] < D[a.up] ? T[a.fo] : T[a.up]; e = (sleeve - t) * a.len;
      if (ribbed) { lip = 0.003; band = 0.03; }
      if (sleeve > 0.9) { const s2 = (t - a.tE) * a.len, m = Math.exp(-((s2 / 0.055) ** 2)); w += 0.0017 * m * Math.sin((s2 / 0.05) * Math.PI * 2 + 0.6); }
    }
    let solid = Math.max(d - fit(e, thickT, lip, band) - w * sstep(0, 0.02, e), -e - 0.045);
    if (topKind === "hoodie") solid = Math.min(solid, hoodD(x, y, z));
    return solid;
  };
  const botSolid = (x, y, z) => {
    const d = body(x, y, z), i = near(), cls = P[i].cls;
    let e = -1, w = 0, lip = 0.002, band = 0.035;
    if (cls === "torso") e = waistY - y;
    else if (cls === "legL" || cls === "legR") {
      if (cover === 0) return 1;
      const l = legOf(cls), t = D[l.sh] < D[l.th] ? T[l.sh] : T[l.th]; e = (cover - t) * l.len;
      if (cover >= 1) { e = 1; const ea = (1 - t) * l.len; if (ea < 0.13) w += 0.0042 * Math.sin((ea / 0.042) * Math.PI * 2) * (1 - ea / 0.13); }
      else { lip = 0.0028; band = 0.024; }
    } else return 1;
    return Math.max(d - fit(e, thickB, lip, band) - w, -e - 0.045);
  };

  const h = 0.0155;
  const cuts = hands ? S.arms.map((a, i) => { const Sd = i ? "R" : "L", wr = at["ha" + Sd], fd = wr.clone().sub(at["fo" + Sd]).normalize(); return { wr, fd, p0: wr.clone().addScaledVector(fd, -0.02) }; }) : [];
  const side = (c, x, y, z) => (x - c.p0.x) * c.fd.x + (y - c.p0.y) * c.fd.y + (z - c.p0.z) * c.fd.z; // > 0: the hand's side
  const near2 = (c, x, y, z, r) => (x - c.wr.x) ** 2 + (y - c.wr.y) ** 2 + (z - c.wr.z) ** 2 < r * r;
  const bodyCut = (x, y, z) => { let d = body(x, y, z); for (const c of cuts) if (near2(c, x, y, z, 0.2)) d = Math.max(d, side(c, x, y, z)); return d; };
  const handOf = (c) => (x, y, z) => (near2(c, x, y, z, 0.2) ? Math.max(body(x, y, z), -side(c, x, y, z)) : 1);
  const X = 0.62;
  /** Bone weights at a point: the bones of the shapes it is nearest, as the surfaces are skinned. */
  const weightsAt = (x, y, z, only = null) => {
    dists(P, x, y, z, D, T);
    if (only) for (let i = 0; i < D.length; i++) if (!only.includes(P[i].cls)) D[i] = 1e9;
    // an arm and the torso share weight only round the shoulder; elsewhere each keeps to its own bones
    let i0 = 0; for (let i = 1; i < D.length; i++) if (D[i] < D[i0]) i0 = i;
    const c0 = P[i0].cls, isArm = (c) => c === "armL" || c === "armR";
    const shL = at.upL, shR = at.upR, dSh = Math.sqrt(Math.min((x - shL.x) ** 2 + (y - shL.y) ** 2 + (z - shL.z) ** 2, (x - shR.x) ** 2 + (y - shR.y) ** 2 + (z - shR.z) ** 2));
    const apart = 0.06 * sstep(0.06, 0.16, dSh); // fades in away from the shoulder, so weights change smoothly
    if (apart > 0) for (let i = 0; i < D.length; i++) { const c = P[i].cls; if (isArm(c0) ? !isArm(c) && c !== "hand" : isArm(c) && c0 !== "hand") D[i] += apart; }
    let m = 1e9; for (let i = 0; i < D.length; i++) m = Math.min(m, D[i]);
    const wb = new Map();
    for (let i = 0; i < D.length; i++) { const wi = D[i] - m > 0.03 ? 0 : Math.exp(-(D[i] - m) / 0.013); if (wi > 0.01) wb.set(P[i].bone, (wb.get(P[i].bone) || 0) + wi); }
    const top = [...wb.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s3, q) => s3 + q[1], 0);
    return top.map(([b, w2]) => [b, w2 / sum]);
  };
  const hasBot = cover > 0 || botKind === "skirt";
  const covered = (x, y, z) => topSolid(x, y, z) < -0.0025 || (hasBot ? botSolid(x, y, z) < -0.0025 : false);
  const onPlane = (v) => { for (const c of cuts) if (near2(c, v[0], v[1], v[2], 0.2)) { const sd = side(c, v[0], v[1], v[2]); if (Math.abs(sd) < 0.012) { v[0] -= c.fd.x * sd; v[1] -= c.fd.y * sd; v[2] -= c.fd.z * sd; return true; } } return false; };
  /** Where the top's surface is, coming in from the front at (x, y). */
  const onTop = (x, y) => { let z = 0.3; for (let i = 0; i < 60; i++) { const d = topSolid(x, y, z); if (d < 0.0004) break; z -= Math.max(d, 0.0008); } return z; };
  const F = { at, P, S, D, T, body, topSolid, botSolid, sleeve, neckR: topKind === "hoodie" ? 0.07 : topKind === "jacket" ? 0.078 : 0.074, topKind, weightsAt, bodyCut, handOf, cuts, onPlane, covered, hasBot, h, X, waistY, botKind, onTop };
  FIELDS.set(key, F);
  return F;
}

/** One surface, as indexed data: positions moved onto the surface, normals, baked crease shadow, bone weights,
 * and which vertices to drop (`cull`). */
function* surface(F, fn, box, hh, cull, nfn = fn, snap = null) {
  const { P, D, T } = F;
  const it = extract(fn, box, hh); let r; while (!(r = it.next()).done) yield;
  const { pos, idx } = r.value;
  const n = pos.length / 3, nor = new Float32Array(n * 3), col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), e = 0.0015;
  const keep = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    if ((v & 255) === 255) yield;
    let x = pos[3 * v], y = pos[3 * v + 1], z = pos[3 * v + 2];
    const g = (f) => { const a = f(x + e, y - e, z - e), b = f(x - e, y - e, z + e), c = f(x - e, y + e, z - e), d2 = f(x + e, y + e, z + e); const gx = a - b - c + d2, gy = -a - b + c + d2, gz = -a + b - c + d2, l = Math.hypot(gx, gy, gz) || 1; return [gx / l, gy / l, gz / l]; };
    let [gx, gy, gz] = g(fn); const d0 = fn(x, y, z);
    if (Math.abs(d0) < hh) { x -= gx * d0; y -= gy * d0; z -= gz * d0; }
    if (snap) { const vv = [x, y, z]; if (snap(vv)) [x, y, z] = vv; }
    if (nfn !== fn) [gx, gy, gz] = g(nfn);
    pos[3 * v] = x; pos[3 * v + 1] = y; pos[3 * v + 2] = z; nor[3 * v] = gx; nor[3 * v + 1] = gy; nor[3 * v + 2] = gz;
    // shadow in the creases: how much of the space just off the surface is taken
    let occ = 0, wgt = 0.5;
    for (let s2 = 1; s2 <= 3; s2++) { const dist = s2 * 0.018, dd = nfn(x + gx * dist, y + gy * dist, z + gz * dist); occ += wgt * Math.max(0, (dist - dd) / dist); wgt *= 0.5; }
    const ao = 1 - clamp(occ * 1.45, 0, 0.62);
    col[3 * v] = col[3 * v + 1] = col[3 * v + 2] = ao;
    // skinned to the bones whose shapes it is made of
    F.weightsAt(x, y, z).forEach(([b, w2], j) => { si[4 * v + j] = b; sw[4 * v + j] = w2; });
    keep[v] = cull && cull(x, y, z) ? 0 : 1;
  }
  // faces turned outwards
  const out = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (!keep[a] && !keep[b] && !keep[c]) continue;
    const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2], vx = pos[3 * c] - pos[3 * a], vy = pos[3 * c + 1] - pos[3 * a + 1], vz = pos[3 * c + 2] - pos[3 * a + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    const dn = fx * (nor[3 * a] + nor[3 * b] + nor[3 * c]) + fy * (nor[3 * a + 1] + nor[3 * b + 1] + nor[3 * c + 1]) + fz * (nor[3 * a + 2] + nor[3 * b + 2] + nor[3 * c + 2]);
    if (dn >= 0) out.push(a, b, c); else out.push(a, c, b);
  }
  const P32 = new Float32Array(pos);
  let ix = new Uint32Array(out);
  if (simplifierReady && ix.length > 300) {
    const [simple] = MeshoptSimplifier.simplify(ix, P32, 3, Math.floor(ix.length * 0.2 / 3) * 3, 0.0011, ["LockBorder", "ErrorAbsolute"]);
    ix = simple;
  }
  return { pos: P32, nor, col, si, sw, idx: ix };
}
const join = (parts) => { // indexed surfaces into one
  const n = parts.reduce((a, p) => a + p.pos.length / 3, 0), r = { pos: new Float32Array(n * 3), nor: new Float32Array(n * 3), col: new Float32Array(n * 3), si: new Uint16Array(n * 4), sw: new Float32Array(n * 4), idx: [] };
  let o = 0; for (const p of parts) { r.pos.set(p.pos, o * 3); r.nor.set(p.nor, o * 3); r.col.set(p.col, o * 3); r.si.set(p.si, o * 4); r.sw.set(p.sw, o * 4); for (let i = 0; i < p.idx.length; i++) r.idx.push(p.idx[i] + o); o += p.pos.length / 3; }
  return r;
};
/** Triangles of a surface, minus those with every corner hidden (`hidden(x, y, z)`), as a non-indexed geometry. */
function* toGeometry(sf, hidden) {
  const n = sf.pos.length / 3, hide = new Uint8Array(n);
  if (hidden) for (let v = 0; v < n; v++) { if ((v & 511) === 511) yield; hide[v] = hidden(sf.pos[3 * v], sf.pos[3 * v + 1], sf.pos[3 * v + 2]) ? 1 : 0; }
  // keep the triangles with a visible corner, and only the vertices they use (indexed: each vertex skinned once)
  const remap = new Int32Array(n).fill(-1), idx = []; let m = 0;
  for (let t = 0; t < sf.idx.length; t += 3) {
    const a = sf.idx[t], b = sf.idx[t + 1], c = sf.idx[t + 2];
    if (hide[a] && hide[b] && hide[c]) continue;
    for (const v of [a, b, c]) { if (remap[v] < 0) remap[v] = m++; idx.push(remap[v]); }
  }
  const pos = new Float32Array(m * 3), nor = new Float32Array(m * 3), col = new Float32Array(m * 3), si = new Uint16Array(m * 4), sw = new Float32Array(m * 4);
  for (let v = 0; v < n; v++) { const j = remap[v]; if (j < 0) continue; for (let q = 0; q < 3; q++) { pos[3 * j + q] = sf.pos[3 * v + q]; nor[3 * j + q] = sf.nor[3 * v + q]; col[3 * j + q] = sf.col[3 * v + q]; } for (let q = 0; q < 4; q++) { si[4 * j + q] = sf.si[4 * v + q]; sw[4 * j + q] = sf.sw[4 * v + q]; } }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4)); g.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  g.setIndex(idx);
  return g;
}

const PIECES = new Map();
const piece = (key, make, first, sync) => { let j = PIECES.get(key); if (!j) { j = job(make(), first, sync); PIECES.set(key, j); } else if (first) hurry(j); return j; };
/** The skin (with hands, unless the caller brings its own), a top and a bottom for a build, shared between people. */
function pieces(B, buildName, topKind, botKind, hands, first, sync) {
  const F = fieldsFor(B, buildName, topKind, botKind, hands);
  const skin = piece(["skin", buildName, hands].join("|"), function* () {
    const parts = [yield* surface(F, F.bodyCut, [-F.X, -0.02, -0.22, F.X, 1.56, 0.24], F.h, null, F.body, F.onPlane)];
    for (const c of F.cuts) parts.push(yield* surface(F, F.handOf(c), [c.wr.x - 0.18, c.wr.y - 0.18, c.wr.z - 0.18, c.wr.x + 0.18, c.wr.y + 0.18, c.wr.z + 0.18], 0.0065, null, F.body, F.onPlane));
    return join(parts);
  }, first, sync);
  const top = piece(["top", buildName, topKind, topKind === "jacket" && botKind === "skirt"].join("|"), function* () {
    return yield* surface(F, F.topSolid, [-F.X, 0.6, -0.22, F.X, 1.5, 0.24], F.h, (x, y, z) => F.body(x, y, z) < -0.0005);
  }, first, sync);
  const bottom = F.hasBot ? piece(["bottom", buildName, botKind].join("|"), function* () {
    return yield* surface(F, F.botSolid, [-0.32, botKind === "pants" ? -0.02 : 0.5, -0.22, 0.32, F.waistY + 0.02, 0.22], F.h, (x, y, z) => F.body(x, y, z) < -0.0005);
  }, first, sync) : null;
  return { F, skin, top, bottom };
}
const OUTFITS = new Map();
/** A person's body geometry: the shared pieces, with what each outfit hides taken out. */
function outfit(B, buildName, topKind, botKind, hands, first, sync) {
  const key = [buildName, topKind, botKind, hands].join("|");
  let j = OUTFITS.get(key);
  if (j) { if (first) hurry(j); return j; }
  const pc = pieces(B, buildName, topKind, botKind, hands, first, sync), F = pc.F;
  const deps = [pc.skin, pc.top, pc.bottom].filter(Boolean);
  // waits for its pieces (each yield, while one is not ready, hands the slice back), then culls
  j = job((function* () {
    while (!deps.every((d) => d.done)) { for (const d of deps) if (!d.done) hurry(d); yield; }
    return {
      skin: yield* toGeometry(pc.skin.value, F.covered),
      top: yield* toGeometry(pc.top.value, null),
      bottom: pc.bottom ? yield* toGeometry(pc.bottom.value, (x, y, z) => F.topSolid(x, y, z) < -0.0008) : null,
      F,
    };
  })(), first, sync);
  OUTFITS.set(key, j);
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
  const oj = outfit(B, buildName, topKind, botKind, hands, !!o.first, !!o.sync);
  when([oj], () => {
    if (!alive) return;
    const out = oj.value;
    for (const [m, g] of [["skin", out.skin], ["top", out.top], ["bottom", out.bottom]]) if (g) { const c = g.clone(); c.scale(k, k, k); G[m].push(c); }
    dress(out.F);
    const { g, mats } = assemble();
    body.geometry.dispose(); body.geometry = g; body.material = mats;
    body.visible = true; fig.ready = true;
    fig.onReady?.();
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
