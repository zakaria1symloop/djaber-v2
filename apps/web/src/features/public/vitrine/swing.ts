// Vitrine, prices section (docs/specs/15-vitrine.md §5): the boards of a hanging sign, one under the other. Each one swings around
// its top edge like a damped pendulum, pushed by the scroll and pulled along by the board above it. No React.
export type Board = { /** degrees, positive: the bottom goes away from the visitor */ angle: number; /** degrees per second */ speed: number };
const PULL = 42; // comes back to rest: about one swing per second
const DRAG = 4.4;
const FOLLOW = 16; // a board is moved by the one above it
/** Never more than this: the text stays readable. */
export const MOST = 16;
export const still = (count: number): Board[] => Array.from({ length: count }, () => ({ angle: 0, speed: 0 }));

/** `dt` seconds later, the page being scrolled at `scroll` px per second. */
export function swing(boards: readonly Board[], scroll: number, dt: number): Board[] {
  const wind = Math.max(-1, Math.min(1, scroll / 2600)) * 330;
  return boards.map((b, i) => {
    const above = boards[i - 1]?.angle ?? 0;
    const speed = b.speed + (-PULL * b.angle - DRAG * b.speed + FOLLOW * (above - b.angle) + wind * (1 + i * 0.12)) * dt;
    const angle = Math.max(-MOST, Math.min(MOST, b.angle + speed * dt));
    return { angle, speed: Math.abs(angle) === MOST ? 0 : speed };
  });
}
/** Something light falls on the first board. */
export const tap = (boards: readonly Board[], force = 34): Board[] => boards.map((b, i) => ({ ...b, speed: b.speed - force * (1 + i * 0.25) }));
export const atRest = (boards: readonly Board[]) => boards.every((b) => Math.abs(b.angle) < 0.03 && Math.abs(b.speed) < 0.1);
