// @ts-nocheck
// The crowd: the listeners in the lounge. Each is an original, simple figure (legs, body, arms, head, hair) with
// its own height, skin, clothes and temperament: how much they move, how late or early they are on the kick,
// whether they nod, bounce or sway, and how likely they are to throw a hand up. They all hear the same track,
// so they move with its intensity, its kicks, its builds and its drops; nobody moves when nothing's playing.
// One of them is you: your avatar does what you press. In the lounge they're not only dancing: they stand in
// groups and talk, laugh, sip a drink, wander between groups, and turn to the booth when the music calls them.
import * as THREE from "three";
import { rnd } from "./tex.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { BUILDS, torsoGeometry, makeHead, addHair, makeMitten, makeShoe } from "./body";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp, smooth = THREE.MathUtils.smoothstep;
const Y = V(0, 1, 0), ZAX = V(0, 0, 1);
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
  const legT = 0.265 * H, legS = 0.265 * H, hipH = 0.52 * H, torsoL = 0.3 * H, armU = 0.17 * H, armF = 0.16 * H, sc = H / 1.7;
  // the figure: a build, a top (tee, long sleeves, a hoodie, a jacket over a shirt) and a bottom (trousers, shorts, a skirt)
  const B = BUILDS[pick(["slim", "slim", "broad", "curvy", "curvy", "solid"])];
  const topKind = you ? "hoodie" : pick(["tee", "tee", "long", "hoodie", "jacket", "jacket"]);
  const botKind = you ? "pants" : pick(["pants", "pants", "pants", "shorts", "skirt"]);
  const pelvis = new THREE.Group(); g.add(pelvis);
  const torso = new THREE.Group(); pelvis.add(torso);
  const wide = B.shoulder / 0.15;
  const body = new THREE.Mesh(torsoGeometry(B, torsoL, sc), top); torso.add(body);
  if (topKind === "jacket") {
    const shirt = mat(pick([0xe9e6df, 0x1f1f24, 0x8a3a3a, 0xd9cbb0]));
    const front = new THREE.Mesh(new RoundedBoxGeometry(0.075 * sc, torsoL * 0.62, 0.02, 2, 0.008), shirt); front.position.set(0, torsoL * 0.55, B.chest * B.depth * sc * 0.97); torso.add(front);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.06 * sc, 0.014, 8, 20), top); collar.position.y = torsoL * 0.97; collar.rotation.x = Math.PI / 2; torso.add(collar);
  }
  if (topKind === "hoodie") {
    const hood = new THREE.Mesh(new THREE.TorusGeometry(0.075 * sc, 0.035 * sc, 10, 22), top); hood.position.set(0, torsoL * 0.95, -0.06 * sc); hood.rotation.x = 1.15; hood.scale.set(1.15, 1, 0.8); torso.add(hood);
    for (const sx of [-1, 1]) { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.1, 6), mat(0xefe9e4)); st.position.set(sx * 0.03, torsoL * 0.84, B.chest * B.depth * sc * 0.98); torso.add(st); }
  }
  const hipM = new THREE.Mesh(new THREE.CapsuleGeometry(B.hip * sc * 0.92, 0.04, 4, 12), bottom); hipM.rotation.z = Math.PI / 2; hipM.scale.set(1, 1, B.depth); hipM.position.y = -0.02; pelvis.add(hipM);
  if (botKind === "skirt") { const sk = new THREE.Mesh(new THREE.CylinderGeometry(B.hip * sc * 1.02, B.hip * sc * 1.55, legT * 0.85, 22, 1, true), bottom); sk.material.side = THREE.DoubleSide; sk.position.y = -legT * 0.4; sk.scale.z = 0.85; pelvis.add(sk); }
  const neck = new THREE.Group(); neck.position.y = torsoL + 0.01; torso.add(neck);
  const neckM = cap(0.034 * sc, 0.05, skin); neckM.position.y = 0.02; neck.add(neckM);
  const hairCol2 = hairCol;
  const parts = makeHead(skin, { hairColor: hairCol2, r: 0.098 * sc, beard: !you && q() < 0.16 });
  const head = parts.head; head.position.y = 0.11 * sc; neck.add(head);
  const style = you ? "beanie" : pick(["short", "short", "buzz", "curly", "afro", "bun", "ponytail", "long", "braids", "bald", "beanie", "cap"]);
  addHair(head, style, hair, you ? mat(0xFF7A3D, 1) : hatMat, 0.098 * sc);
  const eyes = parts.eyes;
  // limbs, laid out in world space; a tee shows the forearms, shorts and a skirt the shins
  const legMat = botKind === "skirt" ? skin : bottom, shinMat = botKind === "pants" ? bottom : skin;
  const thighs = [cap(0.064 * (B.hip / 0.13), legT - 0.08, legMat), cap(0.064 * (B.hip / 0.13), legT - 0.08, legMat)];
  const shins = [cap(0.05, legS - 0.08, shinMat), cap(0.05, legS - 0.08, shinMat)];
  const sole = mat(0xf0ece4, 0.6);
  const shoes = [0, 1].map(() => makeShoe(shoe, sole, sc));
  const armR = 0.046 * wide;
  const uppers = [cap(armR, armU - 0.06, top), cap(armR, armU - 0.06, top)];
  const fores = [cap(armR * 0.86, armF - 0.05, topKind === "tee" ? skin : top), cap(armR * 0.86, armF - 0.05, topKind === "tee" ? skin : top)];
  const mitts = [-1, 1].map((s) => makeMitten(skin, s, sc));
  const hands = mitts.map((m) => m.hand);
  const loose = [...thighs, ...shins, ...shoes, ...uppers, ...fores, ...hands];
  for (const o of loose) scene.add(o);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = true; } });
  for (const o of loose) { o.castShadow = shadows; o.receiveShadow = true; }
  const shoulders = [-1, 1].map((s) => { const o = new THREE.Object3D(); o.position.set(s * B.shoulder * sc * 0.92, torsoL * 0.88, 0); torso.add(o); return o; });
  const hips = [-1, 1].map((s) => { const o = new THREE.Object3D(); o.position.set(s * B.hip * sc * 0.62, -0.03, 0); pelvis.add(o); return o; });
  const P = {
    id, you, g, pelvis, torso, neck, head, eyes, parts, mitts, thighs, shins, shoes, uppers, fores, hands, shoulders, hips, loose, H, hipH, legT, legS, armU, armF,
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

  // ---------- a lounge, not a dance floor ----------
  // People come in small groups and mostly face each other: one talks at a time, the others listen and nod, now and
  // then the group laughs, some hold a drink and sip it, and once in a while someone wanders over to another group
  // and later back. Each has a pull to the booth ("attention"): it rises with the music, and jumps to the DJ when
  // something is coming (a build, the last bars before a drop, the DJ's hands up) so they're already turned and
  // moving when it lands; it ebbs back to the group in the calm parts and breakdowns.
  const GROUPS = [[0], [1, 5], [2, 6, 10], [3, 7], [4, 8], [9, 11, 12]];
  const DJ = V(0, 0, -1.43);
  const groups = GROUPS.map((m, gid) => ({ gid, speaker: -1, nextTalk: 0, laughUntil: 0, nextLaugh: 6 + gid * 3.7 }));
  for (const [gid, m] of GROUPS.entries()) for (const i of m) { const p = people[i]; p.group = gid; p.groupNow = gid; }
  for (const p of people) {
    // a well-mixed seed: neighbouring ids would otherwise draw alike (and everyone would wander, or nobody)
    const q = rnd(Math.floor((((Math.sin((p.id + 1) * 12.9898 + 78.233) * 43758.5453) % 1) + 1) % 1 * 2e9) + 1);
    p.home = p.g.position.clone(); p.pos = p.home.clone(); p.yaw = p.yaw0; p.att = 0.5; p.fan = p.you ? 1 : 0.15 + q() * 0.7;
    p.wander = q() < 0.3; p.nextWalk = 45 + q() * 150; p.walk = null; p.wph = 0; p.glance = 0; p.nextGlance = q() * 8; p.nodT = 0;
    p.sipUntil = 0; p.nextSip = 8 + q() * 20; p.drink = !p.you && q() < 0.45;
    if (p.drink) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.027, 0.11, 14), new THREE.MeshStandardMaterial({ color: q() < 0.5 ? 0xc0392b : 0xd9a441, roughness: 0.35, transparent: true, opacity: 0.9 }));
      cup.castShadow = false; scene.add(cup); p.cup = cup; p.loose.push(cup);
    }
  }
  const angTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
  const lerpAng = (a, b, k) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * k; };
  /** The others this person is with now (visible, same group); alone, the nearest visible person. */
  const company = (p) => {
    const m = people.filter((o) => o !== p && o.g.visible && o.groupNow === p.groupNow && !o.walk);
    if (m.length || p.walk) return m;
    let best = null, bd = 1e9;
    for (const o of people) if (o !== p && o.g.visible && !o.walk) { const d = o.pos.distanceTo(p.pos); if (d < bd) { bd = d; best = o; } }
    return best && bd < 1.6 ? [best] : [];
  };

  const curve = (x) => Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * x), 1.6);
  /** m: the room now — { playing, phase, beat, bar, barBeat, I, kickBar, brk, dropBeats, toDropBeats, dj: what the DJ is showing (hands, pump, point, rise), cheer: the DJ just brought something in } */
  api.update = (dt, m) => {
    const t = performance.now() / 1000;
    const pre = m.playing && m.toDropBeats <= 8, pre1 = m.playing && m.toDropBeats <= 1.05, hitNow = m.playing && m.dropBeats < 2; // its first two beats
    const zone = hitNow || (m.playing && m.dropBeats < 8) ? "hit" : pre1 ? "pre1" : pre ? "pre" : "";
    const calling = pre || zone === "hit" || !!m.dj || m.cheer; // the booth is calling: everyone turns to it
    // each group: who talks, and the odd laugh
    for (const gr of groups) {
      const mem = people.filter((p) => p.g.visible && p.groupNow === gr.gid && !p.walk && !p.you);
      if (t > gr.nextTalk) { gr.speaker = mem.length > 1 ? mem[Math.floor(Math.random() * mem.length)].id : -1; gr.nextTalk = t + 2 + Math.random() * 4; }
      if (t > gr.nextLaugh) { if (mem.length > 1 && !calling) gr.laughUntil = t + 1.1 + Math.random() * 0.6; gr.nextLaugh = t + 10 + Math.random() * 25; }
    }
    for (const p of people) {
      if (!p.g.visible) continue;
      const q = rnd(Math.floor(p.seed) + (m.bar || 0) * 31 + (m.dj ? m.dj.length * 7 : 0) + (m.cheer ? 3 : 0) + zone.length * 11);
      const I = m.playing ? m.I : 0;
      const ph = ((m.phase || 0) - p.lag + 1) % 1, barPh = (((m.barBeat || 0) + (m.phase || 0)) / 4) % 1;
      const hit = zone === "hit", build = m.playing && m.toDropBeats < 32 && I < 0.55, deep = (m.playing && m.brk) || build;
      // the moment it lands, nobody eases in: they're already there
      const snap = hitNow ? 20 : 1;
      p.kickOn += ((m.playing ? clamp((m.kickBar - 0.15) / 0.5, 0, 1) : 0) - p.kickOn) * Math.min(1, dt * 1.5 * snap);
      const kickOn = p.kickOn;

      // ---- where they are and who they face ----
      const others = company(p), solo = !others.length;
      const gr = groups[p.groupNow], speaking = gr.speaker === p.id, laughing = t < gr.laughUntil && !solo;
      let attT = !m.playing ? 0.1 * p.fan : clamp(p.fan * 0.4 + Math.pow(I, 2) * 0.6 - (deep && !pre ? 0.3 : 0), 0, 1);
      if (calling) attT = p.shy ? 0.75 : 1;
      if (solo) attT = Math.max(attT, 0.6);
      if (p.you) attT = 1;
      p.att += (attT - p.att) * Math.min(1, dt * (attT > p.att ? (calling ? 5 : 1.2) : 0.25));
      const att = p.att;
      // wandering over to another group, and back
      if (!p.you && p.wander && !p.walk && t > p.nextWalk && att < 0.45 && !calling && m.toDropBeats > 24) {
        const away = p.groupNow !== p.group;
        const dest = away ? p.group : (() => { const g2 = groups.filter((g) => g.gid !== p.group && g.gid !== 0 && people.some((o) => o.g.visible && o.groupNow === g.gid && o !== p)); return g2.length ? g2[Math.floor(Math.random() * g2.length)].gid : -1; })();
        p.nextWalk = t + (away ? 25 + Math.random() * 40 : 60 + Math.random() * 120);
        if (dest >= 0) {
          let to;
          if (dest === p.group) to = p.home.clone();
          else {
            const mem = people.filter((o) => o.g.visible && o.groupNow === dest && o !== p);
            const c = mem.reduce((acc, o) => acc.add(o.pos), V()).multiplyScalar(1 / mem.length);
            const a = angTo(DJ, c) + (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.5);
            to = c.clone().add(V(Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5));
          }
          p.walk = { from: p.pos.clone(), to, t0: t, dur: Math.max(1.2, p.pos.distanceTo(to) / 0.75), dest };
        }
      }
      let walking = 0, heading = p.yaw;
      if (p.walk) {
        const k = clamp((t - p.walk.t0) / p.walk.dur, 0, 1), e = smooth(k, 0, 1);
        const prev = p.pos.clone();
        p.pos.lerpVectors(p.walk.from, p.walk.to, e);
        const step = prev.distanceTo(p.pos);
        p.wph += step / 0.32; // a stride of 32 cm
        heading = angTo(p.walk.from, p.walk.to);
        walking = Math.sin(Math.PI * k) > 0.05 ? 1 : 0;
        if (k >= 1) { p.groupNow = p.walk.dest; p.walk = null; }
      }
      p.g.position.copy(p.pos);
      // facing: the group, the booth, or between, by attention; walking, where they're going
      const toGroup = solo ? angTo(p.pos, DJ) : angTo(p.pos, others.reduce((acc, o) => acc.add(o.pos), V()).multiplyScalar(1 / others.length));
      const face = walking ? heading : lerpAng(toGroup, angTo(p.pos, DJ), att);
      p.yaw = lerpAng(p.yaw, face, Math.min(1, dt * (calling ? 6 : 2.5)));
      // a glance at the booth now and then while talking
      if (t > p.nextGlance) { p.glance = att < 0.6 && !walking ? 1 : 0; p.nextGlance = t + (p.glance ? 1.2 + Math.random() : 5 + Math.random() * 9); }
      const glanceYaw = p.glance ? clamp(lerpAng(0, angTo(p.pos, DJ) - p.yaw, 1), -1.1, 1.1) : 0;

      // ---- what this person does: decided each bar, at each change of what's coming, and whenever the DJ shows the room something ----
      const key = `${m.bar}|${m.dj || ""}|${m.cheer ? 1 : 0}|${zone}`;
      if (p.planKey !== key || !m.playing) {
        p.planKey = key;
        const r = q(), hype = p.shy ? p.hype * 0.4 : p.hype, keen = 0.35 + 0.65 * hype;
        p.plan = !m.playing ? "idle"
          : zone === "pre1" ? (r < 0.4 + 0.5 * hype ? "load" : "watch")                                  // the beat before: crouch, ready
          : hit ? (r < 0.55 + 0.45 * hype ? (r < 0.3 ? "both" : r < 0.5 ? "jump" : "one") : "jump")      // it lands: already up
          : zone === "pre" ? (r < 0.35 + 0.55 * hype ? "rise" : "watch")                                  // the last bars of the build
          : m.cheer && r < 0.55 * keen + 0.2 ? (r < 0.25 ? "both" : r < 0.45 ? "jump" : "one")
          : m.dj === "hands" ? (r < 0.9 * keen ? (r < 0.5 ? "both" : "one") : "jump")
          : m.dj === "pump" && r < 0.7 * keen ? "pump"
          : m.dj === "point" && r < 0.55 * keen ? "one"
          : m.dj === "rise" && r < 0.75 * keen ? "rise"
          : deep ? (r < 0.6 ? "social" : "sway")
          : I > 0.85 && att > 0.7 && r < 0.25 * hype ? "pump"
          : I > 0.75 && att > 0.7 && r < 0.15 * hype ? "one"
          : I > 0.6 && att > 0.7 && m.bar % 16 >= 14 && r < 0.35 * hype ? "clap"
          : "groove";
      }
      let plan = p.plan;
      if (p.doing && p.doing.until > t) plan = p.doing.plan;
      if (p.you) plan = api.youDo.has("hands") ? "both" : api.youDo.has("clap") ? "clap" : api.youDo.has("jump") ? "jump" : m.playing ? "groove" : "idle";
      // turned to the group, a groove is a social one: talking, listening, a sip, moving a little with the music
      const social = !p.you && att < 0.55 && (plan === "groove" || plan === "social" || plan === "sway" || plan === "idle");
      if (walking) plan = "walk";
      else if (social) plan = laughing ? "laugh" : t < p.sipUntil ? "sip" : speaking ? "talk" : "listen";
      if (p.drink && !walking && social && t > p.nextSip && !speaking) { p.sipUntil = t + 1.6; p.nextSip = t + 12 + Math.random() * 25; }
      p.now = plan;
      const G = I * p.groove * (0.3 + 0.7 * att);
      // ---- body: smooth curves on the beat; how big they get follows the track (and how much they're dancing) ----
      const bounceAmt = p.style === "bounce" ? 1 : p.style === "nod" ? 0.45 : 0.6;
      p.aDip += ((m.playing ? (0.006 + 0.06 * Math.pow(G, 1.2)) * bounceAmt * kickOn : 0) - p.aDip) * Math.min(1, dt * 2 * snap);
      p.deepW += ((deep && !pre ? 1 : 0) - p.deepW) * Math.min(1, dt * 1.2 * snap);
      const groove = 1 - p.deepW;
      // the build's last bars: knees going in time, deeper as it nears; the beat before: down, loaded
      const tense = zone === "pre" ? 0.012 + 0.025 * smooth(1 - m.toDropBeats / 8, 0, 1) : 0;
      const load = plan === "load" ? 0.07 * smooth(1 - m.toDropBeats, 0, 1) : 0;
      p.dip = walking ? 0.015 * Math.abs(Math.sin(p.wph * Math.PI)) : groove * p.aDip * curve(ph - 0.05) + tense * curve(ph) + load + p.deepW * 0.01 * curve((barPh * 2) % 1) + (m.playing ? 0 : 0.003 * (0.5 + 0.5 * Math.sin(t * 1.3 + p.seed)));
      // jumps: off the floor between beats, landing on the beat
      const hopT = plan === "jump" && m.playing ? (0.06 + 0.06 * G) * (1 - curve(ph)) : 0;
      p.hop += (hopT - p.hop) * Math.min(1, dt * 25);
      p.aNod += ((m.playing ? (0.03 + (p.style === "nod" ? 0.16 : 0.09) * G) * kickOn : 0) - p.aNod) * Math.min(1, dt * 2 * snap);
      // talking: little nods and tilts; listening: a nod now and then; laughing: head back, shoulders going
      let talkNod = 0, talkTilt = 0, laughBack = 0;
      if (plan === "talk") { talkNod = 0.05 * Math.sin(t * 7.3 + p.seed) * Math.sin(t * 2.1 + p.seed * 2); talkTilt = 0.08 * Math.sin(t * 0.9 + p.seed); }
      if (plan === "listen") { if (t > p.nodT + 2.4 + (p.seed % 1.7)) p.nodT = t; talkNod = 0.1 * Math.max(0, Math.sin(Math.min(1, (t - p.nodT) / 0.5) * Math.PI)); talkTilt = 0.06 * Math.sin(p.seed); }
      if (plan === "laugh") laughBack = 0.22 + 0.03 * Math.sin(t * 22);
      p.nod = groove * p.aNod * curve(ph - 0.12) * (social ? 0.5 : 1) + p.deepW * (m.playing ? 0.04 : 0) * curve((barPh * 2) % 1) + talkNod;
      p.aSway += (((p.style === "sway" ? 0.07 : 0.03) * (0.3 + G)) - p.aSway) * Math.min(1, dt * 2);
      // standing about: weight from one foot to the other, slowly
      const shift = social ? Math.sin(t * 0.45 + p.seed) * 0.025 : 0;
      const sway = walking ? 0 : !m.playing ? Math.sin(t * 0.7 + p.seed) * 0.01 + shift : p.deepW * Math.sin(barPh * Math.PI * 2) * 0.05 + groove * Math.sin(Math.PI * (((m.beat || 0) % 2) + ph)) * p.aSway * (social ? 0.6 : 1) + shift;
      p.up += ((deep || hit || zone === "pre" ? 0.25 : 0) * att - p.up) * Math.min(1, dt * 3 * snap); const up = p.up;
      p.g.rotation.y = p.yaw + sway * 0.6;
      p.pelvis.position.set(sway * 0.25, p.hipH - p.dip + p.hop, 0);
      p.pelvis.rotation.set(0, 0, sway * 0.4);
      p.torso.rotation.set(0.05 + p.dip * 1.2 - laughBack * 0.5 + (plan === "load" ? 0.25 : 0) + (walking ? 0.05 : 0), 0, -sway * 0.7);
      p.neck.rotation.set(-0.05 + p.nod * 2.2 - up - laughBack, glanceYaw * (social ? 1 : 0) + talkTilt * 0.5, sway * 0.5 + talkTilt);
      const blink = t > p.blinkAt && t < p.blinkAt + 0.12; if (t > p.blinkAt + 0.12) p.blinkAt = t + 2 + Math.random() * 5;
      const shut = (deep && p.hype > 0.5 && !social) || (hit && p.hype > 0.6) || plan === "laugh";
      p.parts.setEyes(blink || shut ? 0.1 : plan === "laugh" ? 0.45 : 1);
      // the face: talking, laughing, a shout on the drop, a smile that grows with the music
      const mo = plan === "talk" ? 0.12 + 0.4 * Math.abs(Math.sin(t * 11 + p.seed)) * (0.4 + 0.6 * Math.abs(Math.sin(t * 3.3 + p.seed)))
        : plan === "laugh" ? 0.55 + 0.15 * Math.sin(t * 20) : hit && p.hype > 0.45 && (plan === "both" || plan === "jump") ? 0.75 : 0;
      p.parts.setMouth(mo, plan === "laugh" ? 1 : 0.35 + 0.5 * G);
      p.parts.setBrows(hit ? 1 : plan === "laugh" ? 0.6 : zone === "pre" ? 0.5 : plan === "talk" ? 0.3 + 0.3 * Math.sin(t * 2.3 + p.seed) : plan === "listen" ? 0.2 : 0);
      p.g.updateMatrixWorld(true);

      // ---- legs: feet planted (off the floor on a jump), stepping when walking ----
      const fwdW = V(Math.sin(p.g.rotation.y), 0, Math.cos(p.g.rotation.y)), side = V(fwdW.z, 0, -fwdW.x);
      for (let k = 0; k < 2; k++) {
        const Hj = p.hips[k].getWorldPosition(V());
        let F;
        if (walking) {
          const s = Math.sin(p.wph * Math.PI + (k ? Math.PI : 0));
          F = p.pos.clone().addScaledVector(side, (k ? 1 : -1) * 0.1).addScaledVector(fwdW, s * 0.16); F.y = 0.07 + Math.max(0, -Math.cos(p.wph * Math.PI + (k ? Math.PI : 0))) * 0.06;
        } else { F = p.feet[k].clone().applyAxisAngle(Y, p.g.rotation.y).add(p.g.position); F.y = 0.07 + Math.max(0, p.hop - 0.01); }
        const { J, T } = ik(Hj, F, p.legT, p.legS, fwdW.clone().add(V(0, 0.1, 0)));
        place(p.thighs[k], Hj, J); place(p.shins[k], J, T);
        p.shoes[k].position.set(T.x, T.y - 0.07, T.z); p.shoes[k].rotation.set(0, p.g.rotation.y, 0);
      }
      // ---- arms: the gesture of the moment; a drink stays in the right hand ----
      const local = (x, y, z) => p.torso.localToWorld(V(x, y, z));
      const sh = p.shoulders.map((o) => o.getWorldPosition(V()));
      const L = p.armU + p.armF, sy = p.shoulders[0].position.y;
      const down = (x, z = 0.08) => local(x * 0.2, sy - L * 0.78, z);
      const cupHand = (x) => local(x * 0.13, sy - L * 0.42, 0.2);
      let targets;
      switch (plan) {
        case "both": targets = [-1, 1].map((s) => local(s * 0.22, sy + L * 0.92 - 0.04 * curve(ph), 0.1)); break;
        case "one": { const s = p.drink ? 1 : p.id % 2 ? 1 : -1; targets = [-1, 1].map((x) => x === s ? local(x * 0.18, sy + L * 0.9 - 0.04 * curve(ph), 0.1) : down(x)); break; }
        case "pump": { const s = p.id % 2 ? 1 : -1, upk = 1 - curve(ph - 0.02); targets = [-1, 1].map((x) => x === s ? local(x * 0.2, sy + L * (0.45 + 0.4 * upk), 0.18) : local(x * 0.2, sy - L * 0.7, 0.1)); break; }
        case "rise": { const k = smooth(1 - m.toDropBeats / 8, 0, 1), s = p.id % 2 ? 1 : -1; targets = [-1, 1].map((x) => x === s ? local(x * 0.2, sy - L * 0.3 + L * 1.1 * k, 0.2) : down(x, 0.06)); break; }
        case "load": targets = [-1, 1].map((x) => local(x * 0.24, sy - L * 0.6, -0.05)); break; // arms back, ready to throw up
        case "clap": { const c = curve(ph); const apart = 0.025 + 0.15 * (1 - c); targets = [-1, 1].map((x) => local(x * apart, sy - 0.02 + 0.05 * c, 0.3)); break; }
        case "walk": { const s = Math.sin(p.wph * Math.PI); targets = [-1, 1].map((x, k) => local(x * 0.2, sy - L * 0.8, 0.05 + (k ? -s : s) * 0.12)); break; }
        case "talk": { const g1 = 0.5 + 0.5 * Math.sin(t * 3.1 + p.seed), g2 = Math.sin(t * 1.7 + p.seed * 3); targets = [-1, 1].map((x) => (x < 0 ? local(-0.12 + 0.05 * g2, sy - L * (0.55 - 0.15 * g1), 0.22) : down(x))); break; } // a hand that talks
        case "laugh": targets = [-1, 1].map((x) => (x < 0 ? local(-0.08, sy - L * 0.5, 0.18) : down(x))); break;
        case "sip": targets = [-1, 1].map((x) => down(x)); break;
        case "listen": targets = [-1, 1].map((x) => (x < 0 && p.seed % 2 > 1 ? local(-0.05, sy - L * 0.7, 0.14) : down(x))); break; // hands together, or by the side
        default: { // groove / watch / sway / idle: the more the track is going, the more the arms come up and move with it
          const lift = clamp((G - 0.3) * 1.6, 0, 1) * (p.style === "nod" ? 0.5 : 1);
          const pumpA = (1 - curve(ph - 0.05)) * 0.08 * lift, wave = Math.sin(Math.PI * (((m.beat || 0) % 2) + ph)) * 0.08 * lift * (p.style === "sway" ? 1 : 0.4);
          targets = [-1, 1].map((x) => local(x * (0.2 - 0.06 * lift) + wave, sy - L * (0.78 - 0.5 * lift) + pumpA * (x > 0 ? 1 : 0.8), 0.06 + 0.24 * lift));
        }
      }
      if (p.drink && plan !== "both" && plan !== "one" && plan !== "pump" && plan !== "clap") targets[1] = plan === "sip" && t < p.sipUntil - 0.3 ? local(0.04, sy + 0.1, 0.13) : plan === "walk" ? local(0.15, sy - L * 0.5, 0.15) : cupHand(1);
      if (p.drink && plan === "clap") targets = [cupHand(-1).add(V(0, 0, 0)), cupHand(1)];
      const quick = plan === "clap" || plan === "pump" || hit || plan === "load" ? 30 : plan === "rise" ? 14 : 7;
      for (let k = 0; k < 2; k++) {
        if (!p.ready) p.handsW[k].copy(targets[k]);
        p.handsW[k].lerp(targets[k], 1 - Math.exp(-dt * quick));
        const s = k ? 1 : -1;
        // elbows bend back and a little out, as arms do (up high, they point out to the sides)
        const up = p.handsW[k].y > sh[k].y;
        const pole = V().subVectors(up ? local(s * 0.7, sy - 0.1, -0.1) : local(s * 0.22, sy - 0.35, -0.55), sh[k]);
        const { J, T } = ik(sh[k], p.handsW[k], p.armU, p.armF, pole);
        place(p.uppers[k], sh[k], J); place(p.fores[k], J, T);
        // the hand carries on along the forearm from the wrist; fingers curl to the gesture
        const dir = V().subVectors(T, J).normalize();
        p.hands[k].quaternion.setFromUnitVectors(ZAX, dir);
        if (dir.y > 0.5) p.hands[k].rotateZ(k ? -Math.PI / 2 : Math.PI / 2); // arms up: palms to the front
        p.hands[k].position.copy(T).addScaledVector(dir, -0.035);
        p.mitts[k].curl(plan === "pump" ? 1.2 : plan === "both" || plan === "clap" ? 0.05 : p.drink && k === 1 ? 0.85 : plan === "talk" && k === 0 ? 0.15 : 0.4);
      }
      if (p.cup) { p.cup.position.copy(p.hands[1].position).add(V(0, 0.045, 0)); p.cup.rotation.set(plan === "sip" && t < p.sipUntil - 0.3 ? -0.9 : 0, p.yaw, 0, "YXZ"); }
      p.ready = true;
    }
  };
  function dropBeatsFirst(m) { return m.dropBeats < 0.6; }
  return api;
}
