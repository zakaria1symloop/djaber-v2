'use client';
// Small display pieces of the shop record page (`/backoffice/shops/[id]`): the row of tiles above a tab, a titled panel of
// labelled lines with one action on the end side of a line, and the button of an action the API offers for the shop.
import { Button, Card, cn, OpsKpiTile } from '@djaber/ui';
import type { ReactNode } from 'react';

export type Tile = { key: string; label: string; value: ReactNode; sub?: ReactNode; tone?: 'danger' | 'warning' | 'success' };

/** Figures of a tab: label in small capitals, the value, one line under it. Never more than six. */
export function Tiles({ tiles, testId }: { tiles: Tile[]; testId?: string }) {
  return (
    <div className={cn('grid grid-cols-2 gap-2 md:grid-cols-3', tiles.length >= 6 ? 'xl:grid-cols-6' : tiles.length === 5 ? 'xl:grid-cols-5' : 'xl:grid-cols-4')} data-testid={testId}>
      {tiles.map((x) => (
        <OpsKpiTile key={x.key} data-tile={x.key} context={<span className="uppercase">{x.label}</span>} value={x.value} unit={x.sub} tone={x.tone} />
      ))}
    </div>
  );
}

/** A titled block of labelled lines (« Abonnement », « Résumé », « Transporteurs »). */
export function Panel({ title, note, children, testId, className }: { title: string; note?: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return (
    <Card className={cn('flex flex-col gap-3 p-4', className)} data-testid={testId}>
      <h2 className="ts-label-section uppercase text-text-muted">{title}</h2>
      {children}
      {note ? <p className="ts-label-micro leading-4 text-text-muted">{note}</p> : null}
    </Card>
  );
}

/** One line of a panel: label on the start side, value, optional action on the end side. */
export function Line({ label, children, action }: { label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-x-4 gap-y-1 border-t border-line-hairline pt-3 text-[13px] first:border-t-0 first:pt-0 sm:grid-cols-[180px_1fr_auto]">
      <dt className="pt-0.5 ts-label-micro uppercase text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
      {action ? <div className="sm:justify-self-end">{action}</div> : null}
    </div>
  );
}

/** Button of one action of the shop; rendered only when the action is offered and the role holds its key. */
export function ActionButton({
  action,
  label,
  variant = 'secondary',
  size,
  testId,
}: {
  action: { onClick: () => void; disabledReason?: string } | null;
  label: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
  testId: string;
}) {
  if (!action) return null;
  return (
    <Button variant={variant} size={size} onClick={action.onClick} disabledReason={action.disabledReason} title={action.disabledReason} data-testid={testId}>
      {label}
    </Button>
  );
}
