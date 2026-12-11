// @ts-nocheck
// The DJ: an original, stylised person in a hoodie and beanie, headphones on.
// Two layers drive it:
//  - what the DJ does: a hand goes to the control and works it the way hands do (a finger presses play, the thumb and
//    two fingers pinch a knob and roll it, regripping when they run out of turn; a pinch rides the crossfader);
//  - what the music does: knees bounce on every beat, the head bobs a little behind the body, shoulders roll,
//    a breakdown slows it all into a sway with a hand rising through the build, the drop throws both hands up,
//    the drop section gets fist pumps, the groove gets beat taps and a finger to the sky now and then.
// A real action always wins over a gesture.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { torsoGeometry, makeHead } from "./body";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
const shade = (o) => { o.traverse((x) => { if (x.isMesh) { x.castShadow = true; x.receiveShadow = true; } }); return o; };
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp, smooth = THREE.MathUtils.smoothstep;

// ---------- hand poses: curl of [knuckle, middle joint] per finger (index, middle, ring, pinky), finger spread,
// the thumb's swing under the palm and its curl, how far ahead of the wrist the contact point is (reach)
// and how high the wrist sits above it (lift) ----------
const POSES = {
  rest:  { f: [[0.5, 0.6], [0.55, 0.65], [0.6, 0.7], [0.65, 0.7]], spread: 0.02, thumb: [0.2, 0.3], reach: 0.09, lift: 0.025 },
  flat:  { f: [[0.18, 0.2], [0.15, 0.2], [0.18, 0.22], [0.22, 0.25]], spread: 0.06, thumb: [0.1, 0.1], reach: 0.1, lift: 0.018 },
  point: { f: [[0.05, 0.08], [1.35, 1.5], [1.4, 1.5], [1.4, 1.45]], spread: 0, thumb: [0.7, 0.7], reach: 0.13, lift: 0.012 },
  pinch: { f: [[0.6, 0.75], [0.8, 0.8], [1.35, 1.4], [1.4, 1.4]], spread: 0, thumb: [1.0, 0.35], reach: 0.1, lift: 0.03 },
  fist:  { f: [[1.5, 1.6], [1.55, 1.6], [1.55, 1.6], [1.5, 1.6]], spread: 0, thumb: [0.9, 1.0], reach: 0.08, lift: 0.0 },
  open:  { f: [[0.02, 0.02], [0, 0], [0.02, 0.02], [0.05, 0.05]], spread: 0.16, thumb: [-0.2, 0.05], reach: 0.11, lift: 0.0 },
  cup:   { f: [[0.3, 0.3], [0.3, 0.3], [0.32, 0.32], [0.35, 0.35]], spread: 0.04, thumb: [0.2, 0.2], reach: 0.09, lift: 0.0 },
};

