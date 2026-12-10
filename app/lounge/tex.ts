// @ts-nocheck
// Canvas textures for the room: nothing loaded from anywhere.
import * as THREE from "three";

export const rnd = (seed) => { let s = (seed * 2654435761) % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

function canvasTex(w, h, paint, { repeat, srgb = true } = {}) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  paint(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

/** Wide warm oak planks. */
export const floorTex = () => canvasTex(1024, 1024, (g, w, h) => {
  const q = rnd(7), rows = 8, ph = h / rows;
  for (let r = 0; r < rows; r++) {
    let x = -q() * 400;
    while (x < w) {
      const len = 300 + q() * 400, l = 26 + q() * 8, s = 34 + q() * 10;
      g.fillStyle = `hsl(${24 + q() * 8},${s}%,${l}%)`; g.fillRect(x, r * ph, len, ph);
      for (let k = 0; k < 14; k++) { g.strokeStyle = `rgba(30,15,8,${0.05 + q() * 0.08})`; g.lineWidth = 1 + q() * 2; const y = r * ph + q() * ph; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + len * 0.3, y + (q() - 0.5) * 10, x + len * 0.7, y + (q() - 0.5) * 10, x + len, y + (q() - 0.5) * 6); g.stroke(); }
      g.fillStyle = "rgba(10,5,3,0.55)"; g.fillRect(x, r * ph, 3, ph);
      x += len;
    }
    g.fillStyle = "rgba(10,5,3,0.6)"; g.fillRect(0, r * ph, w, 3);
  }
}, { repeat: [3, 3] });

/** Plum painted plaster. */
export const wallTex = () => canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = "#3a2a37"; g.fillRect(0, 0, w, h);
  const q = rnd(3); for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${q() > 0.5 ? "255,240,250" : "0,0,0"},${q() * 0.035})`; g.fillRect(q() * w, q() * h, 2, 2); }
}, { repeat: [4, 2] });

/** Night out of the window: sky, a far skyline with lit windows. */
export const skyTex = () => canvasTex(512, 600, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#0b0c2a"); gr.addColorStop(0.6, "#2a2160"); gr.addColorStop(1, "#5a3a78");
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  const q = rnd(11);
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(255,255,255,${q() * 0.7})`; g.fillRect(q() * w, q() * h * 0.5, 1.5, 1.5); }
  // moon
  const m = g.createRadialGradient(380, 110, 0, 380, 110, 60); m.addColorStop(0, "rgba(255,245,225,1)"); m.addColorStop(0.35, "rgba(255,245,225,0.9)"); m.addColorStop(0.4, "rgba(255,230,200,0.25)"); m.addColorStop(1, "rgba(255,230,200,0)");
  g.fillStyle = m; g.fillRect(300, 30, 160, 160);
  for (const [layer, col] of [[0, "#1a1436"], [1, "#100c22"]]) {
    let x = 0; while (x < w) {
      const bw = 30 + q() * 60, bh = (layer ? 160 : 230) + q() * (layer ? 200 : 160);
      g.fillStyle = col; g.fillRect(x, h - bh, bw, bh);
      for (let yy = h - bh + 8; yy < h - 6; yy += 12) for (let xx = x + 5; xx < x + bw - 6; xx += 10) if (q() < (layer ? 0.32 : 0.15)) { g.fillStyle = q() < 0.7 ? "rgba(255,200,120,0.9)" : "rgba(170,200,255,0.8)"; g.fillRect(xx, yy, 5, 6); }
      x += bw + 2;
    }
  }
});

/** A round woven rug. */
export const rugTex = () => canvasTex(512, 512, (g, w) => {
  const c = w / 2;
  for (let r = c; r > 0; r -= 6) { const k = Math.floor(r / 6); g.fillStyle = k % 9 < 1 ? "#a8564a" : k % 9 < 2 ? "#d8b48a" : k % 2 ? "#4a3240" : "#523848"; g.beginPath(); g.arc(c, c, r, 0, 7); g.fill(); }
  const q = rnd(5); for (let i = 0; i < 6000; i++) { g.fillStyle = `rgba(0,0,0,${q() * 0.12})`; g.fillRect(q() * w, q() * w, 2, 2); }
});

/** An original record sleeve: a circle on a flat colour. */
export const sleeveTex = () => canvasTex(256, 256, (g, w) => {
  g.fillStyle = "#e9e1d2"; g.fillRect(0, 0, w, w);
  g.fillStyle = "#c2452f"; g.beginPath(); g.arc(w / 2, w / 2, w * 0.33, 0, 7); g.fill();
  g.fillStyle = "#e9e1d2"; g.beginPath(); g.arc(w / 2, w / 2, w * 0.1, 0, 7); g.fill();
  g.fillStyle = "#1d1a17"; g.fillRect(w * 0.08, w * 0.86, w * 0.4, 6);
});

/** Soft round sprite for haze. */
export const dotTex = () => canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.3, "rgba(255,255,255,0.5)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
}, { srgb: false });

/** Fabric for the acoustic panels and the booth front. */
export const fabricTex = (base) => canvasTex(256, 256, (g, w) => {
  g.fillStyle = base; g.fillRect(0, 0, w, w);
  for (let y = 0; y < w; y += 2) { g.fillStyle = `rgba(0,0,0,${y % 4 ? 0.08 : 0.02})`; g.fillRect(0, y, w, 1); }
  for (let x = 0; x < w; x += 2) { g.fillStyle = `rgba(255,255,255,${x % 4 ? 0.03 : 0.0})`; g.fillRect(x, 0, 1, w); }
}, { repeat: [2, 2] });
