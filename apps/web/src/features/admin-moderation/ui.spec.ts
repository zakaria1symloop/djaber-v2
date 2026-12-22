// ADM-10 queue row — what a row says, read from the real catalogues (workflow test 20/12):
// MOD-029 a refused row carries its refusal (status, motif, short message) without the side panel;
// MOD-032 the result of the pre-screen is never labelled « IA » (no AI model takes part in that check).
import { getMessages } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { makeT } from '@/lib/format-message';
import { aiReason, rowVerdict } from './ui';

const fr = makeT('fr', getMessages('fr'));
const ar = makeT('ar', getMessages('ar'));
const en = makeT('en', getMessages('en'));

describe('MOD-029: the row of a refused item says why', () => {
  const refused = { status: 'rejected' as const, decision: 'misleading' as const, merchantMessage: 'Le prix annoncé ne correspond pas à la nappe décrite.', type: 'product' as const };
  it('status · motif — message, in the three languages', () => {
    expect(rowVerdict(fr, refused)).toBe('REFUSÉ · Prix / description trompeuse — Le prix annoncé ne correspond pas à la nappe décrite.');
    expect(rowVerdict(en, refused)).toBe(`${en('adminMod.status.rejected')} · ${en('adminMod.decision.misleading')} — Le prix annoncé ne correspond pas à la nappe décrite.`);
    expect(rowVerdict(ar, refused)).toContain(ar('adminMod.decision.misleading'));
    expect(rowVerdict(ar, refused)).toContain('Le prix annoncé ne correspond pas à la nappe décrite.');
  });
  it('a long message is shortened, a refusal maintained after an appeal says so, an agent name uses the name motifs', () => {
    const long = rowVerdict(fr, { ...refused, merchantMessage: 'Le prix annoncé ne correspond pas au produit montré sur les photos, merci de corriger la fiche avant de la resoumettre à la validation.' })!;
    expect(long.startsWith('REFUSÉ · Prix / description trompeuse — Le prix annoncé')).toBe(true);
    expect(long.endsWith('…')).toBe(true);
    expect(rowVerdict(fr, { status: 'appeal_rejected', decision: 'other', merchantMessage: 'Fiche à refaire.', type: 'product' })).toBe('REFUS MAINTENU · Autre — Fiche à refaire.');
    expect(rowVerdict(fr, { status: 'rejected', decision: 'prohibited', merchantMessage: null, type: 'agent_name' })).toBe('REFUSÉ · Nom offensant ou interdit');
  });
  it('nothing for an item that was not refused', () => {
    for (const status of ['pending', 'approved', 'auto_approved', 'changes_requested'] as const) expect(rowVerdict(fr, { status, decision: null, merchantMessage: 'x', type: 'product' })).toBeNull();
  });
});

describe('MOD-032: the pre-screen is not presented as an AI', () => {
  const item = { aiScore: 0.25, aiFlags: [{ code: 'blocked_word', message: 'zqxmot', field: 'name' }, { code: 'single_image', message: '0', field: 'images' }], type: 'product' as const };
  it('the reason line names an automatic check', () => {
    expect(aiReason(fr, item)).toBe('Analyse automatique : Mot interdit (zqxmot) · Aucune image');
    expect(aiReason(en, item)).toBe(`Automatic check: ${en('adminMod.flag.blocked_word')} (zqxmot) · ${en('adminMod.flag.no_image')}`);
    expect(aiReason(fr, { aiScore: null, aiFlags: [], type: 'product' })).toBe('Analyse automatique : pré-filtrage indisponible');
    expect(aiReason(fr, { aiScore: 0.95, aiFlags: [], type: 'product' })).toBeNull();
  });
  it('no label of the pre-screen says « IA » / « AI » / « الذكاء », in any language (the real AI agents keep their name)', () => {
    const keys = ['adminMod.row.ai', 'adminMod.row.scoreMeta', 'adminMod.filter.flag', 'adminMod.panel.score', 'adminMod.kpi.autoContext', 'adminMod.legend.auto.text', 'adminMod.panel.noPrescreenName'];
    for (const key of keys) {
      expect(getMessages('fr')[key], key).not.toMatch(/\bIA\b/);
      expect(getMessages('en')[key], key).not.toMatch(/\bAI\b/);
      expect(getMessages('ar')[key], key).not.toMatch(/الذكاء/);
    }
    // the subtitle still names the AI agents that are reviewed, and no longer an « AI pre-screen »
    expect(getMessages('fr')['adminMod.subtitle']).toContain('agents IA');
    expect(getMessages('fr')['adminMod.subtitle']).toContain('pré-filtrage automatique');
    expect(getMessages('fr')['adminMod.subtitle']).not.toContain('pré-filtrage IA');
    expect(getMessages('en')['adminMod.subtitle']).not.toMatch(/AI pre-screen/i);
    expect(getMessages('ar')['adminMod.subtitle']).not.toContain('فرز أولي بالذكاء');
  });
  it('the sort of the queue has its three labels in the three languages', () => {
    for (const l of ['fr', 'ar', 'en'] as const) for (const k of ['urgency', 'newest', 'oldest', 'label']) expect(getMessages(l)[`adminMod.sort.${k}`], `${l} ${k}`).toBeTruthy();
    expect(fr('adminMod.sort.newest')).toBe('Tri : plus récents d’abord');
    expect(fr('adminMod.sort.oldest')).toBe('Tri : plus anciens d’abord');
  });
});
