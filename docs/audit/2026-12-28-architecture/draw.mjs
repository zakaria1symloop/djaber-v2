// Drawing helpers of the architecture document (SVG, black and white, Symloop style).
// Fills: K = a program of Djaber · W = a step or a rule · G = data at rest · D = outside Djaber.
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const KIND = {
  K: { fill: '#000', stroke: '#000', ink: '#fff', sub: '#d0d0d0' },
  W: { fill: '#fff', stroke: '#111', ink: '#111', sub: '#444' },
  G: { fill: '#e9e9e9', stroke: '#e9e9e9', ink: '#111', sub: '#444' },
  D: { fill: '#fff', stroke: '#111', ink: '#111', sub: '#444', dash: '5 4' },
};
export const box = (x, y, w, h, title, lines = [], kind = 'W') => {
  const k = KIND[kind];
  const total = 16 + lines.length * 15.5;
  let ty = y + (h - total) / 2 + 12.5;
  const t = [`<text class="bt" data-w="${w - 16}" x="${x + w / 2}" y="${ty}" text-anchor="middle" fill="${k.ink}">${esc(title)}</text>`];
  for (const l of lines) t.push(`<text class="bl" data-w="${w - 12}" x="${x + w / 2}" y="${(ty += 15.5)}" text-anchor="middle" fill="${k.sub}">${esc(l)}</text>`);
  return `<g><rect class="b" x="${x}" y="${y}" width="${w}" height="${h}" fill="${k.fill}" stroke="${k.stroke}" stroke-width="1.2"${k.dash ? ` stroke-dasharray="${k.dash}"` : ''}/>${t.join('')}</g>`;
};
/** A line through the points, arrow at the end. label placed at (lx, ly). */
export const link = (pts, label = '', o = {}) => {
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ');
  const lab = label ? `<text class="ll" x="${o.lx}" y="${o.ly}" text-anchor="${o.anchor ?? 'middle'}">${esc(label)}</text>` : '';
  return `<path d="${d}" fill="none" stroke="#111" stroke-width="1.3"${o.dash ? ' stroke-dasharray="5 4"' : ''}${o.plain ? '' : ' marker-end="url(#a)"'}${o.both ? ' marker-start="url(#a)"' : ''}/>${lab}`;
};
export const band = (x, y, w, h, label) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#b5b5b5" stroke-width="1"/><text class="bd" x="${x + 12}" y="${y + 19}">${esc(label)}</text>`;
export const text = (x, y, s, o = {}) => `<text class="${o.cls ?? 'tx'}" x="${x}" y="${y}" text-anchor="${o.anchor ?? 'start'}">${esc(s)}</text>`;
export const svg = (w, h, ...body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#111"/></marker></defs>${body.join('')}</svg>`;
