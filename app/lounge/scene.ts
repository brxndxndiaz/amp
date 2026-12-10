// @ts-nocheck
// The lounge: a bedroom DJ's room at night. Units are metres; the floor is y = 0, the back wall z = -2.2.
// The DJ stands behind the desk facing the room (+z); their left hand is +x, so deck A sits on the +x side.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { floorTex, wallTex, skyTex, rugTex, sleeveTex, fabricTex, rnd } from "./tex.js";

export const COL = { a: new THREE.Color("#FF7A3D"), b: new THREE.Color("#4D7CFF"), warm: new THREE.Color("#ffb070") };
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...o });
const glowMat = (color, k = 3) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), toneMapped: false });
function m(geo, mat, x = 0, y = 0, z = 0, parent) { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; parent?.add(o); return o; }
const box = (w, h, d, r = 0.004) => (r ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d));

export function buildRoom(scene, { phone }) {
  const R = {};
  // ---------- shell ----------
  const floor = m(new THREE.PlaneGeometry(8, 7), std(0xffffff, { map: floorTex(), roughness: 0.55 }), 0, 0, -0.5, scene); floor.rotation.x = -Math.PI / 2; floor.castShadow = false;
  const wallMat = std(0xffffff, { map: wallTex(), roughness: 0.95 });
  const back = m(new THREE.PlaneGeometry(8, 3), wallMat, 0, 1.5, -2.2, scene); back.castShadow = false;
  const left = m(new THREE.PlaneGeometry(7, 3), wallMat, -3.3, 1.5, -0.5, scene); left.rotation.y = Math.PI / 2; left.castShadow = false;
  const right = m(new THREE.PlaneGeometry(7, 3), wallMat, 3.3, 1.5, -0.5, scene); right.rotation.y = -Math.PI / 2; right.castShadow = false;
  const ceil = m(new THREE.PlaneGeometry(8, 7), std(0x1a1218), 0, 2.95, -0.5, scene); ceil.rotation.x = Math.PI / 2;
  const skirt = std(0x24181f);
  m(box(6.6, 0.1, 0.02, 0), skirt, 0, 0.05, -2.19, scene);
  const rug = m(new THREE.CircleGeometry(1.5, 64), std(0xffffff, { map: rugTex(), roughness: 1 }), 0.1, 0.004, -0.7, scene); rug.rotation.x = -Math.PI / 2; rug.castShadow = false;

  // ---------- window with the city at night ----------
  {
    const g = new THREE.Group(); g.position.set(-1.85, 1.5, -2.19); scene.add(g);
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.15), new THREE.MeshBasicMaterial({ map: skyTex(), toneMapped: true }));
    sky.position.z = 0.005; g.add(sky); R.sky = sky;
    const frame = std(0x1b1418, { roughness: 0.6 });
    for (const [w, h, x, y] of [[1.1, 0.05, 0, 0.6], [1.1, 0.05, 0, -0.6], [0.05, 1.25, -0.53, 0], [0.05, 1.25, 0.53, 0], [0.03, 1.15, 0, 0], [1.0, 0.03, 0, 0.12]]) m(box(w, h, 0.06, 0.005), frame, x, y, 0.03, g);
    m(box(1.24, 0.04, 0.2, 0.006), std(0x2a1d1a, { roughness: 0.5 }), 0, -0.64, 0.09, g); // sill
    plant(g, 0.28, -0.62, 0.11, 0.55, 21);
    R.windowLight = new THREE.PointLight(0x6a60ff, 0.4, 4, 2); R.windowLight.position.set(-1.85, 1.5, -1.8); scene.add(R.windowLight);
  }

  // ---------- acoustic panels behind the DJ, either side of the lamp sign ----------
  {
    const mats = [std(0xffffff, { map: fabricTex("#2b2230"), roughness: 1 }), std(0xffffff, { map: fabricTex("#3a2532"), roughness: 1 })];
    for (const side of [-1, 1]) for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) {
      m(box(0.38, 0.38, 0.05, 0.015), mats[(r + c) % 2], side * (0.62 + c * 0.42), 1.25 + r * 0.42, -2.17, scene);
    }
  }

  // ---------- amp's lamp sign in neon: the A half and the B half, as in the app ----------
  {
    const g = new THREE.Group(); g.position.set(0, 2.08, -2.14); scene.add(g);
    m(box(0.82, 0.5, 0.02, 0.01), std(0x120e14, { roughness: 0.3, metalness: 0.2, transparent: true, opacity: 0.85 }), 0, 0, -0.01, g);
    const r = 0.16, tube = 0.011;
    R.neon = [];
    for (const [side, col] of [[-1, COL.a], [1, COL.b]]) {
      const mat = glowMat(col, 1);
      const arc = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 10, 64, Math.PI), mat);
      arc.rotation.z = side < 0 ? Math.PI / 2 : -Math.PI / 2; arc.position.set(side * 0.03, 0, 0.012); g.add(arc);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(tube, tube, r * 2, 10), mat); bar.position.set(side * 0.03, 0, 0.012); g.add(bar);
      R.neon.push({ mat, col });
    }
    R.signLight = new THREE.PointLight(0xffffff, 0, 2.5, 2); R.signLight.position.set(0, 2.08, -1.9); scene.add(R.signLight);
  }

  // ---------- fairy lights in three swoops along the top of the back wall ----------
  {
    const pts = [], q = rnd(9);
    for (let s = 0; s < 3; s++) for (let k = 0; k <= 13; k++) { const t = k / 13, x = -3.1 + s * 2.07 + t * 2.07; pts.push(new THREE.Vector3(x, 2.66 - Math.sin(t * Math.PI) * 0.2, -2.15 + q() * 0.01)); }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x0a0808 })); scene.add(line);
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), pts.length);
    pts.forEach((p, i) => { const o = new THREE.Object3D(); o.position.copy(p).add(new THREE.Vector3(0, -0.02, 0.012)); o.updateMatrix(); bulbs.setMatrixAt(i, o.matrix); bulbs.setColorAt(i, new THREE.Color(1, 1, 1)); });
    scene.add(bulbs); R.bulbs = bulbs;
  }

  // ---------- record shelf: a 3 × 3 cube shelf full of records, one sleeve face out, a lava lamp ----------
  {
    const g = new THREE.Group(); g.position.set(1.95, 0, -2.0); scene.add(g);
    const wood = std(0x2c2024, { roughness: 0.7 }), cs = 0.36, t = 0.025, W = cs * 3 + t * 4, H = W;
    for (let i = 0; i <= 3; i++) { m(box(t, H, 0.38, 0.003), wood, -W / 2 + t / 2 + i * (cs + t), H / 2 + 0.05, 0, g); m(box(W, t, 0.38, 0.003), wood, 0, 0.05 + t / 2 + i * (cs + t), 0, g); }
    m(box(W, H, 0.01, 0), wood, 0, H / 2 + 0.05, -0.185, g);
    const q = rnd(4), recGeo = new THREE.BoxGeometry(0.006, 0.31, 0.31), recs = [], cols = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const cx = -W / 2 + t + c * (cs + t) + cs / 2, cy = 0.05 + t + r * (cs + t);
      if (r === 1 && c === 1) { // face-out sleeve
        const s = m(new THREE.PlaneGeometry(0.31, 0.31), std(0xffffff, { map: sleeveTex(), roughness: 0.6 }), cx, cy + 0.165, 0.05, g); s.rotation.x = -0.12; continue;
      }
      if (r === 2 && c === 2) { R.lava = lavaLamp(g, cx, cy, 0); continue; }
      const n = 30 + Math.floor(q() * 18), lean = q() < 0.5 ? 0 : 0.12;
      for (let k = 0; k < n; k++) { const o = new THREE.Object3D(); o.position.set(cx - cs / 2 + 0.01 + k * ((cs - 0.06) / n) + 0.005, cy + 0.158, 0.0); o.rotation.z = k > n - 4 ? lean : 0; o.updateMatrix(); recs.push(o.matrix.clone()); cols.push(new THREE.Color().setHSL(q(), 0.25 + q() * 0.35, 0.12 + q() * 0.28)); }
    }
    const inst = new THREE.InstancedMesh(recGeo, std(0xffffff, { roughness: 0.6 }), recs.length);
    recs.forEach((mx, i) => { inst.setMatrixAt(i, mx); inst.setColorAt(i, cols[i]); }); inst.castShadow = inst.receiveShadow = true; g.add(inst);
    plant(g, -0.3, H + 0.05, 0, 0.45, 33);
    R.shelfLight = new THREE.PointLight(0xffb27a, 0.9, 2.2, 2); R.shelfLight.position.set(1.95, 1.4, -1.3); scene.add(R.shelfLight);
  }

  // ---------- floor lamp ----------
  {
    const g = new THREE.Group(); g.position.set(-2.75, 0, -1.25); scene.add(g);
    const metal = std(0x1c1a1e, { roughness: 0.4, metalness: 0.6 });
    m(new THREE.CylinderGeometry(0.16, 0.18, 0.03, 24), metal, 0, 0.015, 0, g);
    m(new THREE.CylinderGeometry(0.012, 0.012, 1.45, 8), metal, 0, 0.75, 0, g);
    const shade = m(new THREE.CylinderGeometry(0.14, 0.24, 0.3, 32, 1, true), std(0xf0d8b0, { side: THREE.DoubleSide, emissive: 0xffa860, emissiveIntensity: 0.9, roughness: 1 }), 0, 1.55, 0, g);
    shade.castShadow = false;
    R.lamp = new THREE.PointLight(0xffa860, 2.2, 7, 1.6); R.lamp.position.set(-2.75, 1.5, -1.25); scene.add(R.lamp);
  }

  // ---------- a low sofa along the left wall and a plant in the corner ----------
  {
    const g = new THREE.Group(); g.position.set(-2.85, 0, 0.55); g.rotation.y = Math.PI / 2; scene.add(g);
    const fab = std(0xffffff, { map: fabricTex("#5a4a52"), roughness: 1 });
    m(box(1.9, 0.38, 0.8, 0.06), fab, 0, 0.25, 0, g); m(box(1.9, 0.45, 0.18, 0.06), fab, 0, 0.6, -0.33, g);
    for (const s of [-1, 1]) m(box(0.18, 0.55, 0.8, 0.06), fab, s * 0.95, 0.3, 0, g);
    m(box(0.42, 0.36, 0.14, 0.07), std(0xb8865a, { roughness: 1 }), -0.55, 0.6, -0.18, g).rotation.z = 0.15;
    plant(scene, -1.25, 0, -1.95, 1.0, 57);
  }

  R.booth = buildBooth(scene);
  return R;
}

