'use client';
// Small shared pieces of ADM-10: labels of trust levels / pre-screen flags / decisions, the queue row of an item.
import type { ModerationAiFlagView, ModerationAiOpinion, ModerationItemDto } from '@djaber/shared';
import { ActionsMenu, IconButton, ModerationRow, type MenuAction } from '@djaber/ui';
import { Check, X } from 'lucide-react';
import { reasonText } from '@/lib/actions';
import { useLocaleCode, useT, type TFunction } from '@/lib/i18n';
import { decisionState, formatScore, formatWaiting, refusalSummary, scoreTone } from './logic';

export const trustLabel = (t: TFunction, level: string | null | undefined) => (level && t.has(`adminMod.trust.${level}`) ? t(`adminMod.trust.${level}`) : (level ?? '—'));

/** AI flag sentence: the label of its code with the matched value, or the server message when it is an i18n key. */
export function flagText(t: TFunction, f: ModerationAiFlagView): string {
  if (f.message && t.has(f.message)) return t(f.message);
  // full-test 15/11 ADMIN-09: `single_image` carries the image count — 0 is « Aucune image », 1 « 1 seule image », never « (0) »
  if (f.code === 'single_image') return t(f.message === '0' ? 'adminMod.flag.no_image' : 'adminMod.flag.single_image');
  const label = t.has(`adminMod.flag.${f.code}`) ? t(`adminMod.flag.${f.code}`) : f.code;
  // the pre-screen puts the matched value in `message` (brand, word): "Marque protégée (dior)"
  return f.message && f.message !== f.code ? `${label} (${f.message})` : label;
}
/**
 * "Analyse automatique : Marque protégée dans le titre · prix 1 800 DA (−80 % vs référence)"; failed pre-screen ⇒
 * "pré-filtrage indisponible". MOD-032: the pre-screen is a local scorer (platform lists, keywords, price reference) — no AI
 * model takes part, so no label says « IA ».
 */
// journeys 16/11 J13-11: agent names are never pre-screened (human decision only) — no « pré-filtrage indisponible »
export function aiReason(t: TFunction, item: Pick<ModerationItemDto, 'aiFlags' | 'aiScore'> & { type?: ModerationItemDto['type'] }): string | null {
  const flags = item.aiFlags.map((f) => flagText(t, f));
  if (item.aiScore === null && item.type !== 'agent_name' && !item.aiFlags.some((f) => f.code === 'prescreen_unavailable')) flags.unshift(t('adminMod.flag.prescreen_unavailable'));
  return flags.length ? t('adminMod.row.ai', { reasons: flags.join(' · ') }) : null;
}
/**
 * Client point D16 (22/12) « Avis de l'IA »: what the AI model answered about a waiting product — its verdict in plain
 * words (« Rien d'interdit », « Doute », « Interdit »), its sentence, and each thing it found with its place.
 */
export const aiVerdictLabel = (t: TFunction, verdict: string) => (t.has(`adminMod.ai.verdict.${verdict}`) ? t(`adminMod.ai.verdict.${verdict}`) : verdict);
export function aiFoundText(t: TFunction, f: ModerationAiOpinion['found'][number]): string {
  const kind = t(t.has(`adminMod.ai.kind.${f.kind}`) ? `adminMod.ai.kind.${f.kind}` : 'adminMod.ai.kind.other');
  const field = f.field && t.has(`adminMod.ai.field.${f.field}`) ? t(`adminMod.ai.field.${f.field}`) : null;
  return field ? t('adminMod.ai.foundIn', { kind, text: f.text, field }) : t('adminMod.ai.found', { kind, text: f.text });
}
/** The line of the queue row: « Avis de l'IA : Interdit — … »; « Décidé par l'IA (Interdit) » when it decided alone (the row already carries the reason). */
export function aiOpinionLine(t: TFunction, o: ModerationAiOpinion | null | undefined): string | null {
  if (!o) return null;
  const verdict = aiVerdictLabel(t, o.verdict);
  return o.decided ? t('adminMod.ai.rowDecided', { verdict }) : t('adminMod.ai.row', { verdict, reason: o.reason });
}
export const itemTitle = (t: TFunction, item: Pick<ModerationItemDto, 'product' | 'agent' | 'category' | 'type'>) =>
  item.product?.name ?? item.agent?.name ?? item.category?.name ?? t(`adminMod.type.${item.type}`);
