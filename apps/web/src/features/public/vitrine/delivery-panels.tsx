'use client';
// Delivery section, under the scene: the price grid of the shop (DLV-01, DLV-02) and the parcels that need the merchant
// (DLV-04 « Sans mouvement », DLV-08 failures).
import { cn } from '@djaber/ui';
import { Clock, PhoneMissed, Undo2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { FEES, FREE_FROM } from './parcel';
import { Dzd, Panel } from './parts';

const K = 'public.vitrine.delivery';

export function FeesPanel() {
  const t = useT();
  return (
    <Panel title={t(`${K}.fees`)} text={t(`${K}.fees.text`)}>
      <div className="flex items-center justify-between gap-4 px-5 pt-6 md:px-8 md:pt-8">
        <p className="text-[15px]">
          {t(`${K}.fees.free`)} <span className="font-semibold"><Dzd value={FREE_FROM} /></span>
        </p>
        <span aria-hidden className="flex h-7 w-12 shrink-0 items-center justify-end rounded-full bg-text-primary p-1">
          <span className="size-5 rounded-full bg-ink-base" />
        </span>
      </div>
      <div className="mt-auto pt-6">
        <div className="mx-5 rounded-t-[16px] bg-text-primary px-5 pb-2 pt-3 text-ink-base md:mx-8 md:px-6">
          <table className="w-full border-collapse text-[15px]">
            <thead>
              <tr className="text-[14px] text-ink-base/65">
                {['wilaya', 'home', 'desk'].map((c, i) => (
                  <th key={c} scope="col" className={cn('pb-2.5 font-normal', i ? 'text-end' : 'text-start')}>
                    {t(`${K}.fees.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FEES.filter((f) => f.id !== 'bechar').map((f) => (
                <tr key={f.id} className="border-t border-ink-base/10">
                  <th scope="row" className="py-2.5 text-start font-medium">
                    {t(`${K}.city.${f.id}`)}
                  </th>
                  <td className="py-2.5 text-end font-medium">
                    <Dzd value={f.home} />
                  </td>
                  <td className="py-2.5 text-end font-medium">
                    <Dzd value={f.desk} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}

export function ProblemsPanel() {
  const t = useT();
  const parcels = [
    { id: 'unreachable', Icon: PhoneMissed },
    { id: 'stale', Icon: Clock },
    { id: 'refused', Icon: Undo2 },
  ] as const;
  return (
    <Panel title={t(`${K}.problems`)} text={t(`${K}.problems.text`)}>
      <ul className="m-0 mt-auto flex flex-col px-5 pb-3 pt-6 md:px-8 md:pb-5 md:pt-8">
        {parcels.map(({ id, Icon }) => (
          <li key={id} className="flex items-center gap-3.5 border-t border-line-edge py-4">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink-raised-high">
              <Icon className="size-[18px]" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[16px] font-medium leading-snug">{t(`${K}.problems.${id}`)}</span>
              <span className="text-[14px] leading-snug text-text-secondary">{t(`${K}.problems.${id}.where`)}</span>
            </span>
            <span className="shrink-0 rounded-full bg-text-primary px-3.5 py-2 text-[14px] font-medium leading-none text-ink-base">{t(`${K}.problems.${id}.do`)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
