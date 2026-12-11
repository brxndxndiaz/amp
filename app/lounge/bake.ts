// @ts-nocheck
// Static parts of the room, merged: every mesh that never moves becomes part of one mesh per material (and per
// shadow setting), so the room costs a handful of draw calls instead of one per shelf, box, plank and record.
// Left alone: whatever is in `keep` (animated parts and their children), instanced and skinned meshes, transparent
// materials (they need sorting per object), multi-material meshes, and meshes with children.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** Materials that look the same are treated as one (the room's helpers make a fresh material per mesh), except
 * `live` ones, which something changes while it runs: those keep their own group. */
const looks = (m) => [m.type, m.color?.getHex(), m.emissive?.getHex(), m.emissiveIntensity, m.roughness, m.metalness, m.map?.uuid, m.normalMap?.uuid, m.roughnessMap?.uuid, m.emissiveMap?.uuid, m.toneMapped, m.side, m.flatShading, m.vertexColors, m.opacity, m.fog, m.envMapIntensity].join(",");

export function bakeStatic(scene, roots, keep = [], liveMats = []) {
  const kept = new Set(), live = new Set(liveMats);
  for (const k of keep) k?.traverse?.((o) => { kept.add(o); if (o.material) for (const x of [].concat(o.material)) live.add(x); });
  const buckets = new Map(), taken = [];
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || kept.has(o) || o.children.length) return;
      const mat = o.material;
      if (Array.isArray(mat) || mat.transparent || o.morphTargetInfluences || !o.visible) return;
      const key = `${live.has(mat) ? mat.uuid : looks(mat)}|${o.castShadow}|${o.receiveShadow}|${o.renderOrder}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { mat, cast: o.castShadow, recv: o.receiveShadow, order: o.renderOrder, items: [] }));
      b.items.push(o);
    });
  }
  let merged = 0, removed = 0;
  for (const b of buckets.values()) {
    if (b.items.length < 2) continue;
    const needUv = !!(b.mat.map || b.mat.normalMap || b.mat.roughnessMap || b.mat.emissiveMap || b.mat.alphaMap || b.mat.aoMap);
    const gs = b.items.map((o) => {
      let g = o.geometry.index ? o.geometry.clone() : o.geometry.clone().setIndex([...Array(o.geometry.attributes.position.count).keys()]);
      for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name) || (name === "uv" && !needUv)) g.deleteAttribute(name);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (needUv && !g.attributes.uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.morphAttributes = {};
      return g.applyMatrix4(o.matrixWorld);
    });
    const g = mergeGeometries(gs, false);
    for (const x of gs) x.dispose();
    if (!g) continue;
    const m = new THREE.Mesh(g, b.mat);
    m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.order; m.name = "baked";
    m.matrixAutoUpdate = false; m.updateMatrix();
    scene.add(m);
    for (const o of b.items) { o.parent?.remove(o); taken.push(o); }
    merged++; removed += b.items.length;
  }
  return { merged, removed };
}
