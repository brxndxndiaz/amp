// @ts-nocheck
// The crowd: the listeners in the lounge. Each is an original, simple figure (legs, body, arms, head, hair) with
// its own height, skin, clothes and temperament: how much they move, how late or early they are on the kick,
// whether they nod, bounce or sway, and how likely they are to throw a hand up. They all hear the same track,
// so they move with its intensity, its kicks, its builds and its drops; nobody moves when nothing's playing.
// One of them is you: your avatar does what you press.
import * as THREE from "three";
import { rnd } from "./tex.js";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp, smooth = THREE.MathUtils.smoothstep;
const Y = V(0, 1, 0);
const SKIN = [0x5a3a28, 0x7a4e34, 0x9a6444, 0xb07a58, 0xc8956e, 0xe0b48e, 0xf0cba8];
const TOPS = [0x2d4a6b, 0x8a3a3a, 0x3d5a40, 0xd9cbb0, 0x1f1f24, 0x6b4a7a, 0xc4793c, 0x4a6a8a, 0x7a7466, 0xa8b4a0, 0x3a2f2a, 0xb44a5a];
const BOTTOMS = [0x1c1d24, 0x2a3446, 0x3a3530, 0x4a4a52, 0x1a1a1a, 0x5a4a38];
const HAIR = [0x16110e, 0x2a1d14, 0x4a2e1c, 0x7a5232, 0xb08a5a, 0x1a1a22, 0x6a6a6a];
const HATS = [0x2e2a36, 0x8a3a3a, 0x3d5a40, 0xd8c09a, 0x23324a];

// where people stand: round the DJ, leaving the line from the camera to the booth clear; nearest the camera is you
const SLOTS = [[-0.7, 0.55], [0.85, -0.3], [-0.9, -0.35], [1.35, -0.8], [-1.45, -0.85], [1.2, 0.15], [-1.3, 0.1], [1.9, -1.15], [-1.95, -1.1], [1.75, 0.4], [-1.85, 0.35], [0.95, 0.75], [2.3, -0.35]];

function cap(r, len, mat) { const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), mat); return m; }
function place(mesh, a, b) { const d = V().subVectors(b, a); mesh.position.addVectors(a, b).multiplyScalar(0.5); mesh.quaternion.setFromUnitVectors(Y, d.normalize()); }
/** two-bone IK: from root R to target T with lengths a, b, bending towards pole; returns the joint */
function ik(R, T, a, b, pole) {
  const d = V().subVectors(T, R); let len = d.length(); const max = a + b - 0.002;
  if (len > max) { d.multiplyScalar(max / len); T = V().copy(R).add(d); len = max; }
  len = Math.max(len, Math.abs(a - b) + 0.01);
  const dir = d.normalize(), x = (a * a - b * b + len * len) / (2 * len), h = Math.sqrt(Math.max(0, a * a - x * x));
  const p = pole.clone(); p.addScaledVector(dir, -p.dot(dir)).normalize();
  return { J: V().copy(R).addScaledVector(dir, x).addScaledVector(p, h), T };
}

