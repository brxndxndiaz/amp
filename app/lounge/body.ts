// @ts-nocheck
// The lounge's people, built from one kit so the DJ and the crowd belong together: an original, stylised figure
// (no likeness of anyone, no brand), with a shaped torso (hips, waist, chest, shoulders), a head with a jaw, ears,
// a nose, eyes with whites that blink, brows that lift, and a mouth that talks, laughs and opens on a drop; hands
// with a thumb; clothes that change the figure (a tee shows forearms, a jacket opens over a shirt, a hoodie has its
// hood and strings); shoes with a sole; and hair in a dozen ways.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const mat = (color, roughness = 0.85, o = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...o });

/** Body shapes: shoulders, chest, waist and hips (radii in m, for a 1.7 m person) and how deep the chest is. */
export const BUILDS = {
  slim: { shoulder: 0.15, chest: 0.135, waist: 0.112, hip: 0.125, depth: 0.7 },
  broad: { shoulder: 0.172, chest: 0.155, waist: 0.135, hip: 0.13, depth: 0.74 },
  curvy: { shoulder: 0.142, chest: 0.142, waist: 0.112, hip: 0.148, depth: 0.74 },
  solid: { shoulder: 0.165, chest: 0.158, waist: 0.15, hip: 0.145, depth: 0.8 },
};

/** A torso from the hips (y = 0) to the base of the neck (y = len): turned from a profile, flattened front to back. */
export function torsoGeometry(b, len, scale = 1) {
  const k = scale;
  const pts = [
    [0.001, -0.012], [b.hip * 0.86 * k, -0.01], [b.hip * k, 0.035], [b.hip * 0.98 * k, len * 0.16], [b.waist * k, len * 0.4],
    [b.chest * k, len * 0.64], [b.chest * 1.02 * k, len * 0.76], [b.shoulder * k, len * 0.86], [b.shoulder * 0.82 * k, len * 0.95],
    [b.shoulder * 0.42 * k, len * 1.0], [0.001, len * 1.01],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, 28);
  g.scale(1, 1, b.depth);
  g.rotateY(Math.PI); // the lathe's seam at the back, not down the front
  g.computeVertexNormals();
  return g;
}

/**
 * A head (origin at the centre of the skull, facing +z). Returns the parts that move:
 * eyes (scale.y 1 open → 0.1 shut), brows (lift), mouth (open 0..1, smile 0..1).
 */