function plant(parent, x, y, z, size, seed) {
  const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g);
  m(new THREE.CylinderGeometry(0.09 * size, 0.07 * size, 0.18 * size, 20), std(0xb8673e, { roughness: 0.9 }), 0, 0.09 * size, 0, g);
  const q = rnd(seed), leaf = new THREE.Shape(); leaf.moveTo(0, 0); leaf.bezierCurveTo(0.06, 0.05, 0.07, 0.17, 0, 0.24); leaf.bezierCurveTo(-0.07, 0.17, -0.06, 0.05, 0, 0);
  const geo = new THREE.ShapeGeometry(leaf, 6), mat = std(0x3f6a3a, { side: THREE.DoubleSide, roughness: 0.7 });
  for (let i = 0; i < 9; i++) { const l = new THREE.Mesh(geo, mat); l.castShadow = true; const a = q() * Math.PI * 2; l.position.set(0, 0.16 * size, 0); l.rotation.set(-0.3 - q() * 0.9, a, 0, "YXZ"); l.scale.setScalar(size * (0.9 + q() * 0.7)); g.add(l); }
  return g;
}

function lavaLamp(parent, x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g);
  const metal = std(0x3a3036, { metalness: 0.7, roughness: 0.35 });
  m(new THREE.CylinderGeometry(0.035, 0.06, 0.08, 20), metal, 0, 0.04, 0, g);
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 0.2, 20), new THREE.MeshStandardMaterial({ color: 0x3a1020, emissive: 0x6a1830, emissiveIntensity: 0.6, transparent: true, opacity: 0.75 }));
  glass.position.y = 0.18; g.add(glass);
  m(new THREE.CylinderGeometry(0.02, 0.03, 0.04, 20), metal, 0, 0.3, 0, g);
  const blobs = [0, 1, 2].map(() => { const b = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 10), glowMat(0xff6040, 2)); g.add(b); return b; });
  return { blobs, glass };
}