function makePerson(scene, id, you, shadows) {
  const q = rnd(1000 + id * 7);
  const pick = (a) => a[Math.floor(q() * a.length)];
  const H = 1.58 + q() * 0.3; // height
  const mat = (c, r = 0.9) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  const skin = mat(pick(SKIN), 0.7), top = mat(you ? 0x2a2f3a : pick(TOPS)), bottom = mat(pick(BOTTOMS)), shoe = mat(q() < 0.5 ? 0xe8e4dc : 0x18181a, 0.6);
  const hairCol = pick(HAIR), hair = mat(hairCol, 1), hatMat = mat(pick(HATS), 1);
  const g = new THREE.Group(); scene.add(g);
  const legT = 0.265 * H, legS = 0.265 * H, hipH = 0.52 * H, torsoL = 0.3 * H, armU = 0.17 * H, armF = 0.16 * H;
  const pelvis = new THREE.Group(); g.add(pelvis);
  const torso = new THREE.Group(); pelvis.add(torso);
  const wide = 0.9 + q() * 0.25;
  const body = cap(0.13 * wide, torsoL - 0.12, top); body.scale.set(1.05, 1, 0.72); body.position.y = torsoL / 2; torso.add(body);
  const hipM = cap(0.12 * wide, 0.06, bottom); hipM.rotation.z = Math.PI / 2; hipM.scale.set(1, 1.05, 0.75); pelvis.add(hipM);
  const neck = new THREE.Group(); neck.position.y = torsoL + 0.02; torso.add(neck);
  const neckM = cap(0.035, 0.05, skin); neckM.position.y = 0.02; neck.add(neckM);
  const head = new THREE.Group(); head.position.y = 0.1; neck.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.095, 24, 18), skin); skull.scale.set(0.93, 1.08, 1); head.add(skull);
  // hair: short, a beanie, a cap (no logo), a bun, curls, long
  const style = you ? "beanie" : pick(["short", "short", "beanie", "cap", "bun", "curls", "long", "long"]);
  const half = (r, m) => new THREE.Mesh(new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), m);
  if (style === "beanie") { const b = half(0.104, you ? mat(0xFF7A3D, 1) : hatMat); b.position.y = 0.02; b.rotation.x = -0.15; b.scale.set(0.97, 1.08, 1.03); head.add(b); }
  else if (style === "cap") { const b = half(0.1, hatMat); b.position.y = 0.025; b.rotation.x = -0.1; head.add(b); const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.008, 20, 1, false, -Math.PI / 2, Math.PI), hatMat); brim.position.set(0, 0.035, 0.06); brim.scale.z = 1.1; head.add(brim); }
  else {
    const c = half(0.1, hair); c.position.y = 0.012; c.rotation.x = -0.25; c.scale.set(1, 1.05, 1.06); head.add(c);
    if (style === "bun") { const b = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 10), hair); b.position.set(0, 0.1, -0.06); head.add(b); }
    if (style === "curls") for (let k = 0; k < 14; k++) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), hair); const a = q() * Math.PI * 2, e = q() * 0.9; b.position.set(Math.cos(a) * Math.cos(e) * 0.095, 0.03 + Math.sin(e) * 0.09, Math.sin(a) * Math.cos(e) * 0.095 - 0.01); head.add(b); }
    if (style === "long") { const b = cap(0.085, 0.14, hair); b.position.set(0, -0.06, -0.045); b.scale.set(1.05, 1, 0.6); head.add(b); }
  }
  const eyes = [-1, 1].map((s) => { const e = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), mat(0x140e0c, 0.3)); e.position.set(s * 0.032, 0.005, 0.088); e.scale.z = 0.5; head.add(e); return e; });
  // limbs, laid out in world space
  const thighs = [cap(0.062, legT - 0.08, bottom), cap(0.062, legT - 0.08, bottom)];
  const shins = [cap(0.052, legS - 0.08, bottom), cap(0.052, legS - 0.08, bottom)];
  const shoes = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.24), shoe); m.geometry.translate(0, 0.03, 0.04); return m; });
  const uppers = [cap(0.042, armU - 0.06, top), cap(0.042, armU - 0.06, top)];
  const fores = [cap(0.036, armF - 0.05, top), cap(0.036, armF - 0.05, top)];
  const hands = [0, 1].map(() => new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 10), skin));
  const loose = [...thighs, ...shins, ...shoes, ...uppers, ...fores, ...hands];
  for (const o of loose) scene.add(o);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = true; } });
  for (const o of loose) { o.castShadow = shadows; o.receiveShadow = true; }
  const shoulders = [-1, 1].map((s) => { const o = new THREE.Object3D(); o.position.set(s * 0.15 * wide, torsoL - 0.06, 0); torso.add(o); return o; });
  const hips = [-1, 1].map((s) => { const o = new THREE.Object3D(); o.position.set(s * 0.085 * wide, -0.02, 0); pelvis.add(o); return o; });
  const P = {
    id, you, g, pelvis, torso, neck, head, eyes, thighs, shins, shoes, uppers, fores, hands, shoulders, hips, loose, H, hipH, legT, legS, armU, armF,
    // temperament
    groove: you ? 0.9 : 0.35 + q() * 0.85, lag: (q() - 0.4) * 0.08, style: pick(["bounce", "bounce", "nod", "sway"]), hype: q(), shy: q() < 0.2,
    hand: V(), up: 0, kickOn: 0, aDip: 0, deepW: 0, aNod: 0, aSway: 0.02, planKey: "", handsT: [V(), V()], handsW: [V(), V()], dip: 0, nod: 0, hop: 0, look: 0, plan: null, planBar: -1, seed: q() * 1000, blinkAt: q() * 4, ready: false,
    visible(v) { g.visible = v; for (const o of loose) o.visible = v; },
  };
  return P;
}

