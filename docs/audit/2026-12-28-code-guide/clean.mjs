// Turns the opening comment of a file into one clear sentence for the guide: internal references are removed.
const REFS = [
  /["“]?\b(?:docs\/|packages\/shared\/src\/)[\w./-]+["”]?/g, /\bCLAUDE\.md(?: rule \d+)?:?/g,
  /\b\d{2}-(?:nest-module-map|next-route-map|api|build-order|ai-pipeline|events(?:-and-jobs)?|integrations|i18n-copy-deck|non-functional|screen-states|error-catalogue|actors-roles|business-rules|route-map)(?:\.md)?\b/gi,
  /\bapi-contract\b/gi, /\bcarry-overs?\b(?: M\d(?:\/M\d)*)?/gi,
  /(?:\b\d{2}\s)?§\s?[\w.]+(?:\s*[–/·,+-]\s*(?:§\s?)?\d[\w.]*)*/g,
  /\((?:\d{3,4}:\d{4,6})\)/g,
  /\bAT-[A-Z]+-\d+(?:…\d+)?\b/g, /\b(?:PV-DJABER|HELP|PUB|ANA|ORD|DLV|GDS|CAT|CLI|CHN|AGT|BIL|NTF|ADM|SAFE|OPS|PFS|DEL|FL|API|AUTH|MOD|SET|INV|LST|DEC|BO|J)-?\d+[a-z]?(?:-\d+)?(?:…\d+)?\b/g,
  /\b(?:decision )?D\d{1,2}(?:-bis)?\b/g, /\bM\d{1,2}\b(?=\s|:|,|\))/g, /\bR-[A-Z]\b/g, /\bR\d+(?:-\d+)?\b/g,
  /\b(?:REF|DLG|MECH|GLOBAL|QUEUE|INB)\s+[—–-]\s+/g,
];
const Q = String.raw`(?:"[^"]*"|“[^”]*”|\`[^\`]*\`|«[^»]*»)`;
export const clean = (raw) => {
  let s = raw.replace(/\s+/g, ' ').trim();
  s = s.replace(new RegExp(String.raw`\s*(?:[—–-]\s*)?(?:Figma(?: page)?|[Ff]rames?|DLG(?:\s[A-Z]{2,}(?:\sII?)?)?)\s*:?\s*(?:DLG\s)?${Q}(?:\s*(?:,|\+|and|·)\s*(?:DLG\s?(?:[A-Z]{2,}\s?)?(?:II?\s)?)?${Q})*`, 'g'), '');
  s = s.replace(/\(([^()]*)\)/g, (m, x) => (/§|\b[A-Z]{2,5}-\d|\bM\d+\b|\bD\d+\b|\b\d{2}\/\d{2}\b|Houssem|Lella|Badro|client point|tester|figma|frame|\bQA\b|\bV1\b|retest|journey|owner decision/i.test(x) ? '' : m));
  for (const r of REFS) s = s.replace(r, '');
  s = s.replace(/^\s*(?:\/?[a-z]+(?:\/[\w[\].-]+)+\s*)?(?:New back office\s*[—–-]\s*)?/, (m) => (m.trim().startsWith('/') ? m : ''));
  s = s.replace(/\((?:[\s,;+/·&…:-]*)\)/g, '').replace(/([—–])(?:\s*[,;+/·&:]*\s*[—–])+/g, '$1').replace(/(?:\s*[,+·/]){2,}(?=\s|$)/g, ' ').replace(/\s+([.,;:])/g, '$1').replace(/\s{2,}/g, ' ');
  s = s.replace(/^[—–:;,.+·/&…\s-]+(?=[^\w/`]|\w)/, '').replace(/\s+[—–:+·,]+\s*([.;]|$)/g, '$1').trim();
  const parts = s.split(/(?<=[a-z0-9)»`'"’]{2}[.;])\s+(?=[A-Z`«(])/);
  let out = parts[0] ?? '';
  for (const p of parts.slice(1)) { if (out.length + p.length > 200) break; out += ` ${p}`; }
  if (out.length > 240) {
    const cut = out.slice(0, 235);
    const at = Math.max(cut.lastIndexOf('; '), cut.lastIndexOf('. '), cut.lastIndexOf(': ') > 120 ? cut.lastIndexOf(': ') : -1, cut.lastIndexOf(' — '));
    out = at > 90 ? `${cut.slice(0, at)}.` : `${cut.replace(/[\s,;(«"][^\s]*$/, '').replace(/[,;:(—–\s]+$/, '')}…`;
  }
  out = out.replace(/[;:,]$/, '.');
  return out ? out[0].toUpperCase() + out.slice(1) : '';
};
// a description a reader outside the project would not understand
export const doubtful = (d) => !d || d.length < 34 || /[…]$/.test(d) || /\b\d{2}\/\d{2}\b|Houssem|Lella|Badro|\btester|[Jj]ourney|[Rr]etest|[Ff]ull-test|[Cc]lient (?:point|list|rows)|[Oo]wner (?:decision|open|asked)|\bV1\b|\bFigma\b|\bPV\b|\bQA\b|\b[A-Z]{2,4}-\d|^\W|^(?:and|or|of|the last)\b|\bAT\b|§/.test(d) || (d.match(/\(/g) ?? []).length !== (d.match(/\)/g) ?? []).length || (d.match(/«/g) ?? []).length !== (d.match(/»/g) ?? []).length;
