/**
 * amp's mark: the ON AIR lamp split between two DJs, back to back. Deck A's
 * half is orange, deck B's is blue; the gap between them is the spine, and
 * the halves sit slightly off level (two different people sharing a booth).
 *
 * In the app it is live: each half lights when that deck is on air (its
 * channel is up and the crossfader lets it through), so the logo in the
 * header shows the real state of the mix. Same geometry as the brand files
 * (R 50, gap 9, offset 7).
 */
const R = 50, GAP = 9, OFFSET = 7;
const g = GAP / 2;
const HALF_A = `M${-g} ${-R - OFFSET} A${R} ${R} 0 0 0 ${-g} ${R - OFFSET} Z`;
const HALF_B = `M${g} ${-R + OFFSET} A${R} ${R} 0 0 1 ${g} ${R + OFFSET} Z`;
const VIEW = `${-R - g - 1} ${-R - OFFSET - 1} ${2 * R + GAP + 2} ${2 * R + 2 * OFFSET + 2}`;

/** The mark as inline SVG. Halves carry data-half so the header can light them. */
export function lampSvg(className = "", label = "amp"): string {
  return `<svg class="${className}" viewBox="${VIEW}" role="img" aria-label="${label}"><path data-half="a" d="${HALF_A}" fill="#FF7A3D"/><path data-half="b" d="${HALF_B}" fill="#4D7CFF"/></svg>`;
}

/** Light each half by whether its deck is on air. Off air the half stays as a dim shape. */
export function setLamp(root: Element | Document, onAir: { a: boolean; b: boolean }): void {
  root.querySelectorAll<SVGPathElement>("[data-lampmark] [data-half]").forEach((p) => {
    const lit = onAir[p.dataset.half as "a" | "b"];
    p.setAttribute("fill-opacity", lit ? "1" : "0.22");
  });
}