/** J13-11: an agent-name decision reads with the name motifs (« Nom offensant ou interdit »…), not the product ones. */
export const waitUnits = (t: TFunction) => ({ min: t('adminMod.unit.min'), h: t('adminMod.unit.h') });
export const decisionLabel = (t: TFunction, d: string | null | undefined, type?: string) =>
  d && type === 'agent_name' && t.has(`adminMod.reasonName.${d}`) ? t(`adminMod.reasonName.${d}`) : d && t.has(`adminMod.decision.${d}`) ? t(`adminMod.decision.${d}`) : (d ?? '—');
/**
 * MOD-029: the row of a refused item says why, without the side panel — « REFUSÉ · Prix / description trompeuse — Le prix
 * annoncé ne correspond pas… » (status, motif, short form of the message sent to the merchant). Null when not refused.
 */
export function rowVerdict(t: TFunction, item: Pick<ModerationItemDto, 'status' | 'decision' | 'merchantMessage' | 'type'>): string | null {
  const r = refusalSummary(item);
  if (!r) return null;
  const verdict = [t(`adminMod.status.${r.status}`), r.decision ? decisionLabel(t, r.decision, item.type) : null].filter(Boolean).join(' · ');
  return r.message ? t('adminMod.row.verdict', { verdict, message: r.message }) : verdict;
}

/** Row of the queue (À vérifier, Urgents, Rejetés, Auto-approuvés, Agents IA): ✓ approve · ✕ reject · ⋯ menu. */
export function ItemRow({
  item,
  active,
  selected,
  onToggle,
  onOpen,
  onApprove,
  onReject,
  menu,
  canWrite,
}: {
  item: ModerationItemDto;
  active: boolean;
  selected?: boolean;
  onToggle?: () => void;
  onOpen: () => void;
  onApprove: () => void;
  onReject: () => void;
  menu: MenuAction[];
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocaleCode();
  const title = itemTitle(t, item);
  const approve = decisionState(item, 'approve', canWrite);
  const reject = decisionState(item, 'reject', canWrite);
  const thumb = item.product?.images[0]?.url;
  return (
    <ModerationRow
      data-testid="mod-row"
      data-id={item.id}
      data-status={item.status}
      active={active}
      selection={onToggle ? { checked: !!selected, onChange: onToggle, label: t('adminMod.row.select', { name: title }) } : undefined}
      thumbnail={thumb ? <img src={thumb} alt="" className="size-full object-cover" /> : <span aria-hidden className="block size-full" />}
      title={title}
      urgentLabel={item.priority === 'urgent' || item.slaBreached ? t('enum.Admin.urgent') : undefined}
      // retest 12/11 (Badro): each row says what is reviewed — « Nom d'agent », « Produit », « Prompt d'agent »…
      meta={`${t(`adminMod.type.${item.type}`)} · ${item.workspace.name} · ${t('adminMod.row.trust', { level: trustLabel(t, item.workspace.trustLevel) })}`}
      verdict={rowVerdict(t, item)}
      reason={[aiOpinionLine(t, item.aiOpinion), aiReason(t, item)].filter(Boolean).join(' · ') || null}
      score={formatScore(item.aiScore, locale)}
      scoreTone={scoreTone(item.aiScore)}
      scoreMeta={t('adminMod.row.scoreMeta', { time: formatWaiting(item.waitingMinutes, waitUnits(t)) })}
      onOpen={onOpen}
      actions={
        <>
          {canWrite ? (
            <>
              <IconButton size="sm" label={t('adminMod.action.approve')} onClick={onApprove} disabledReason={approve.enabled ? undefined : reasonText(t, approve.reasonCode)} data-testid="mod-row-approve">
                <Check className="size-4 text-accent-money" aria-hidden />
              </IconButton>
              <IconButton size="sm" label={t('adminMod.action.reject')} onClick={onReject} disabledReason={reject.enabled ? undefined : reasonText(t, reject.reasonCode)} data-testid="mod-row-reject">
                <X className="size-4 text-accent-alert" aria-hidden />
              </IconButton>
            </>
          ) : null}
          <ActionsMenu iconOnly label={t('action.actions')} heading={title} actions={menu} />
        </>
      }
    />
  );
}
