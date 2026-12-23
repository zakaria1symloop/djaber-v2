// Map of the delivery section (docs/specs/15-vitrine.md §4): Algeria as a field of dots, its 69 wilayas, and the road
// from Algiers to Tamanrasset. Longitudes and latitudes, rounded: a drawing for the eye, not a reference map. No React.
type LonLat = readonly [number, number];

const BORDER: readonly LonLat[] = [
  [-2.2, 35.1], [-1.4, 35.35], [-0.65, 35.75], [0.1, 36.0], [1.3, 36.55], [2.45, 36.65], [3.06, 36.85], [3.95, 36.95], [5.1, 36.85], [5.8, 36.9],
  [6.5, 37.1], [7.2, 37.1], [7.8, 37.0], [8.6, 36.95], [8.2, 36.5], [8.4, 36.4], [8.25, 35.6], [8.35, 35.1], [8.25, 34.65], [7.5, 34.1],
  [7.55, 33.7], [8.1, 33.05], [8.35, 32.5], [9.05, 32.1], [9.5, 30.25], [9.85, 28.9], [9.75, 27.5], [9.75, 26.5], [9.35, 26.1], [9.95, 25.0],
  [10.3, 24.4], [10.75, 24.55], [11.55, 24.1], [12.0, 23.5], [8.6, 21.6], [5.95, 19.5], [4.25, 19.15], [3.15, 19.05], [3.15, 19.7], [2.05, 20.15],
  [1.8, 20.6], [-1.55, 22.8], [-4.9, 24.95], [-8.68, 27.4], [-8.68, 28.8], [-7.05, 29.6], [-5.25, 30.0], [-4.85, 30.5], [-3.7, 30.9], [-3.65, 31.65],
  [-2.6, 32.1], [-1.3, 32.25], [-1.1, 32.65], [-1.4, 32.85], [-1.75, 33.9], [-1.8, 34.5],
];

/** Seat of each wilaya, by its number (1 to 69). */
export const WILAYAS: readonly LonLat[] = [
  [-0.29, 27.87], [1.33, 36.17], [2.87, 33.8], [7.11, 35.88], [6.17, 35.56], [5.06, 36.7], [5.73, 34.85], [-2.22, 31.62], [2.83, 36.47], [3.9, 36.37],
  [5.52, 22.79], [8.12, 35.4], [-1.32, 34.88], [1.32, 35.37], [4.05, 36.71], [3.06, 36.75], [3.25, 34.67], [5.77, 36.8], [5.41, 36.19], [0.15, 34.83],
  [6.91, 36.88], [-0.63, 35.19], [7.77, 36.9], [7.43, 36.46], [6.61, 36.37], [2.75, 36.26], [0.09, 35.93], [4.54, 35.71], [0.14, 35.4], [5.33, 31.95],
  [-0.63, 35.7], [1.02, 33.68], [8.47, 26.48], [4.76, 36.07], [3.47, 36.76], [8.31, 36.77], [-8.13, 27.67], [1.81, 35.61], [6.86, 33.37], [7.14, 35.43],
  [7.95, 36.29], [2.45, 36.59], [6.26, 36.45], [1.97, 36.26], [-0.31, 33.27], [-1.14, 35.3], [3.67, 32.49], [0.56, 35.74], [0.23, 29.26], [0.95, 21.33],
  [5.07, 34.43], [-2.17, 30.13], [2.47, 27.19], [5.77, 19.57], [6.06, 33.1], [9.48, 24.55], [5.92, 33.95], [2.88, 30.58], [2.1, 34.11], [5.37, 35.39],
  [5.71, 35.22], [8.06, 34.74], [-1.26, 34.22], [2.32, 35.21], [2.91, 35.45], [3.5, 34.15], [2.75, 35.89], [4.18, 35.21], [0.55, 32.9],
];
export const ALGER = 16;
export const GHARDAIA = 47;
export const IN_SALAH = 53;
export const TAMANRASSET = 11;

/** The map is drawn in a square of 100 × 100. */
export const project = ([lon, lat]: LonLat) => ({ x: (lon + 8.98) * 4.72, y: (37.45 - lat) * 5.37 });
const round = (v: number) => Math.round(v * 100) / 100;
const border = BORDER.map(project);

/** Is a point of the drawing inside the country? (even-odd rule) */
export function inside(x: number, y: number) {
  let hit = false;
  border.forEach((a, i) => {
    const b = border[(i || border.length) - 1]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  });
  return hit;
}

/** Every dot of the land, in one path: lines of length 0, drawn by their round ends. */
export const LAND = (() => {
  const gap = 2.5;
  let d = '';
  for (let row = 0; row * gap * 0.866 < 100; row++)
    for (let col = 0; col <= 100 / gap; col++) {
      const x = col * gap + (row % 2 ? gap / 2 : 0);
      const y = row * gap * 0.866;
      if (inside(x, y)) d += `M${round(x)} ${round(y)}h0`;
    }
  return d;
})();

/** National road 1, from Algiers to Tamanrasset, through the seats it crosses (plus Arak, which is not a wilaya). */
const ROAD: readonly LonLat[] = [...[ALGER, 26, 17, 3, GHARDAIA, 58, IN_SALAH].map((id) => WILAYAS[id - 1]!), [3.73, 25.28], WILAYAS[TAMANRASSET - 1]!];
const road = ROAD.map(project);
/** The road as a smooth line, cut in short pieces, with the length covered at each of its towns. */
const drawn = (() => {
  const pts = [road[0]!];
  const towns = [0];
  let length = 0;
  for (let i = 0; i < road.length - 1; i++) {
    const [p0, p1, p2, p3] = [road[i - 1] ?? road[i]!, road[i]!, road[i + 1]!, road[i + 2] ?? road[i + 1]!];
    for (let k = 1; k <= 8; k++) {
      const u = k / 8;
      const at = (c: 'x' | 'y') => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * u + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * u * u + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * u * u * u);
      const p = { x: at('x'), y: at('y') };
      const last = pts.at(-1)!;
      length += Math.hypot(p.x - last.x, p.y - last.y);
      pts.push(p);
    }
    towns.push(length);
  }
  return { pts, towns: towns.map((l) => l / length) };
})();
export const ROUTE = drawn.pts.map((p, i) => `${i ? 'L' : 'M'}${round(p.x)} ${round(p.y)}`).join('');
/** Part of the road covered (0 to 1) when the parcel reaches Ghardaïa and In Salah. */
export const AT_GHARDAIA = drawn.towns[4]!;
export const AT_IN_SALAH = drawn.towns[6]!;
