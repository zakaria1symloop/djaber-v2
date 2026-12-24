'use client';
// One option of Settings › « Options de la boutique » (03 §20 SET, owner decision 21/12/2026; no Figma frame).
import { SHOP_OPTION_CHOICES, type ShopOptionKey } from '@djaber/shared';
import { cn, MonoChip } from '@djaber/ui';
import { useT } from '@/lib/i18n';
import { isDefaultChoice, OPTION_TEXT_PARAMS, optionKeys } from './shop-options';

/**
 * A group of radios (fieldset / legend): the option's title, an optional help line, and per choice a label, the
 * « Par défaut » tag on the default one and a one-sentence description. Native radios: one Tab stop per group, the arrow
 * keys move and choose, a click anywhere on a choice selects it. The label (with its tag) names the radio and the sentence
 * describes it, so a screen reader says « Avertir et demander de forcer, Par défaut » then the explanation.
 */
export function ShopOptionField({
  name,
  value,
  disabled,
  onChange,
  note,
  lockedChoices,
}: {
  name: ShopOptionKey;
  value: string;
  disabled?: boolean;
  onChange: (choice: string) => void;
  /** a line under the help, said by the page (what the option costs, why some choices are closed) */
  note?: { text: string; tone?: 'muted' | 'warning' };
  /** choices this shop may not take (its plan): shown, greyed, never selectable */
  lockedChoices?: readonly string[];
}) {
  const t = useT();
  const params = OPTION_TEXT_PARAMS[name];
  const helpKey = optionKeys.help(name);
  const helpId = `option-${name}-help`;
  const hasHelp = t.has(helpKey);
  return (
    <fieldset disabled={disabled} aria-describedby={hasHelp ? helpId : undefined} className="min-w-0" data-option={name}>
      <legend className="ts-title">{t(optionKeys.title(name), params)}</legend>
      {hasHelp ? (
        <p id={helpId} className="ts-body mt-1 text-text-secondary">
          {t(helpKey, params)}
        </p>
      ) : null}
      {note ? (
        <p className={cn('ts-body mt-1', note.tone === 'warning' ? 'text-accent-starred' : 'text-text-secondary')} data-testid={`option-${name}-note`}>
          {note.text}
        </p>
      ) : null}
      <div className="mt-3 flex flex-col gap-3">
        {(SHOP_OPTION_CHOICES[name] as readonly string[]).map((choice) => {
          const labelId = `option-${name}-${choice}-label`;
          const descriptionId = `option-${name}-${choice}-description`;
          const locked = !!lockedChoices?.includes(choice) && value !== choice;
          return (
            // a locked group (saving, read-only member) stays fully readable: only the radio itself is greyed by the browser
            <label key={choice} className={cn('flex items-start gap-3', disabled || locked ? 'cursor-not-allowed' : 'cursor-pointer', locked && 'opacity-60')} data-choice={choice}>
              <input
                type="radio"
                name={`option-${name}`}
                value={choice}
                checked={value === choice}
                disabled={locked}
                onChange={() => onChange(choice)}
                aria-labelledby={labelId}
                aria-describedby={descriptionId}
                className="mt-0.5 size-4 shrink-0 accent-white"
              />
              <span className="min-w-0">
                <span id={labelId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[14px]">{t(optionKeys.choiceLabel(name, choice), params)}</span>
                  {isDefaultChoice(name, choice) ? <MonoChip>{t('settings.options.default')}</MonoChip> : null}
                </span>
                <span id={descriptionId} className="ts-body mt-1 block text-text-secondary">
                  {t(optionKeys.choiceDescription(name, choice), params)}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