export function makeHead(skin, { hairColor = 0x16110e, lips = 0x6a3a30, r = 0.1, beard = false } = {}) {
  const head = new THREE.Group();
  // one egg-shaped head (no seam across the face)
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 30), skin); cranium.scale.set(0.88, 1.08, 0.96); cranium.position.y = -r * 0.02; head.add(cranium);

  for (const s of [-1, 1]) { const ear = new THREE.Mesh(new THREE.SphereGeometry(r * 0.22, 12, 10), skin); ear.position.set(s * r * 0.88, -r * 0.02, -r * 0.04); ear.scale.set(0.45, 1, 0.75); head.add(ear); }
  const nose = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.11, r * 0.16, 4, 10), skin); nose.position.set(0, -r * 0.16, r * 0.95); nose.rotation.x = -0.45; nose.scale.z = 0.85; head.add(nose);
  // eyes: whites and an iris; a lid (skin) closes over them to blink
  const white = mat(0xf2ece4, 0.4), iris = mat(0x1a120e, 0.25);
  const eyes = [-1, 1].map((s) => {
    const g = new THREE.Group(); g.position.set(s * r * 0.35, r * 0.06, r * 0.84); head.add(g);
    const w = new THREE.Mesh(new THREE.SphereGeometry(r * 0.15, 16, 12), white); w.scale.set(1.15, 0.85, 0.5); g.add(w);
    const i = new THREE.Mesh(new THREE.SphereGeometry(r * 0.085, 12, 10), iris); i.position.z = r * 0.05; i.scale.z = 0.5; g.add(i);
    return g;
  });
  const browMat = mat(hairColor, 1);
  const brows = [-1, 1].map((s) => { const b = new THREE.Mesh(new RoundedBoxGeometry(r * 0.3, r * 0.055, r * 0.07, 2, r * 0.02), browMat); b.position.set(s * r * 0.36, r * 0.28, r * 0.86); b.rotation.z = s * -0.12; head.add(b); return b; });
  // the mouth: a smile line when closed, an opening when talking or shouting
  const lipM = mat(lips, 0.7), inside = mat(0x2a1210, 0.9);
  const line = new THREE.Mesh(new THREE.TorusGeometry(r * 0.17, r * 0.022, 6, 16, Math.PI), lipM); line.position.set(0, -r * 0.4, r * 0.86); line.rotation.z = Math.PI; head.add(line);
  const open = new THREE.Mesh(new THREE.SphereGeometry(r * 0.15, 16, 12), inside); open.position.set(0, -r * 0.44, r * 0.84); open.scale.set(1, 0.1, 0.45); head.add(open);
  if (beard) { // the jaw only, at the front: below the mouth's corners, round the chin
    const b = new THREE.Mesh(new THREE.SphereGeometry(r * 0.8, 24, 14, 0, Math.PI, Math.PI * 0.6, Math.PI * 0.4), mat(hairColor, 1)); b.position.set(0, -r * 0.3, r * 0.1); b.scale.set(0.95, 0.85, 0.95); head.add(b); }
  const lidMat = skin;
  return {
    head, eyes, brows,
    /** 0 closed → 1 wide; smile curls the line up. */
    setMouth(o, smile = 0.5) {
      open.scale.set(0.8 + o * 0.4, 0.08 + o * 0.95, 0.45);
      line.visible = o < 0.25;
      line.scale.set(0.9 + smile * 0.3, 0.6 + smile * 0.8, 1);
    },
    /** 1 open → 0 shut. */
    setEyes(k) { for (const e of eyes) e.scale.y = Math.max(0.08, k); },
    /** eyebrows up (surprise, a drop) or down (focus). */
    setBrows(up) { brows.forEach((b, i) => { b.position.y = r * (0.28 + 0.06 * up); b.rotation.z = (i ? 1 : -1) * (0.12 - 0.12 * up); }); },
    lidMat,
  };
}

/** Hair on a head made by makeHead (radius r). Styles: short, buzz, curly, afro, bun, ponytail, long, braids, bald, beanie, cap. */
export function addHair(head, style, hair, hat, r = 0.1) {
  const half = (rad, m, thetaLen = Math.PI / 2) => new THREE.Mesh(new THREE.SphereGeometry(rad, 28, 14, 0, Math.PI * 2, 0, thetaLen), m);
  const add = (m, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0) => { m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.x = rx; head.add(m); return m; };
  switch (style) {
    case "bald": break;
    case "buzz": add(half(r * 1.0, hair, Math.PI / 2.2), 0, r * 0.06, -r * 0.02, 0.92, 1, 1, -0.3); break;
    case "short": add(half(r * 1.04, hair, Math.PI / 2.1), 0, r * 0.08, -r * 0.03, 0.94, 1.05, 1.02, -0.32); break;
    case "curly": add(half(r * 1.04, hair, Math.PI / 2.1), 0, r * 0.08, -r * 0.03, 0.94, 1.05, 1.02, -0.32);
      for (let k = 0; k < 18; k++) { const a = (k / 18) * Math.PI * 2, e = 0.25 + (k % 3) * 0.28; add(new THREE.Mesh(new THREE.SphereGeometry(r * 0.3, 8, 6), hair), Math.cos(a) * Math.cos(e) * r * 0.9, r * 0.12 + Math.sin(e) * r * 0.85, Math.sin(a) * Math.cos(e) * r * 0.9 - r * 0.06); }
      break;
    case "afro": add(new THREE.Mesh(new THREE.SphereGeometry(r * 1.32, 24, 18), hair), 0, r * 0.4, -r * 0.55, 1.08, 0.95, 1); break; // round the face, not over it
    case "bun": add(half(r * 1.03, hair, Math.PI / 2.1), 0, r * 0.08, -r * 0.03, 0.94, 1.05, 1.02, -0.3); add(new THREE.Mesh(new THREE.SphereGeometry(r * 0.42, 14, 10), hair), 0, r * 0.95, -r * 0.55); break;
    case "ponytail": add(half(r * 1.03, hair, Math.PI / 2.1), 0, r * 0.08, -r * 0.03, 0.94, 1.05, 1.02, -0.3); { const t = add(new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.2, r * 1.3, 4, 10), hair), 0, -r * 0.15, -r * 1.0); t.rotation.x = 0.3; } break;
    case "long": add(half(r * 1.05, hair, Math.PI / 2), 0, r * 0.06, -r * 0.02, 0.95, 1.08, 1.03, -0.25); add(new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.8, r * 1.4, 6, 14), hair), 0, -r * 0.75, -r * 0.5, 1.05, 1, 0.5); break;
    case "braids": add(half(r * 1.03, hair, Math.PI / 2.1), 0, r * 0.08, -r * 0.03, 0.94, 1.05, 1.02, -0.3); for (const s of [-1, 1]) add(new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.13, r * 1.6, 4, 8), hair), s * r * 0.55, -r * 0.9, -r * 0.55, 1, 1, 1, 0.15); break;
    case "beanie": add(half(r * 1.1, hat), 0, r * 0.2, 0, 0.96, 1.08, 1.02, -0.18); { const c = add(new THREE.Mesh(new THREE.TorusGeometry(r * 1.03, r * 0.18, 10, 36), hat), 0, r * 0.26, -r * 0.05); c.rotation.x = Math.PI / 2 - 0.18; c.scale.set(0.96, 1, 1); } break;
    case "cap": add(half(r * 1.05, hair, Math.PI / 2.1), 0, r * 0.04, -r * 0.03, 0.94, 1.02, 1.02, -0.3); add(half(r * 1.06, hat), 0, r * 0.22, 0, 0.96, 0.82, 1.02); { const brim = add(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.75, r * 0.75, r * 0.07, 24, 1, false, -Math.PI / 2, Math.PI), hat), 0, r * 0.22, r * 0.88, 1.2, 1, 1.15); brim.rotation.x = 0.12; } break;
  }
}