// ---------- the booth: desk with a fabric front, a two-deck controller, laptop, monitors ----------
function buildBooth(scene) {
  const B = { anchors: {} };
  const desk = new THREE.Group(); scene.add(desk);
  m(box(1.95, 0.045, 0.72, 0.008), std(0x6b4a33, { roughness: 0.55 }), 0, 0.928, -0.9, desk); // walnut top
  const front = m(box(1.95, 0.9, 0.03, 0.006), std(0xffffff, { map: fabricTex("#1d1820"), roughness: 1 }), 0, 0.455, -0.555, desk);
  front.receiveShadow = true;
  for (const s of [-1, 1]) m(box(0.03, 0.9, 0.7, 0.004), std(0x1d1820), s * 0.96, 0.455, -0.9, desk);
  // LED strip under the lip of the desk top, facing the room
  {
    const n = 56, inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.0345, 0.01, 0.01), new THREE.MeshBasicMaterial({ toneMapped: false }), n);
    for (let i = 0; i < n; i++) { const o = new THREE.Object3D(); o.position.set(-0.94 + (i + 0.5) * (1.88 / n), 0.895, -0.535); o.updateMatrix(); inst.setMatrixAt(i, o.matrix); inst.setColorAt(i, new THREE.Color(0, 0, 0)); }
    desk.add(inst); B.strip = inst;
    B.stripLight = new THREE.PointLight(0xffffff, 0, 2.2, 2); B.stripLight.position.set(0, 0.4, -0.25); scene.add(B.stripLight);
  }

  // ---------- controller ----------
  const c = new THREE.Group(); c.position.set(0, 0.95, -1.0); desk.add(c); B.ctrl = c;
  const T = 0.035, body = std(0x16151a, { roughness: 0.45, metalness: 0.3 }), plate = std(0x222129, { roughness: 0.35, metalness: 0.5 });
  m(box(0.74, T, 0.37, 0.01), body, 0, T / 2, 0, c);
  m(box(0.2, 0.002, 0.35, 0.001), plate, 0, T + 0.001, 0, c); // mixer plate
  const anchor = (name, x, y, z) => { const o = new THREE.Object3D(); o.position.set(x, y, z); c.add(o); B.anchors[name] = o; return o; };
  const knob = (x, z, r = 0.011) => { const k = new THREE.Group(); k.position.set(x, T, z); c.add(k); m(new THREE.CylinderGeometry(r, r * 1.1, 0.018, 20), std(0x0e0e11, { roughness: 0.6 }), 0, 0.009, 0, k); m(box(0.002, 0.002, r * 0.9, 0), new THREE.MeshBasicMaterial({ color: 0xe8e2da }), 0, 0.0185, r * 0.45, k); return k; };
  B.decks = {};
  for (const [ch, s] of [["a", 1], ["b", -1]]) {
    const D = (B.decks[ch] = { s }), xd = s * 0.215, col = ch === "a" ? COL.a : COL.b;
    // jog: a platter with a light ring and a centre display whose marker turns with the track
    const jog = new THREE.Group(); jog.position.set(xd, T, 0.025); c.add(jog);
    m(new THREE.CylinderGeometry(0.083, 0.085, 0.006, 48), std(0x0c0c0f, { roughness: 0.5 }), 0, 0.003, 0, jog);
    m(new THREE.CylinderGeometry(0.075, 0.075, 0.012, 48), std(0x2a2a31, { roughness: 0.25, metalness: 0.7 }), 0, 0.009, 0, jog);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.079, 0.0025, 6, 64), glowMat(col, 1)); ring.rotation.x = Math.PI / 2; ring.position.y = 0.007; jog.add(ring);
    m(new THREE.CylinderGeometry(0.03, 0.03, 0.014, 32), std(0x08080a, { roughness: 0.2 }), 0, 0.009, 0, jog);
    const marker = new THREE.Mesh(box(0.004, 0.002, 0.026, 0), glowMat(col, 1.5)); marker.geometry.translate(0, 0, 0.013); marker.position.y = 0.0165; jog.add(marker);
    D.ringMat = ring.material; D.marker = marker;
    anchor(ch + ".jog", xd - s * 0.03, T + 0.02, -0.035);
    // performance pads, 2 × 4
    D.pads = [];
    for (let r = 0; r < 2; r++) for (let k = 0; k < 4; k++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x1a1a1f, emissive: col.clone(), emissiveIntensity: 0.15, roughness: 0.5 });
      const p = m(box(0.032, 0.008, 0.032, 0.003), mat, xd + (k - 1.5) * 0.038 * s, T + 0.004, -0.105 - r * 0.04, c); D.pads.push(p);
    }
    anchor(ch + ".pads", xd + 0.5 * 0.038 * s, T + 0.012, -0.125);
    // play and cue, on the outside of the pads
    const btn = (z, icon) => { const mat = new THREE.MeshStandardMaterial({ color: 0x1a1a1f, emissive: col.clone(), emissiveIntensity: 0.1, roughness: 0.4 }); const b = m(new THREE.CylinderGeometry(0.014, 0.014, 0.008, 24), mat, xd + s * 0.118, T + 0.004, z, c); return b; };
    D.play = btn(-0.145); D.cue = btn(-0.105);
    anchor(ch + ".play", xd + s * 0.118, T + 0.012, -0.145);
    D.sync = m(box(0.026, 0.006, 0.014, 0.002), new THREE.MeshStandardMaterial({ color: 0x1a1a1f, emissive: col.clone(), emissiveIntensity: 0.08 }), xd + s * 0.118, T + 0.003, 0.11, c);
    anchor(ch + ".sync", xd + s * 0.118, T + 0.01, 0.11);
    // mixer channel: three EQ knobs, the filter knob, a level meter and the channel fader
    for (const z of [0.125, 0.09, 0.055]) knob(s * 0.042, z);
    D.filter = knob(s * 0.042, 0.015, 0.013);
    anchor(ch + ".filter", s * 0.042, T + 0.012, 0.015);
    const slot = m(box(0.004, 0.001, 0.09, 0), std(0x050505), s * 0.042, T + 0.002, -0.075, c);
    const cap = m(box(0.016, 0.014, 0.01, 0.002), std(0x8a8a90, { metalness: 0.6, roughness: 0.3 }), s * 0.042, T + 0.009, -0.035, c);
    D.meter = []; for (let i = 0; i < 9; i++) D.meter.push(m(box(0.006, 0.002, 0.006, 0), new THREE.MeshBasicMaterial({ color: 0x111111, toneMapped: false }), s * 0.014, T + 0.002, -0.12 + i * 0.01, c));
  }
  // crossfader
  m(box(0.1, 0.001, 0.004, 0), std(0x050505), 0, T + 0.002, -0.155, c);
  B.xcap = m(box(0.01, 0.014, 0.018, 0.002), std(0x8a8a90, { metalness: 0.6, roughness: 0.3 }), 0, T + 0.009, -0.155, c);
  anchor("xf", 0, T + 0.02, -0.165);
  // beat FX: three buttons along the top of the mixer, and the browse knob
  B.fx = {};
  ["echo", "sweep", "roll"].forEach((name, i) => {
    const x = (1 - i) * 0.042; // echo on the DJ's left
    B.fx[name] = m(box(0.026, 0.007, 0.016, 0.002), new THREE.MeshStandardMaterial({ color: 0x1a1a1f, emissive: 0xffffff, emissiveIntensity: 0.05 }), x, T + 0.0035, 0.158, c);
    anchor("fx." + name, x, T + 0.012, 0.15);
  });
  B.browse = knob(0, 0.1, 0.014);
  anchor("browse", 0, T + 0.024, 0.09);
  // resting places for the hands
  anchor("restA", 0.26, T - 0.005, -0.215); anchor("restB", -0.26, T - 0.005, -0.215);

  // ---------- laptop on a stand at the DJ's right, screen to the DJ, lid (with the lamp) to the room ----------
  {
    const g = new THREE.Group(); g.position.set(-0.55, 0.95, -1.07); g.rotation.y = Math.PI - 0.98; desk.add(g); // screen faces the DJ
    const alu = std(0x9a9aa2, { metalness: 0.7, roughness: 0.35 });
    m(box(0.04, 0.1, 0.22, 0.005), std(0x1b1b1f, { metalness: 0.5 }), 0, 0.05, 0.02, g); // stand
    const base = new THREE.Group(); base.position.set(0, 0.11, 0); base.rotation.x = 0.25; g.add(base);
    m(box(0.32, 0.012, 0.22, 0.006), alu, 0, 0, 0, base);
    const lid = new THREE.Group(); lid.position.set(0, 0.006, -0.11); lid.rotation.x = 1.3; base.add(lid); // hinge at the back
    m(box(0.32, 0.008, 0.22, 0.006), alu, 0, 0, -0.11, lid);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.19), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.28, 0.3, 0.42), toneMapped: false }));
    scr.rotation.x = -Math.PI / 2; scr.position.set(0, 0.0045, -0.11); lid.add(scr);
    // the lamp on the back of the lid: two small half rings
    for (const [s, col] of [[-1, COL.a], [1, COL.b]]) { const a = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.003, 6, 24, Math.PI), glowMat(col, 0.9)); a.rotation.x = Math.PI / 2; a.rotation.z = s < 0 ? Math.PI / 2 : -Math.PI / 2; a.position.set(s * 0.004, -0.0045, -0.11); lid.add(a); }
    B.screenLight = new THREE.PointLight(0x9fb0ff, 0.35, 1.3, 2); scene.add(B.screenLight);
    B.screen = scr;
    const tmp = new THREE.Vector3(), nrm = new THREE.Vector3(); scene.updateMatrixWorld(true); scr.getWorldPosition(tmp); scr.getWorldDirection(nrm); B.screenLight.position.copy(tmp).addScaledVector(nrm, 0.25);
  }

  // ---------- monitors on the desk ends, angled at the room ----------
  B.cones = [];
  for (const s of [-1, 1]) {
    const g = new THREE.Group(); g.position.set(s * 0.84, 0.95, -0.9); g.rotation.y = -s * 0.22; desk.add(g);
    m(box(0.08, 0.02, 0.08, 0.004), std(0x222222), 0, 0.01, 0, g);
    m(box(0.19, 0.3, 0.23, 0.014), std(0x232129, { roughness: 0.38, metalness: 0.15 }), 0, 0.17, 0, g);
    m(new THREE.CylinderGeometry(0.075, 0.075, 0.01, 32), std(0x0b0b0d), 0, 0.12, 0.116, g).rotation.x = Math.PI / 2;
    const cone = m(new THREE.ConeGeometry(0.066, 0.025, 32, 1, true), std(0x2a2a2e, { side: THREE.DoubleSide, roughness: 0.7 }), 0, 0.12, 0.112, g); cone.rotation.x = -Math.PI / 2;
    m(new THREE.SphereGeometry(0.02, 16, 10), std(0x3a3a40, { metalness: 0.4 }), 0, 0.12, 0.112, g).scale.z = 0.5;
    m(new THREE.CylinderGeometry(0.022, 0.022, 0.01, 20), std(0x0b0b0d), 0, 0.255, 0.116, g).rotation.x = Math.PI / 2;
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.005, 12), glowMat(0xffffff, 1)); led.position.set(0, 0.04, 0.1155); g.add(led);
    B.cones.push({ cone, led, base: 0.112 });
  }
  return B;
}
