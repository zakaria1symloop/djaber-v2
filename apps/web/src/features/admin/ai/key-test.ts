// ADM-06 « Tester les clés » (QA 21/12, point 9): every provider is accounted for — the ones with a key are tested, the
// others are named with the reason. A provider without a key was left out without a word (OpenAI on the live platform),
// although the API has an answer for it (`AI_PROVIDER_NO_KEY`).
import type { AiProviderAdminDto } from '@djaber/shared';

type Provider = Pick<AiProviderAdminDto, 'key' | 'displayName' | 'keyHint' | 'isActive'>;
/** `no_key`: switched on without a key (it cannot answer); `no_key_off`: no key and switched off. */
export type KeyTestSkip = { key: string; name: string; reason: 'no_key' | 'no_key_off' };

/** A key (stored or from the environment) is tested whether the provider is switched on or not; without one there is nothing to test. */
export const keyTestPlan = <P extends Provider>(providers: readonly P[]): { tested: P[]; skipped: KeyTestSkip[] } => ({
  tested: providers.filter((p) => !!p.keyHint),
  skipped: providers.filter((p) => !p.keyHint).map((p) => ({ key: p.key, name: p.displayName, reason: p.isActive ? ('no_key' as const) : ('no_key_off' as const) })),
});