function makeHand(s, skin) {
  // s: +1 the DJ's left hand, -1 the right. Palm down, fingers along +z, thumb towards the body's middle.
  const hand = new THREE.Group();
  const palm = new THREE.Mesh(new RoundedBoxGeometry(0.066, 0.024, 0.074, 3, 0.011), skin); palm.position.z = 0.036; hand.add(palm);
  // the grip: thumb, index and middle hang off a pivot at the pinch point, so they can roll a knob cap round its axis
  const grip = new THREE.Group(); grip.position.set(0, -0.03, 0.1); hand.add(grip);
  const gripIn = new THREE.Group(); gripIn.position.set(0, 0.03, -0.1); grip.add(gripIn);
  const seg = (r, l) => { const g = new THREE.CapsuleGeometry(r, l, 4, 8); g.rotateX(Math.PI / 2); g.translate(0, 0, l / 2); return g; };
  const finger = (parent, x, l1, l2, r) => {
    const k = new THREE.Group(); k.position.set(x, -0.002, 0.07); parent.add(k);
    k.add(new THREE.Mesh(seg(r, l1), skin));
    const j = new THREE.Group(); j.position.z = l1 + r * 0.4; k.add(j);
    j.add(new THREE.Mesh(seg(r * 0.92, l2), skin));
    return { k, j, x };
  };
  const fingers = [
    finger(gripIn, -s * 0.023, 0.028, 0.024, 0.0085), // index
    finger(gripIn, -s * 0.007, 0.031, 0.026, 0.0088), // middle
    finger(hand, s * 0.009, 0.028, 0.024, 0.0082),    // ring
    finger(hand, s * 0.024, 0.022, 0.019, 0.0072),    // pinky
  ];
  const tb = new THREE.Group(); tb.position.set(-s * 0.03, -0.008, 0.02); tb.rotation.order = "YXZ"; gripIn.add(tb);
  tb.add(new THREE.Mesh(seg(0.01, 0.026), skin));
  const tj = new THREE.Group(); tj.position.z = 0.03; tb.add(tj);
  tj.add(new THREE.Mesh(seg(0.009, 0.022), skin));
  const cur = JSON.parse(JSON.stringify(POSES.rest));
  return {
    hand, grip, cur,
    /** ease the fingers towards a pose */
    pose(name, k) {
      const p = POSES[name], c = cur;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) c.f[i][j] = lerp(c.f[i][j], p.f[i][j], k);
      c.spread = lerp(c.spread, p.spread, k); c.thumb[0] = lerp(c.thumb[0], p.thumb[0], k); c.thumb[1] = lerp(c.thumb[1], p.thumb[1], k);
      c.reach = lerp(c.reach, p.reach, k); c.lift = lerp(c.lift, p.lift, k);
      fingers.forEach((f, i) => { f.k.rotation.set(c.f[i][0], s * (1.5 - i) * c.spread, 0); f.j.rotation.x = c.f[i][1]; });
      // thumb: out to the side and forward at rest, swung under the fingers to pinch
      tb.rotation.set(0.35 + c.thumb[1] * 0.6, -s * lerp(0.75, -0.35, clamp(c.thumb[0], -0.3, 1.1)), -s * 0.6 * c.thumb[0]);
      tj.rotation.x = c.thumb[1] * 0.9;
    },
  };
}