/** A hand: palm, a block of fingers and a thumb; fingers along +z, palm facing -y, `s` = which side the thumb is on. */
export function makeMitten(skin, s = 1, size = 1) {
  const g = new THREE.Group();
  const palm = new THREE.Mesh(new RoundedBoxGeometry(0.062 * size, 0.024 * size, 0.064 * size, 2, 0.011 * size), skin); palm.position.z = 0.02 * size; g.add(palm);
  const fingers = new THREE.Group(); fingers.position.z = 0.05 * size; g.add(fingers);
  const f = new THREE.Mesh(new RoundedBoxGeometry(0.058 * size, 0.02 * size, 0.05 * size, 2, 0.009 * size), skin); f.position.set(0, -0.004 * size, 0.022 * size); fingers.add(f);
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0105 * size, 0.03 * size, 4, 8), skin); thumb.rotation.set(Math.PI / 2, 0, 0); thumb.position.set(-s * 0.034 * size, -0.004 * size, 0.035 * size); thumb.rotation.y = -s * 0.5; g.add(thumb);
  return { hand: g, fingers, curl(k) { fingers.rotation.x = k * 1.2; } };
}

/** A sneaker: upper, a white sole and a toe cap; origin at the ankle, pointing +z. */
export function makeShoe(upper, sole, size = 1) {
  const g = new THREE.Group();
  const u = new THREE.Mesh(new RoundedBoxGeometry(0.09 * size, 0.07 * size, 0.24 * size, 3, 0.03 * size), upper); u.position.set(0, 0.035 * size, 0.04 * size); g.add(u);
  const so = new THREE.Mesh(new RoundedBoxGeometry(0.096 * size, 0.022 * size, 0.25 * size, 2, 0.01 * size), sole); so.position.set(0, 0.006 * size, 0.042 * size); g.add(so);
  return g;
}

/** Where the trousers (or shorts, or a skirt's lining) meet the hips: a short block, so the legs come out of something. */
export function hipsGeometry(b, scale = 1) {
  const g = new THREE.CylinderGeometry(b.hip * scale * 0.97, b.hip * scale * 0.78, 0.1 * scale, 28, 1);
  g.scale(1, 1, b.depth);
  g.translate(0, -0.035 * scale, 0);
  return g;
}