export function makeCrowd(scene, { phone }) {
  const people = [];
  const shadows = !phone;
  for (let i = 0; i < SLOTS.length; i++) {
    const p = makePerson(scene, i, i === 0, shadows);
    const [x, z] = SLOTS[i];
    p.g.position.set(x, 0, z);
    p.yaw0 = Math.atan2(0 - x, -1.43 - z) + (p.you ? 0 : (rnd(i + 50)() - 0.5) * 0.3);
    p.feet = [-1, 1].map((s) => V(s * (0.1 + rnd(i + 9)() * 0.06), 0, (s * (rnd(i + 3)() - 0.5)) * 0.12));
    people.push(p);
  }
  let count = 0;
  const api = { people, you: people[0], youDo: new Set() };
  api.setCount = (n) => { count = n; people.forEach((p, i) => p.visible(p.you || i <= n)); };
  api.count = () => count;
  /** Someone in the room reacted: one of the crowd does it for a moment (hands up, a clap, a jump). */
  api.react = (what) => {
    const can = people.filter((p) => !p.you && p.g.visible && !(p.doing && p.doing.until > performance.now() / 1000));
    const p = can[Math.floor(Math.random() * can.length)];
    if (p) p.doing = { plan: what === "hands" ? "both" : what, until: performance.now() / 1000 + 1.8 };
  };

  const curve = (x) => Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * x), 1.6);
  /** m: the room now — { playing, phase, beat, bar, barBeat, I, kickBar, brk, dropBeats, toDropBeats, dj: what the DJ is showing (hands, pump, point, rise), cheer: the DJ just brought something in } */
  api.update = (dt, m) => {
    const t = performance.now() / 1000;
    for (const p of people) {
      if (!p.g.visible) continue;
      const q = rnd(Math.floor(p.seed) + (m.bar || 0) * 31 + (m.dj ? m.dj.length * 7 : 0) + (m.cheer ? 3 : 0)); // a fresh roll each bar and each thing the DJ does
      const I = m.playing ? m.I : 0;
      p.kickOn += ((m.playing ? clamp((m.kickBar - 0.15) / 0.5, 0, 1) : 0) - p.kickOn) * Math.min(1, dt * 1.5);
      const kickOn = p.kickOn;
      const ph = ((m.phase || 0) - p.lag + 1) % 1, barPh = (((m.barBeat || 0) + (m.phase || 0)) / 4) % 1;
      const hit = m.playing && m.dropBeats < 8, build = m.playing && m.toDropBeats < 32 && I < 0.55, deep = (m.playing && m.brk) || build;
      // ---- what this person does: decided each bar, and again whenever the DJ shows the room something ----
      const key = `${m.bar}|${m.dj || ""}|${m.cheer ? 1 : 0}`;
      if (p.planKey !== key || !m.playing) {
        p.planKey = key;
        const r = q(), hype = p.shy ? p.hype * 0.4 : p.hype, keen = 0.35 + 0.65 * hype;
        p.plan = !m.playing ? (r < 0.3 ? "chat" : "idle")
          : m.cheer && r < 0.55 * keen + 0.2 ? (r < 0.25 ? "both" : r < 0.45 ? "jump" : "one")       // the DJ brought something in
          : m.dj === "hands" ? (r < 0.9 * keen ? (r < 0.5 ? "both" : "one") : "jump")                 // DJ hands up: the room goes up
          : m.dj === "pump" && r < 0.7 * keen ? "pump"
          : m.dj === "point" && r < 0.55 * keen ? "one"
          : m.dj === "rise" && r < 0.75 * keen ? "rise"
          : hit ? (r < 0.5 + 0.5 * hype ? (r < 0.3 ? "both" : "one") : "jump")
          : build && m.toDropBeats < 16 ? (r < 0.35 + 0.5 * hype ? "rise" : "watch")
          : deep ? (r < 0.12 ? "chat" : "sway")
          : I > 0.85 && r < 0.25 * hype ? "pump"
          : I > 0.75 && r < 0.15 * hype ? "one"
          : I > 0.6 && m.bar % 16 >= 14 && r < 0.35 * hype ? "clap"
          : I < 0.3 && r < 0.15 ? "chat" : "groove";
      }
      let plan = p.plan;
      if (p.doing && p.doing.until > t) plan = p.doing.plan;
      if (p.you) plan = api.youDo.has("hands") ? "both" : api.youDo.has("clap") ? "clap" : api.youDo.has("jump") ? "jump" : m.playing ? "groove" : "idle";
      const G = I * p.groove;
      // ---- body: smooth curves on the beat; how big they get follows the track and changes slowly ----
      const bounceAmt = p.style === "bounce" ? 1 : p.style === "nod" ? 0.45 : 0.6;
      p.aDip += ((m.playing ? (0.006 + 0.06 * Math.pow(G, 1.2)) * bounceAmt * kickOn : 0) - p.aDip) * Math.min(1, dt * 2);
      p.deepW += ((deep ? 1 : 0) - p.deepW) * Math.min(1, dt * 1.2);
      const groove = 1 - p.deepW;
      p.dip = groove * p.aDip * curve(ph - 0.05) + p.deepW * 0.01 * curve((barPh * 2) % 1) + (m.playing ? 0 : 0.003 * (0.5 + 0.5 * Math.sin(t * 1.3 + p.seed)));
      // jumps: off the floor between beats, landing on the beat
      const hopT = plan === "jump" && m.playing ? (0.06 + 0.06 * G) * (1 - curve(ph)) : 0;
      p.hop += (hopT - p.hop) * Math.min(1, dt * 25);
      p.aNod += ((m.playing ? (0.03 + (p.style === "nod" ? 0.16 : 0.09) * G) * kickOn : 0) - p.aNod) * Math.min(1, dt * 2);
      p.nod = groove * p.aNod * curve(ph - 0.12) + p.deepW * (m.playing ? 0.04 : 0) * curve((barPh * 2) % 1);
      p.aSway += (((p.style === "sway" ? 0.07 : 0.03) * (0.3 + G)) - p.aSway) * Math.min(1, dt * 2);
      const sway = !m.playing ? Math.sin(t * 0.7 + p.seed) * 0.01 : p.deepW * Math.sin(barPh * Math.PI * 2) * 0.05 + groove * Math.sin(Math.PI * (((m.beat || 0) % 2) + ph)) * p.aSway;
      // looking: at the DJ, now and then at a neighbour when chatting or when it's quiet
      const lookT = plan === "chat" ? Math.sin(p.seed) > 0 ? 0.9 : -0.9 : 0;
      p.look += (lookT - p.look) * Math.min(1, dt * 3);
      p.up += ((deep || hit ? 0.25 : 0) - p.up) * Math.min(1, dt * 3); const up = p.up;
      p.g.rotation.y = p.yaw0 + sway * 0.6;
      p.pelvis.position.set(sway * 0.25, p.hipH - p.dip + p.hop, 0);
      p.pelvis.rotation.set(0, 0, sway * 0.4);
      p.torso.rotation.set(0.05 + p.dip * 1.2, 0, -sway * 0.7);
      p.neck.rotation.set(-0.05 + p.nod * 2.2 - up, p.look * 0.7, sway * 0.5);
      const blink = t > p.blinkAt && t < p.blinkAt + 0.12; if (t > p.blinkAt + 0.12) p.blinkAt = t + 2 + Math.random() * 5;
      const shut = (deep && p.hype > 0.5) || (hit && p.hype > 0.6);
      for (const e of p.eyes) e.scale.y = blink || shut ? 0.12 : 1;
      p.g.updateMatrixWorld(true);

      // ---- legs: feet planted (they leave the floor only on a jump), knees forward ----
      const fwdW = V(Math.sin(p.g.rotation.y), 0, Math.cos(p.g.rotation.y));
      for (let k = 0; k < 2; k++) {
        const Hj = p.hips[k].getWorldPosition(V());
        const F = p.feet[k].clone().applyAxisAngle(Y, p.g.rotation.y).add(p.g.position); F.y = 0.07 + Math.max(0, p.hop - 0.01);
        const { J, T } = ik(Hj, F, p.legT, p.legS, fwdW.clone().add(V(0, 0.1, 0)));
        place(p.thighs[k], Hj, J); place(p.shins[k], J, T);
        p.shoes[k].position.set(T.x, T.y - 0.07, T.z); p.shoes[k].rotation.set(0, p.g.rotation.y, 0);
      }
      // ---- arms: by the sides, swinging a little with the groove, or the gesture of the bar ----
      const local = (x, y, z) => p.torso.localToWorld(V(x, y, z));
      const sh = p.shoulders.map((o) => o.getWorldPosition(V()));
      const L = p.armU + p.armF, sy = p.shoulders[0].position.y;
      let targets;
      const beatSwing = (1 - curve(ph - 0.05)) * 0.05 * G;
      switch (plan) {
        case "both": targets = [-1, 1].map((s) => local(s * 0.22, sy + L * 0.92 - 0.04 * curve(ph), 0.1)); break;
        case "one": { const s = p.id % 2 ? 1 : -1; targets = [-1, 1].map((x) => x === s ? local(x * 0.18, sy + L * 0.9 - 0.04 * curve(ph), 0.1) : local(x * 0.2, sy - L * 0.75, 0.08)); break; }
        case "pump": { const s = p.id % 2 ? 1 : -1, upk = 1 - curve(ph - 0.02); targets = [-1, 1].map((x) => x === s ? local(x * 0.2, sy + L * (0.45 + 0.4 * upk), 0.18) : local(x * 0.2, sy - L * 0.7, 0.1)); break; }
        case "rise": { const k = smooth(1 - m.toDropBeats / 16, 0, 1), s = p.id % 2 ? 1 : -1; targets = [-1, 1].map((x) => x === s ? local(x * 0.2, sy - L * 0.3 + L * 1.1 * k, 0.2) : local(x * 0.2, sy - L * 0.78, 0.06)); break; }
        case "clap": { const c = curve(ph); const apart = 0.025 + 0.15 * (1 - c); targets = [-1, 1].map((x) => local(x * apart, sy - 0.02 + 0.05 * c, 0.3)); break; } // hands meet on every beat
        case "chat": targets = [-1, 1].map((x, k) => local(x * 0.2, sy - L * 0.7, 0.1 + (k ? 0.06 * Math.sin(t * 2 + p.seed) : 0))); break;
        default: { // groove / idle / sway / watch: the more the track is going, the more the arms come up and move with it
          const lift = clamp((G - 0.3) * 1.6, 0, 1) * (p.style === "nod" ? 0.5 : 1);
          const pumpA = (1 - curve(ph - 0.05)) * 0.08 * lift, wave = Math.sin(Math.PI * (((m.beat || 0) % 2) + ph)) * 0.08 * lift * (p.style === "sway" ? 1 : 0.4);
          targets = [-1, 1].map((x) => local(x * (0.2 - 0.06 * lift) + wave, sy - L * (0.78 - 0.5 * lift) + pumpA * (x > 0 ? 1 : 0.8), 0.06 + 0.24 * lift));
        }
      }
      for (let k = 0; k < 2; k++) {
        if (!p.ready) p.handsW[k].copy(targets[k]);
        p.handsW[k].lerp(targets[k], 1 - Math.exp(-dt * (plan === "clap" || plan === "pump" ? 30 : 9)));
        const s = k ? 1 : -1;
        const pole = V().subVectors(local(s * 0.6, sy - 0.3, -0.3), sh[k]);
        const { J, T } = ik(sh[k], p.handsW[k], p.armU, p.armF, pole);
        place(p.uppers[k], sh[k], J); place(p.fores[k], J, T); p.hands[k].position.copy(T);
      }
      p.ready = true;
    }
  };
  function dropBeatsFirst(m) { return m.dropBeats < 0.6; }
  return api;
}