/** `opts.x`: where along the booth this DJ stands (0 alone; either side of the mixer back to back). */
export function makeDJ(scene, booth, look = {}, opts = {}) {
  const L = { skin: 0xa8714f, hoodie: 0xcfc2aa, beanie: 0x2e2a36, cans: 0x16161a, top: "hoodie", head: "beanie", ...look };
  const skin = std(L.skin, { roughness: 0.7 }), hoodie = std(L.hoodie, { roughness: 1 }), cuffMat = std(new THREE.Color(L.hoodie).multiplyScalar(0.8), { roughness: 1 });
  const root = new THREE.Group(); root.position.set(opts.x ?? 0, 0, -1.43); scene.add(root);
  const hips = new THREE.Group(); hips.position.y = 0.98; root.add(hips);
  const torso = new THREE.Group(); hips.add(torso);
  const body = new THREE.Mesh(torsoGeometry({ shoulder: 0.168, chest: 0.16, waist: 0.145, hip: 0.142, depth: 0.74 }, 0.5), hoodie); body.position.y = -0.03; torso.add(body);
  const pocket = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.1, 0.03, 2, 0.012), cuffMat); pocket.position.set(0, 0.12, 0.105); torso.add(pocket);
  const hood = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.04, 10, 24), hoodie); hood.position.set(0, 0.47, -0.05); hood.rotation.x = 1.15; hood.scale.set(1.15, 1, 0.8); torso.add(hood);
  const strings = [-1, 1].map((s) => { const str = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.12, 6), std(0xefe9e4)); str.geometry.translate(0, -0.06, 0); str.position.set(s * 0.035, 0.44, 0.112); torso.add(str); return str; });
  const neck = new THREE.Group(); neck.position.set(0, 0.48, 0.0); torso.add(neck);
  const neckM = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.09, 14), skin); neckM.position.y = 0.03; neck.add(neckM);
  const face = makeHead(skin, { r: 0.105, hairColor: 0x16110e });
  const head = face.head; head.position.y = 0.12; neck.add(head);
  const hatMat = std(L.beanie, { roughness: 1 });
  const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.113, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), hatMat); beanie.position.y = 0.03; beanie.rotation.x = -0.18; beanie.scale.set(0.97, 1.05, 1.02); head.add(beanie);
  const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.106, 0.02, 10, 40), hatMat); cuff.position.set(0, 0.04, -0.008); cuff.rotation.x = Math.PI / 2 - 0.18; cuff.scale.set(0.97, 1.02, 1); head.add(cuff);
  // a cap (crown and a brim to the front) and short hair, for when it isn't a beanie
  const cap = new THREE.Group(); head.add(cap);
  const crown = new THREE.Mesh(new THREE.SphereGeometry(0.11, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), hatMat); crown.position.y = 0.035; crown.scale.set(0.98, 0.85, 1.02); cap.add(crown);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.008, 24, 1, false, -Math.PI / 2, Math.PI), hatMat); brim.position.set(0, 0.032, 0.095); brim.scale.set(1.15, 1, 1.05); brim.rotation.x = 0.18; cap.add(brim);
  const hairMat = std(0x16110e, { roughness: 1 });
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.108, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2.3), hairMat); hair.position.y = 0.012; hair.rotation.x = -0.25; hair.scale.set(0.98, 1.06, 1.03); head.add(hair);

  // headphones: on the head; one cup pressed to the ear to cue
  const cans = new THREE.Group(); scene.add(cans);
  const canMat = std(L.cans, { roughness: 0.4, metalness: 0.2 }), padMat = std(0x0a0a0c, { roughness: 1 });
  cans.add(new THREE.Mesh(new THREE.TorusGeometry(0.128, 0.011, 8, 40, Math.PI), canMat));
  const cups = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.128, -0.01, 0); cans.add(g); const c = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.032, 24), canMat); c.rotation.z = Math.PI / 2; g.add(c); const p = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.012, 8, 20), padMat); p.rotation.y = Math.PI / 2; p.position.x = -s * 0.017; g.add(p); return g; });
  const wornPose = new THREE.Object3D(); wornPose.position.set(0, 0.005, -0.012); wornPose.rotation.x = -0.32; head.add(wornPose);
  const earPose = [-1, 1].map((s) => { const o = new THREE.Object3D(); o.position.set(-s * 0.018, 0.012, -0.01); o.rotation.z = s * 0.2; o.rotation.x = -0.12; head.add(o); return o; });

  // arms: laid out in world space by IK each frame
  const UA = 0.29, FA = 0.27;
  const mkArm = (s) => {
    const shoulder = new THREE.Object3D(); shoulder.position.set(s * 0.155, 0.41, 0); torso.add(shoulder);
    const up = new THREE.Mesh(new THREE.CapsuleGeometry(0.043, UA, 6, 14), hoodie);
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.037, FA, 6, 14), hoodie);
    const cuffM = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.038, 0.03, 14), cuffMat);
    const H = makeHand(s, skin);
    for (const o of [up, fore, cuffM, H.hand]) scene.add(shade(o));
    return { s, shoulder, up, fore, cuff: cuffM, H, tip: V(), goal: V(), palm: V(0, -1, 0), roll: 0, yaw: 0, grab: null, regrip: -1, gripA: 0, task: null, ready: false, poleW: V(s * 0.35, -1, -0.25) };
  };
  const arms = { a: mkArm(1), b: mkArm(-1) }; // a = the DJ's left (deck A side), b = right
  shade(root); shade(cans);

  /** Dress the DJ: skin, top (hoodie or tee) and its colour, head (beanie, cap or hair), headphones. */
  function setLook(next) {
    Object.assign(L, next);
    skin.color.set(L.skin); hoodie.color.set(L.hoodie); cuffMat.color.set(L.hoodie).multiplyScalar(0.8); hatMat.color.set(L.beanie); canMat.color.set(L.cans);
    const tee = L.top === "tee";
    hood.visible = pocket.visible = !tee; for (const st of strings) st.visible = !tee;
    for (const arm of Object.values(arms)) { arm.fore.material = tee ? skin : hoodie; arm.cuff.visible = !tee; }
    beanie.visible = cuff.visible = L.head === "beanie"; cap.visible = L.head === "cap"; hair.visible = L.head === "hair" || L.head === "cap";
  }
  setLook({});

  const st = { I: 0, ret: 0, kickOn: 0, deepW: 0, aDip: 0, aNod: 0, aRoll: 0.012, gesture: null, lean: 0.2, nod: 0, dip: 0, hop: 0, cue: 0, cueSide: 0, blinkAt: 2, glance: 0, twist: 0, t: 0, eyes: 1, mouth: 0, back: 0 };
  const anchorPos = (name) => booth.anchors[name].getWorldPosition(V());
  /** Hands at rest: on the controller in front of this DJ's own shoulders (wherever along the booth they stand). */
  const restFor = (arm, side) => { const r = anchorPos(side === "a" ? "restA" : "restB"); r.x = arm.shoulder.getWorldPosition(V()).x + arm.s * 0.1; return r; };

  // ---------- tasks ----------
  const now = () => performance.now() / 1000;
  const sideFor = (pref) => { const a = arms[pref], o = arms[pref === "a" ? "b" : "a"]; return !a.task ? a : !o.task ? o : a; };
  function give(arm, task) { arm.task = { t0: now(), ...task }; arm.grab = null; }
  const api = {
    /** A quick press with one finger: play, sync. */
    tap(side, anchor, ms = 380) { give(arms[side], { anchor, kind: "tap", end: now() + 0.25 + ms / 1000 }); },
    /** Hold a button down until let go (effects). */
    hold(key, anchor, prefer = "b") { give(sideFor(prefer), { anchor, kind: "hold", key, end: Infinity }); },
    release(key) { for (const arm of Object.values(arms)) if (arm.task && arm.task.key === key) arm.task.end = now() + 0.15; },
    /** Pinch a knob (opts.knob: the knob, turned by its rotation.y) or a fader cap, and ride it while it moves. */
    ride(key, anchor, side, opts = {}) {
      const cur = Object.values(arms).find((a) => a.task && a.task.key === key);
      if (cur) { cur.task.end = now() + (opts.linger ?? 0.8); return; }
      give(side ? arms[side] : sideFor("b"), { anchor, kind: "ride", key, end: now() + (opts.linger ?? 0.8), knob: opts.knob });
    },
    /** A hand up to meet the other DJ's at `point` (a high five, back to back, when a mix lands). */
    five(side, point, ms = 650) { give(arms[side], { point: point.clone(), kind: "five", end: now() + ms / 1000 }); },
    /** "solo": alone at the booth; "on": mixing; "off": the other DJ is mixing. `partnerX`: where the other DJ stands. */
    duty: "solo", partnerX: 0,
    get x() { return root.position.x; },
    /** Take this DJ out of the room (they left the booth). */
    dispose() {
      const all = [root, cans, ...Object.values(arms).flatMap((a) => [a.up, a.fore, a.cuff, a.H.hand])];
      for (const o of all) { scene.remove(o); o.traverse((x) => { x.geometry?.dispose?.(); }); }
      for (const m of [skin, hoodie, cuffMat, hatMat, hairMat, canMat, padMat]) m.dispose();
    },
    arms, st, setLook, get look() { return { ...L }; },
  };

  // ---------- IK ----------
  const Y = V(0, 1, 0);
  function limb(mesh, a, b) { const d = V().subVectors(b, a); mesh.position.addVectors(a, b).multiplyScalar(0.5); mesh.quaternion.setFromUnitVectors(Y, d.normalize()); }
  /**
   * Lay out one arm so the hand's contact point lands on `tip`, the palm facing `palmN`. `arm.yaw` turns the whole
   * hand about the vertical through the contact point (a knob being turned): the wrist swings round the cap and the
   * forearm, elbow and upper arm follow it, as a real arm does, while the pinch stays on the knob.
   */
  function solve(arm, tip, palmN, pole, fwdHint) {
    const S = arm.shoulder.getWorldPosition(V()), c = arm.H.cur;
    const fwd = fwdHint ? fwdHint.clone().normalize() : (() => { const f = V().subVectors(tip, S); f.y *= 0.25; return f.normalize(); })();
    if (arm.yaw) {
      fwd.applyAxisAngle(Y, arm.yaw);
      palmN = palmN.clone().applyAxisAngle(Y, arm.yaw);
      // the elbow swings out as the wrist turns in (and in as it turns out)
      pole = pole.clone().applyAxisAngle(Y, arm.yaw * 0.7).addScaledVector(V(arm.s, 0, 0), -arm.yaw * 0.5);
    }
    const yAx = palmN.clone().negate(); yAx.addScaledVector(fwd, -yAx.dot(fwd)); if (yAx.lengthSq() < 1e-4) yAx.set(0, 1, 0); yAx.normalize();
    const xAx = V().crossVectors(yAx, fwd).normalize();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAx, yAx, fwd));
    if (arm.roll) q.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), arm.roll)); // a little forearm roll on a knob
    const W = tip.clone().addScaledVector(fwd, -c.reach).addScaledVector(yAx, c.lift);
    let d = V().subVectors(W, S), len = d.length(); const reach = UA + FA - 0.004;
    if (len > reach) { d.multiplyScalar(reach / len); W.copy(S).add(d); len = reach; }
    const dir = d.clone().normalize();
    const x = (UA * UA - FA * FA + len * len) / (2 * len), h = Math.sqrt(Math.max(0, UA * UA - x * x));
    arm.poleW.lerp(pole, 0.2);
    const p = arm.poleW.clone().normalize(); p.addScaledVector(dir, -p.dot(dir)).normalize();
    const E = V().copy(S).addScaledVector(dir, x).addScaledVector(p, h);
    limb(arm.up, S, E); limb(arm.fore, E, W);
    const fd = V().subVectors(W, E).normalize();
    arm.cuff.position.copy(W).addScaledVector(fd, -0.012); arm.cuff.quaternion.setFromUnitVectors(Y, fd);
    arm.H.hand.position.copy(W); arm.H.hand.quaternion.copy(q);
  }

  // ---------- per frame ----------
  /** m: the music now { playing, phase, beat, bar, barBeat, energy, I, kick, kickBar, mid, brk, dropBeats, toDropBeats, returnBeats }; ctrl: { cue, playing: {a, b} } */
  api.update = (dt, m, ctrl) => {
    st.t = performance.now() / 1000; // real time, so a slow frame never stretches a press
    const t = st.t, ph = m.phase || 0, beatN = m.beat || 0, bar = m.bar || 0;
    // How much the DJ moves follows how much the track is doing right now: intensity per bar (loudness against the
    // track's loud parts, how present the kick is, punch), eased, times how much of it is in the room.
    // on a drop nobody eases in: the first two beats snap to what the drop is
    const snap = m.playing && m.dropBeats < 2 ? 20 : 1;
    st.I += (((m.playing ? m.I * m.energy : 0)) - st.I) * Math.min(1, dt * 2 * snap);
    const G = st.I;
    // how present the kick is, eased over a beat or so, so a bar without one fades the bounce out instead of cutting it
    st.kickOn += ((m.playing ? clamp((m.kickBar - 0.15) / 0.5, 0, 1) : 0) - st.kickOn) * Math.min(1, dt * 1.5 * snap);
    const kickOn = st.kickOn;
    const dropB = m.playing ? m.dropBeats : 1e9, toDrop = m.playing ? m.toDropBeats : 1e9;
    const hit = dropB < 4;                                   // the first bar of a drop
    const build = toDrop < 32 && G < 0.55;                   // the last 8 bars before a drop, when it's quiet
    const deep = (m.playing && m.brk) || build;              // breakdown or build: sway, eyes shut
    st.deepW += ((deep ? 1 : 0) - st.deepW) * Math.min(1, dt * 1.2 * snap);
    st.ret += ((m.playing && m.returnBeats < 1 ? 0.02 : 0) - st.ret) * Math.min(1, dt * 8);
    const curve = (p) => Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * p), 1.6);
    const barPh = ((m.barBeat || 0) + ph) / 4;
    // The body moves on smooth curves locked to the beat (never on the raw transients, which made it flinch);
    // only how big the moves are follows the music, and that changes slowly.
    // off duty (the other DJ is mixing), the DJ dances more freely
    const freeK = api.duty === "off" ? 1.8 : 1;
    st.aDip += ((m.playing ? (0.006 + 0.026 * Math.pow(G, 1.3)) * kickOn * freeK : 0) - st.aDip) * Math.min(1, dt * 2 * snap);
    st.aNod += ((m.playing ? (0.03 + 0.1 * G) * kickOn : 0) - st.aNod) * Math.min(1, dt * 2 * snap);
    const groove = 1 - st.deepW, idle = m.playing ? 0 : 1;
    st.dip = groove * st.aDip * curve(ph - 0.05) + st.deepW * 0.006 * curve((barPh * 2) % 1) + idle * 0.003 * (0.5 + 0.5 * Math.sin(t * 1.6));
    st.hop += ((hit && dropB < 0.6 ? 0.04 : 0) - st.hop) * Math.min(1, dt * 12);
    st.nod = groove * (st.aNod * curve(ph - 0.13) + 0.02 * G * (1 - kickOn) * curve((barPh * 2) % 1)) + st.deepW * (m.playing ? 0.035 : 0) * curve((barPh * 2) % 1) + idle * 0.015;
    // shoulders: a roll over two beats that grows with the track; a slow sway over the bar in a breakdown
    st.aRoll += ((0.012 + 0.03 * G) - st.aRoll) * Math.min(1, dt * 2);
    const roll = !m.playing ? Math.sin(t * 0.6) * 0.01 : st.deepW * Math.sin(barPh * Math.PI * 2) * 0.04 + groove * Math.sin(Math.PI * ((beatN % 2) + ph)) * st.aRoll;
    const busy = Object.values(arms).filter((a) => a.task);
    const twistT = busy.length === 1 ? clamp(busy[0].goal.x * 0.5, -0.2, 0.2) : Math.sin((Math.PI * ((beatN % 4) + ph)) / 2) * 0.03 * G;
    st.twist += (twistT - st.twist) * Math.min(1, dt * 5);
    // back to back: the DJ not mixing turns to the other now and then (watching the mix, a word, a nod), and back to the room
    if (api.duty === "off") { if (t > (st.turnNext || 0)) { st.turnTo = Math.random() < 0.5 ? 1 : 0; st.turnNext = t + (st.turnTo ? 2.5 + Math.random() * 2 : 4 + Math.random() * 5); } } else st.turnTo = 0;
    const towards = Math.sign(api.partnerX - root.position.x) || 0;
    st.turn = (st.turn || 0) + ((st.turnTo ? towards * 0.45 : 0) - (st.turn || 0)) * Math.min(1, dt * 3);
    let reachZ = -1.2; for (const a of Object.values(arms)) if (a.goal.y < 1.1) reachZ = Math.max(reachZ, a.goal.z);
    const buildP = build ? 1 - toDrop / 32 : 0;
    const leanT = 0.16 + 0.22 * clamp((reachZ + 1.1) / 0.25, 0, 1) - 0.06 * buildP;
    st.lean += (leanT - st.lean) * Math.min(1, dt * 6);
    // looking up: through a build towards the drop, and on the drop itself
    st.back += ((build ? 0.1 + 0.3 * buildP : m.playing && m.brk ? 0.12 : hit ? 0.2 : 0) - st.back) * Math.min(1, dt * 3);
    hips.position.y = 0.98 - st.dip + st.hop + st.ret;
    hips.rotation.y = st.twist + (st.turn || 0);
    torso.rotation.set(st.lean + st.dip * 1.5, st.twist * 0.6, roll);
    if (ctrl.cue) st.cueSide = ctrl.cue;
    st.cue += ((ctrl.cue ? 1 : 0) - st.cue) * Math.min(1, dt * 5);
    const lookX = busy.length ? clamp(busy[0].goal.x * 1.4, -0.4, 0.4) : 0;
    st.glance += (lookX - st.glance) * Math.min(1, dt * 6);
    neck.rotation.set(0.32 + st.nod * 1.6 - st.lean * 0.6 - st.back - (st.turn ? Math.abs(st.turn) * 0.5 : 0), st.glance - st.twist * 0.5 + (st.turn || 0) * 0.6, -st.cueSide * st.cue * 0.22 - roll * 0.9);
    // eyes shut in a breakdown or a build, and now and then when the track is at its fullest; mouth open on a drop
    const feel = deep || hit || (G > 0.85 && bar % 8 === 6);
    st.eyes += ((feel ? 0.12 : 1) - st.eyes) * Math.min(1, dt * 8);
    const blink = t > st.blinkAt && t < st.blinkAt + 0.12; if (t > st.blinkAt + 0.12) st.blinkAt = t + 2 + Math.random() * 4;
    face.setEyes(blink ? 0.1 : st.eyes);
    face.setBrows(hit ? 1 : build ? 0.4 * buildP : 0);
    st.mouth += ((hit ? 1 : 0) - st.mouth) * Math.min(1, dt * 8);
    face.setMouth(st.mouth * 0.85, 0.3 + 0.6 * G);
    strings.forEach((sg, i) => { sg.rotation.x = -st.lean * 0.9 + st.dip * 3; sg.rotation.z = -roll + (i ? 1 : -1) * 0.04; });
    root.updateMatrixWorld(true);

    // headphones between worn and pressed to the cueing ear
    {
      const a = V(), qa = new THREE.Quaternion(), b = V(), qb = new THREE.Quaternion(), sc = V();
      wornPose.matrixWorld.decompose(a, qa, sc);
      earPose[st.cueSide === 1 ? 1 : 0].matrixWorld.decompose(b, qb, sc);
      const k = smooth(st.cue, 0, 1);
      cans.position.lerpVectors(a, b, k); cans.quaternion.copy(qa).slerp(qb, k);
      cans.updateMatrixWorld(true);
    }

    // ---- the hands ----
    st.gesture = null; // what the DJ is showing the room this frame, if anything (the crowd answers it)
    const shoulderW = (arm) => arm.shoulder.getWorldPosition(V());
    for (const [side, arm] of Object.entries(arms)) {
      const s = arm.s;
      if (arm.task && t > arm.task.end) { arm.task = null; arm.grab = null; }
      const tk = arm.task, own = ctrl.playing[side], otherBusy = !!arms[side === "a" ? "b" : "a"].task;
      let goal, pose = "rest", palm = V(0, -1, 0), pole = V(s * 0.35, -1, -0.25), fwd = null, press = 0, speed = 9, gripT = 0, rollT = 0, yawT = 0, lift = 0, travelLift = true;
      if (tk) {
        speed = 16;
        goal = tk.point ? tk.point.clone() : anchorPos(tk.anchor);
        if (!tk.at && arm.tip.distanceTo(goal) < 0.02) tk.at = t;
        if (tk.kind === "tap") { pose = "point"; press = tk.at ? Math.sin(Math.min(1, (t - tk.at) / 0.22) * Math.PI) : 0; }
        if (tk.kind === "hold") { pose = "point"; press = tk.at ? 1 : 0; }
        if (tk.kind === "five") { pose = "open"; palm = V(s, 0.2, 0).normalize(); fwd = V(0, 1, 0.15); pole = V(s, -0.4, 0); speed = 14; travelLift = false; }
        if (tk.kind === "ride") {
          pose = "pinch";
          fwd = V().subVectors(goal, shoulderW(arm)); fwd.y = 0; fwd.normalize(); fwd.y = -0.45; // fingertips down onto the cap
          if (tk.knob) {
            // Turning a knob is the whole hand: the wrist turns about the knob's axis carrying the pinch with it, the
            // forearm rolls with it (pronation, supination) and the elbow and shoulder follow (solve's IK); the
            // fingers add only a little roll of their own. Past what a wrist turns comfortably (~65°) the fingers
            // let go, the hand turns back and takes a fresh grip, as anyone does on a long sweep.
            const ang = tk.knob.rotation.y;
            if (arm.grab === null && tk.at) arm.grab = ang;
            if (arm.grab !== null) {
              let g = ang - arm.grab;
              if (Math.abs(g) > 1.15) { arm.grab = ang - Math.sign(g) * 0.1; g = Math.sign(g) * 0.1; arm.regrip = t; }
              yawT = g * 0.8; gripT = g * 0.2; rollT = -g * 0.3;
            }
            // the regrip: fingers open and lift off the cap for a moment while the wrist swings back
            const rg = t - arm.regrip;
            if (rg >= 0 && rg < 0.22) { lift = 0.018 * Math.sin((rg / 0.22) * Math.PI); pose = rg < 0.15 ? "cup" : "pinch"; }
          }
        }
      } else if (st.cue > 0.05 && s === st.cueSide) {
        // cueing: palm flat on the cup, pressing it to the ear
        goal = cups[st.cueSide === 1 ? 1 : 0].getWorldPosition(V()).add(V(s * 0.03, -0.01, 0.02));
        pose = "cup"; palm = V(-s, 0, 0); fwd = V(0, 1, 0.25); pole = V(s * 0.55, -1, 0.25); travelLift = false;
      } else if (hit && !otherBusy) {
        // the drop lands: hands up for the first bar
        if (side === "b") st.gesture = "hands";
        goal = shoulderW(arm).add(V(s * 0.16, 0.46 - 0.05 * curve(ph - 0.05), 0.12));
        pose = "open"; palm = V(0, 0, 1); fwd = V(s * 0.15, 1, 0); pole = V(s, -0.3, 0); speed = 12; travelLift = false;
      } else if (build && side === "b" && !otherBusy && toDrop > 1) {
        // the DJ knows the drop is coming: a hand rises over the last 8 bars, closing into a fist for the last one
        st.gesture = "rise";
        const k = smooth(buildP, 0, 1);
        goal = shoulderW(arm).add(V(s * 0.1 + Math.sin(barPh * Math.PI * 2) * 0.06, -0.25 + 0.62 * k, 0.22 - 0.06 * k));
        pose = toDrop < 4 ? "fist" : "open"; palm = V(0, 0.2 + 0.6 * k, 1).normalize(); fwd = V(0, 0.3 + k, 1 - k * 0.7); pole = V(s, -0.6, 0); speed = 4; travelLift = false;
      } else if (m.playing && G > 0.85 && dropB < 64 && bar % 8 === 4 && side === "b" && !otherBusy) {
        // after the drop, when it's at its fullest: one bar of fist pumps in every eight, punched down on the kick
        st.gesture = "pump";
        goal = shoulderW(arm).add(V(s * 0.12, 0.18 + 0.16 * (1 - curve(ph - 0.02)), 0.25));
        pose = "fist"; palm = V(-s, 0, 0.6).normalize(); fwd = V(0, 1, 0.3); pole = V(s * 0.6, -1, 0.2); speed = 18; travelLift = false;
      } else if (m.playing && G > 0.6 && G <= 0.85 && bar % 16 === 12 && kickOn > 0.5 && side === "b" && !otherBusy) {
        // a full groove: a finger up for a bar now and then
        st.gesture = "point";
        goal = shoulderW(arm).add(V(s * 0.1, 0.38 + 0.03 * curve(ph), 0.18));
        pose = "point"; palm = V(-s, 0, 0.7).normalize(); fwd = V(0, 1, 0.1); pole = V(s, -0.6, 0); speed = 8; travelLift = false;
      } else if (own || m.playing) {
        // on the jog (or by the mixer), fingers tapping the beat
        goal = own ? anchorPos(side + ".jog") : restFor(arm, side);
        pose = own ? "flat" : "rest";
        if (m.playing) goal.y += 0.01 * (1 - curve(ph - 0.05)) * G * kickOn;
      } else {
        goal = restFor(arm, side);
      }
      arm.goal.copy(goal);
      goal = goal.clone(); goal.y -= press * 0.008; goal.y += lift;
      const dist = arm.tip.distanceTo(goal);
      if (!arm.ready) { arm.tip.copy(goal); arm.ready = true; }
      arm.tip.lerp(goal, 1 - Math.exp(-dt * speed));
      arm.H.pose(pose, Math.min(1, dt * 14));
      arm.palm.lerp(palm, Math.min(1, dt * 10)).normalize();
      arm.gripA += (gripT - arm.gripA) * Math.min(1, dt * 20); arm.H.grip.rotation.y = arm.gripA;
      arm.roll += (rollT - arm.roll) * Math.min(1, dt * 12);
      // the wrist follows the knob closely while gripping, and swings back quickly on a regrip
      arm.yaw += (yawT - arm.yaw) * Math.min(1, dt * (t - arm.regrip < 0.25 ? 14 : 22));
      const shown = arm.tip.clone(); if (travelLift) shown.y += Math.min(0.05, dist * 0.4);
      solve(arm, shown, arm.palm, pole, fwd);
    }
  };
  return api;
}
