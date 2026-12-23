'use client';
// /backoffice/support/[id] — the whole ticket on its own page (Figma BO-05b `1161:47926`): the thread, the « Répondre »
// panel (canned replies in the language of the shop owner, attachments, internal note, « Envoyer » / « Envoyer et attendre
// la boutique »), and on the side the ticket (assigned to, priority, state, category, linked incident) and its shop (plan,
// credits, pages, what to check) with « Entrer dans la boutique » and « Fiche de la boutique ».
// Two members on one ticket: a refusal because a colleague changed it meanwhile is said in words, nothing is sent, the text
// typed stays, and the ticket is read again (same rule as the old ticket screen).
import { TicketPriorityValues, type AdminTicketDto, type AdminWorkspaceDetailDto, type CannedReplyDto } from '@djaber/shared';
import { ActionsMenu, Button, buttonClass, cn, Ltr, Menu, MenuItem, MenuLabel, MonoChip, OpsPanel, Pill, SegmentedControl, Select, Skeleton, Switch, Textarea, toast } from '@djaber/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { opsApi, opsKeys, useCannedReplies, useTicket } from '@/features/admin-ops/api';
import { useDuration, userName } from '@/features/admin-ops/common';
import { cannedQuery, insertCanned } from '@/features/admin-ops/logic';
import { answerGuard, ticketConflictKey, ticketConflictStatus } from '@/features/admin-ops/ticket-conflict';
import { cannedBody, ticketReplyLocale, ticketStoredLocale } from '@/features/admin-ops/ticket-locale';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet } from '@/features/admin/api';
import { usePlatform } from '@/features/admin/platform';
import { AdminPill, courierLabel, fullName, useFormats } from '@/features/admin/ui';
import { creditsText, workspacePill } from '@/features/admin/workspaces/status';
import { BoIdentity, BoPage, BoThumb } from '@/features/backoffice/kit';
import { labelContextLines } from '@/features/help/logic';
import { Link } from '@/i18n/navigation';
import { ApiError } from '@/lib/api';
import { docRef } from '@/lib/format-message';
import { errorMessage, useLeaveGuard } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useStickToBottom } from '@/lib/stick-to-bottom';
import { uploadWithProgress } from '@/lib/upload';
import { useWsEvent } from '@/lib/ws';
import { setTicketPriority, usePlatformTeam, useSupportRefresh } from './api';
import { assignableMembers, firstAnswerMinutes, shopProblems, ticketCan, ticketState, ticketStateMove, TICKET_STATES, type TicketState } from './logic';
import { shopHref } from './specs';
import { useTicketActions } from './ticket-actions';
import { TICKET_PRIORITY_TONE, TICKET_STATUS_TONE, TicketDelay } from './tickets-tab';

const ATTACHMENTS_MAX = 5;
const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
const BACK = '/backoffice/support';
type Actions = ReturnType<typeof useTicketActions>;

export function TicketPage({ id }: { id: string }) {
  const t = useT();
  const f = useFormats();
  const qc = useQueryClient();
  const duration = useDuration();
  const q = useTicket(id);
  const actions = useTicketActions('page');
  // the shop answered, a colleague acted: the page reads the ticket again
  useWsEvent<{ id: string }>('ticket.updated', (p) => {
    if (p.id === id) void qc.invalidateQueries({ queryKey: opsKeys.ticket(id) });
  });
  const ticket = q.data ?? null;
  const done = ticket ? ticket.status === 'resolved' || ticket.status === 'closed' : false;

  const sentence = (r: AdminTicketDto) => {
    const answer =
      r.status === 'open'
        ? r.slaBreached
          ? t('bo.support.ticket.sentence.late', { duration: duration(Math.abs(r.slaRemainingMin)) })
          : t('bo.support.ticket.sentence.due', { date: f.shortTime(r.slaDueAt) })
        : t(`bo.support.ticket.sentence.${r.status}`);
    return [t('bo.support.ticket.sentence.number', { number: docRef(t, r.number) }), r.workspace?.name, r.workspace?.plan, t('bo.support.ticket.sentence.opened', { ago: f.ago(r.createdAt) }), answer].filter(Boolean).join(' · ');
  };

  const header = (
    <>
      <Link href={BACK} className={buttonClass({ variant: 'ghost' })} data-testid="bo-support-ticket-back">
        <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden />
        {t('bo.support.tab.tickets')}
      </Link>
      {ticket ? <ActionsMenu size="md" label={t('action.actions')} heading={docRef(t, ticket.number)} actions={actions.menu(ticket)} /> : null}
      {ticket && actions.write.allowed && ticketCan(ticket, done ? 'reopen' : 'resolve') ? (
        done ? (
          <Button onClick={() => actions.reopen(ticket)} loading={actions.busy === 'reopen'} disabledReason={actions.write.disabledReason} data-testid="bo-support-ticket-reopen">
            {t('adminSupport.action.reopen')}
          </Button>
        ) : (
          <Button variant="primary" onClick={() => actions.open('resolve', ticket)} loading={actions.busy === 'resolve'} disabledReason={actions.write.disabledReason} data-testid="bo-support-ticket-resolve">
            {t('adminSupport.action.resolve')}
          </Button>
        )
      ) : null}
    </>
  );

  return (
    <BoPage eyebrow={t('nav.bo.support')} title={ticket?.subject ?? t('bo.support.ticket.title')} description={ticket ? sentence(ticket) : undefined} actions={header} permission="admin.support.read" fill testId="bo-support-ticket">
      {q.isPending ? (
        <Skeleton className="h-96 xl:min-h-0 xl:flex-1" />
      ) : !ticket ? (
        <AdminQueryError error={q.error} onRetry={() => void q.refetch()} backHref={BACK} />
      ) : (
        <div className="grid items-start gap-5 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_380px] xl:grid-rows-[minmax(0,1fr)] xl:items-stretch" data-testid="bo-support-ticket-body" data-status={ticket.status}>
          <div className="flex min-w-0 flex-col gap-5 xl:min-h-0">
            <Thread ticket={ticket} />
            {actions.write.allowed ? <Composer key={ticket.id} ticket={ticket} /> : null}
          </div>
          <Side ticket={ticket} actions={actions} />
        </div>
      )}
      {actions.dialogs}
    </BoPage>
  );
}

/* ---------- the thread ---------- */
function Thread({ ticket }: { ticket: AdminTicketDto }) {
  const t = useT();
  const f = useFormats();
  const thread = useStickToBottom<HTMLOListElement>(ticket.messages.length);
  const authorLine = (m: AdminTicketDto['messages'][number]) => {
    const who = m.authorKind === 'system' ? t('adminSupport.author.system') : m.authorKind === 'support' ? t('adminSupport.author.support', { name: userName(m.author) }) : userName(m.author);
    return [who, f.dateTime(m.at), m.authorKind === 'user' ? t(`adminSupport.channel.${ticket.channel}`) : null, m.isInternal ? t('adminSupport.internal') : null].filter(Boolean).join(' · ');
  };
  return (
    <OpsPanel title={t('bo.support.ticket.thread', { count: ticket.messages.length })} data-testid="bo-support-ticket-thread" className="xl:flex xl:min-h-0 xl:flex-1 xl:flex-col" bodyClassName="xl:flex xl:min-h-0 xl:flex-1 xl:flex-col">
      <ol ref={thread.ref} onScroll={thread.onScroll} className="-mx-1 flex max-h-[60dvh] flex-col gap-4 overflow-y-auto overscroll-contain px-1 xl:max-h-none xl:min-h-0 xl:flex-1" data-testid="bo-support-ticket-messages">
        {ticket.messages.map((m) => (
          <li
            key={m.id}
            data-author={m.authorKind}
            data-internal={m.isInternal || undefined}
            className={cn('border-s-2 ps-3', m.isInternal ? 'border-accent-starred' : m.authorKind === 'support' ? 'border-accent-inbound' : m.authorKind === 'system' ? 'border-line-hairline' : 'border-line-edge')}
          >
            <div className="flex items-center gap-1.5 ts-label-micro text-text-muted">
              {/* the photo of the person who wrote: the merchant or the member of the team */}
              {m.authorKind !== 'system' && m.author ? <BoThumb src={m.author.avatarUrl} name={fullName(m.author)} size={20} /> : null}
              <span className="min-w-0">{authorLine(m)}</span>
            </div>
            {/* the context message is stored as `key: value` lines: support reads the labels of the contact form */}
            <p className={cn('mt-1 whitespace-pre-wrap text-[14px]', m.authorKind === 'system' ? 'text-text-secondary' : 'text-text-primary')}>{m.authorKind === 'system' ? labelContextLines(m.body, (k) => t(`help.contact.context.${k}`)) : m.body}</p>
            {m.attachments.length ? (
              <ul className="mt-2 flex flex-wrap gap-2">
                {m.attachments.map((a) => (
                  <li key={a.url}>
                    <a href={a.url} target="_blank" rel="noreferrer" className="ts-label-meta text-accent-inbound hover:underline">
                      {a.name}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
      {ticket.satisfaction !== null ? (
        <p className="mt-3 shrink-0 ts-label-meta text-text-muted" data-testid="bo-support-ticket-satisfaction">
          {t('adminSupport.satisfaction', { note: ticket.satisfaction })}
          {ticket.satisfactionNote ? ` · « ${ticket.satisfactionNote} »` : ''}
        </p>
      ) : null}
    </OpsPanel>
  );
}

/* ---------- « Répondre » ---------- */
function Composer({ ticket }: { ticket: AdminTicketDto }) {
  const t = useT();
  const qc = useQueryClient();
  const refresh = useSupportRefresh();
  const canned = useCannedReplies();
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [internal, setInternal] = useState(false);
  /** the canned reply last inserted: sent with the answer so its use is counted (« utilisée 30 j ») */
  const [usedCanned, setUsedCanned] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send' | 'wait' | 'note' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<{ id: string; name: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { guard } = useLeaveGuard(text.trim().length > 0, docRef(t, ticket.number));

  const closed = ticket.status === 'closed';
  const ticketLocale = ticketReplyLocale(ticket.context);
  const partial = cannedQuery(text, caret);
  const suggestions = useMemo<CannedReplyDto[]>(() => (partial ? (canned.data ?? []).filter((c) => c.key.startsWith(partial)).slice(0, 6) : []), [partial, canned.data]);

  const attach = async (list: FileList | null) => {
    const picked = [...(list ?? [])];
    if (fileInput.current) fileInput.current.value = '';
    setError(null);
    let count = files.length;
    for (const file of picked) {
      if (count >= ATTACHMENTS_MAX) break;
      if (file.size > ATTACHMENT_MAX_BYTES) {
        setError(t('adminSupport.composer.tooLarge', { name: file.name }));
        continue;
      }
      setUploading(true);
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('kind', 'ticket_attachment');
        const r = await uploadWithProgress<{ id: string }>('/uploads', fd, { platform: true });
        setFiles((c) => [...c, { id: r.data.id, name: file.name }]);
        count += 1;
      } catch (e) {
        setError(errorMessage(e, t));
      } finally {
        setUploading(false);
      }
    }
  };

  const pickCanned = (c: CannedReplyDto) => {
    const next = insertCanned(text, caret, cannedBody(c, ticketLocale));
    setText(next);
    setUsedCanned(c.key);
    requestAnimationFrame(() => {
      area.current?.focus();
      const pos = next.length - (text.length - caret);
      area.current?.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  };

  const send = async (kind: 'send' | 'wait' | 'note') => {
    const body = text.trim();
    if (!body) return;
    const note = kind === 'note';
    setBusy(kind);
    setError(null);
    try {
      const r = await opsApi.reply(ticket.id, {
        body,
        isInternal: note,
        attachments: files.map((x) => x.id),
        ...(note ? {} : { waitCustomer: kind === 'wait' }),
        ...(usedCanned && !note ? { cannedReplyKey: usedCanned } : {}),
        ...answerGuard(ticket, note),
      });
      qc.setQueryData(opsKeys.ticket(r.id), r);
      void refresh();
      toast({ tone: 'success', message: t(note ? 'adminSupport.toast.note' : kind === 'wait' ? 'bo.support.toast.sentWait' : 'bo.support.toast.sent', { number: ticket.number }) });
      setText('');
      setFiles([]);
      setUsedCanned(null);
    } catch (e) {
      // a colleague changed the ticket meanwhile: said in words, nothing was sent, the text stays, the ticket is read again
      const changed = e instanceof ApiError ? ticketConflictStatus({ status: e.status, code: e.code, details: e.body.details }) : null;
      const changedKey = changed ? ticketConflictKey(changed) : null;
      setError(e instanceof ApiError && e.body.fields?.attachments ? t('adminSupport.composer.attachmentRefused') : changedKey && t.has(changedKey) ? t(changedKey) : errorMessage(e, t));
      if (e instanceof ApiError && (e.code === 'TICKET_CLOSED' || e.status === 409)) void qc.invalidateQueries({ queryKey: opsKeys.ticket(ticket.id) });
    } finally {
      setBusy(null);
    }
  };

  const blocked = closed ? t('admin.reason.TICKET_CLOSED') : undefined;
  const empty = text.trim() ? undefined : t('adminSupport.composer.empty');
  return (
    <OpsPanel title={t('bo.support.reply.title')} sub={t(ticketStoredLocale(ticket.context) ? 'bo.support.reply.languageOwner' : 'bo.support.reply.languageDefault', { language: t(`adminSupport.language.${ticketLocale}`) })} className="shrink-0" data-testid="bo-support-ticket-reply">
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Textarea
            ref={area}
            rows={4}
            aria-label={t('adminSupport.composer.label')}
            placeholder={t(internal ? 'bo.support.reply.placeholderNote' : 'bo.support.reply.placeholder')}
            value={text}
            disabled={closed || !!busy}
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
              if (!e.target.value.trim()) setUsedCanned(null);
            }}
            onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
            data-testid="bo-support-ticket-composer"
          />
          {suggestions.length ? (
            <ul role="listbox" tabIndex={-1} aria-label={t('adminSupport.canned.title')} className="absolute inset-x-0 bottom-full z-20 mb-1 max-h-56 overflow-auto rounded-card border border-line-edge bg-ink-raised p-1 shadow-xl" data-testid="bo-support-canned-suggestions">
              {suggestions.map((c) => (
                <li key={c.id} role="option" aria-selected={false}>
                  <button type="button" onClick={() => pickCanned(c)} className="flex w-full flex-col rounded-[6px] px-2.5 py-1.5 text-start hover:bg-ink-raised-high">
                    <span className="font-mono text-[12px]" dir="ltr">
                      {c.key}
                    </span>
                    <span className="truncate text-[12px] text-text-muted">{c.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="flex items-start gap-3">
          <Switch checked={internal} onCheckedChange={setInternal} label={t('adminSupport.composer.note')} disabled={closed || !!busy} />
          <div className="min-w-0 text-[13px]">
            <div>{t('adminSupport.composer.note')}</div>
            <div className="text-text-muted">{t('bo.support.reply.noteHint')}</div>
          </div>
        </div>
        {files.length ? (
          <ul className="flex flex-wrap gap-2" aria-label={t('bo.support.reply.attach')}>
            {files.map((x) => (
              <li key={x.id} className="inline-flex items-center gap-1.5 rounded-full border border-line-edge px-2.5 py-1 text-[12px]">
                {x.name}
                <button type="button" aria-label={t('adminSupport.composer.removeFile', { name: x.name })} className="text-text-muted hover:text-text-primary" onClick={() => setFiles((c) => c.filter((y) => y.id !== x.id))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="text-[13px] text-accent-alert" data-testid="bo-support-ticket-reply-error">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Menu
            align="start"
            trigger={
              <Button variant="ghost" disabledReason={blocked} data-testid="bo-support-ticket-canned">
                {t('bo.support.reply.canned')}
                <ChevronDown className="size-4" aria-hidden />
              </Button>
            }
          >
            <MenuLabel>{t('bo.support.reply.cannedIn', { language: t(`adminSupport.language.${ticketLocale}`) })}</MenuLabel>
            {(canned.data ?? []).length === 0 ? (
              <MenuItem disabled className="text-text-muted">
                {canned.isPending ? t('common.loading') : t('adminSupport.canned.empty')}
              </MenuItem>
            ) : (
              (canned.data ?? []).map((c) => (
                <MenuItem key={c.id} onSelect={() => pickCanned(c)} className="flex-col items-start gap-0">
                  <span className="max-w-72 truncate">{c.title}</span>
                  <span dir="ltr" className="font-mono text-[11px] text-text-muted">
                    {c.key}
                  </span>
                </MenuItem>
              ))
            )}
          </Menu>
          <Button variant="ghost" onClick={() => fileInput.current?.click()} loading={uploading} disabledReason={blocked ?? (files.length >= ATTACHMENTS_MAX ? t('adminSupport.composer.maxFiles', { max: ATTACHMENTS_MAX }) : undefined)} data-testid="bo-support-ticket-attach">
            {t('bo.support.reply.attach')}
          </Button>
          <input ref={fileInput} type="file" hidden multiple accept="image/*,application/pdf,text/csv" onChange={(e) => void attach(e.target.files)} />
          <span className="ms-auto flex flex-wrap items-center gap-2">
            {internal ? (
              <Button variant="primary" onClick={() => void send('note')} loading={busy === 'note'} disabledReason={blocked ?? empty} data-testid="bo-support-ticket-note">
                {t('bo.support.reply.addNote')}
              </Button>
            ) : (
              <>
                <Button onClick={() => void send('wait')} loading={busy === 'wait'} disabled={busy === 'send'} disabledReason={blocked ?? empty} data-testid="bo-support-ticket-send-wait">
                  {t('bo.support.reply.sendWait')}
                </Button>
                <Button variant="primary" onClick={() => void send('send')} loading={busy === 'send'} disabled={busy === 'wait'} disabledReason={blocked ?? empty} data-testid="bo-support-ticket-send">
                  {t('action.send')}
                </Button>
              </>
            )}
          </span>
        </div>
      </div>
      {guard}
    </OpsPanel>
  );
}

/* ---------- the side: the ticket, then its shop ---------- */
function Block({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId}>
      <div className="mb-1.5 ts-label-micro uppercase text-text-muted">{label}</div>
      <div className="text-[14px] text-text-primary">{children}</div>
    </div>
  );
}

function Side({ ticket, actions }: { ticket: AdminTicketDto; actions: Actions }) {
  const t = useT();
  const f = useFormats();
  const duration = useDuration();
  const { userId } = usePlatform();
  const { write } = actions;
  const team = usePlatformTeam(write.allowed);
  const members = useMemo(() => assignableMembers(team.data?.members, userId), [team.data, userId]);
  const [stateNote, setStateNote] = useState<string | null>(null);
  const shop = ticket.workspace;
  const detail = useAdminGet<AdminWorkspaceDetailDto>(shop ? `/admin/workspaces/${shop.id}` : null);
  const ticketLocale = ticketReplyLocale(ticket.context);
  const off = !!actions.busy || write.offline;
  const answered = firstAnswerMinutes(ticket);

  const assign = (value: string) => {
    if ((ticket.assignee?.id ?? '') === value) return;
    const who = members.find((m) => m.userId === value);
    void actions.run('assign', ticket, () => opsApi.assign(ticket.id, value || null), who ? t('bo.support.assign.done', { number: ticket.number, name: fullName(who) }) : t('adminSupport.toast.unassigned', { number: ticket.number }));
  };
  const setPriority = (priority: AdminTicketDto['priority']) => {
    if (priority === ticket.priority) return;
    void actions.run('priority', ticket, () => setTicketPriority(ticket.id, priority), t('bo.support.priority.done', { number: ticket.number, priority: t(`adminSupport.priority.${priority}`) }));
  };
  const setState = (target: TicketState) => {
    const move = ticketStateMove(ticket, target);
    if ('blocked' in move) {
      setStateNote(move.blocked === 'same' ? null : t(`bo.support.ticket.state.blocked.${move.blocked}`));
      return;
    }
    setStateNote(null);
    if (move.action === 'resolve') actions.open('resolve', ticket);
    else if (move.action === 'reopen') actions.reopen(ticket);
    else actions.waitShop(ticket);
  };

  const d = detail.data;
  const problems = d ? shopProblems(d) : [];
  const problemText = (p: (typeof problems)[number]) =>
    p.kind === 'suspended'
      ? t('bo.support.shop.problem.suspended')
      : p.kind === 'credits'
        ? t('bo.support.shop.problem.credits')
        : p.kind === 'channel'
          ? t('bo.support.shop.problem.channel', { name: p.name, status: t.has(`enum.Channel.status.${p.status}`) ? t(`enum.Channel.status.${p.status}`).toLowerCase() : p.status })
          : p.kind === 'courier'
            ? t('bo.support.shop.problem.courier', { name: courierLabel(t, p.provider) })
            : t('bo.support.shop.problem.webhooks', { count: p.count });
  const pill = d ? workspacePill(d) : null;

  return (
    <aside className="flex flex-col gap-5 xl:max-h-full xl:overflow-y-auto" data-testid="bo-support-ticket-side">
      <OpsPanel title={t('bo.support.ticket.sentence.number', { number: docRef(t, ticket.number) })} sub={[t(`adminSupport.category.${ticket.category}`), t(`adminSupport.channel.${ticket.channel}`), t(`adminSupport.language.${ticketLocale}`)].join(' · ')} data-testid="bo-support-ticket-panel">
        <div className="flex flex-col gap-4">
          <Block label={t('bo.support.ticket.assignee')} testId="bo-support-ticket-assignee">
            {write.allowed && ticketCan(ticket, 'assign') ? (
              <Select aria-label={t('bo.support.ticket.assignee')} value={ticket.assignee?.id ?? ''} onChange={(e) => assign(e.target.value)} disabled={off}>
                <option value="">{t('adminSupport.filter.assignee.none')}</option>
                {ticket.assignee && !members.some((m) => m.userId === ticket.assignee!.id) ? <option value={ticket.assignee.id}>{fullName(ticket.assignee)}</option> : null}
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.userId === userId ? t('bo.support.assign.me', { name: fullName(m) }) : fullName(m)}
                  </option>
                ))}
              </Select>
            ) : ticket.assignee ? (
              <BoIdentity name={fullName(ticket.assignee)} src={ticket.assignee.avatarUrl} size={24} />
            ) : (
              <span className="text-text-muted">{t('adminSupport.filter.assignee.none')}</span>
            )}
          </Block>
          <Block label={t('bo.support.ticket.priority')} testId="bo-support-ticket-priority">
            {write.allowed && ticketCan(ticket, 'priority') ? (
              <SegmentedControl label={t('bo.support.ticket.priority')} value={ticket.priority} onChange={setPriority} disabled={off} options={TicketPriorityValues.map((v) => ({ value: v, label: t(`adminSupport.priority.${v}`) }))} />
            ) : (
              <Pill tone={TICKET_PRIORITY_TONE[ticket.priority]}>{t(`adminSupport.priority.${ticket.priority}`)}</Pill>
            )}
          </Block>
          <Block label={t('bo.support.col.state')} testId="bo-support-ticket-state">
            {write.allowed && ticket.status !== 'closed' ? (
              <SegmentedControl label={t('bo.support.col.state')} value={ticketState(ticket.status)} onChange={setState} disabled={off} options={TICKET_STATES.map((v) => ({ value: v, label: t(`bo.support.ticket.state.${v}`) }))} />
            ) : (
              <Pill tone={TICKET_STATUS_TONE[ticket.status]}>{t(`bo.support.status.${ticket.status}`)}</Pill>
            )}
            {stateNote ? (
              <p role="status" className="mt-1.5 text-[12px] text-text-secondary">
                {stateNote}
              </p>
            ) : null}
            {ticket.status === 'closed' && write.allowed ? <p className="mt-1.5 text-[12px] text-text-secondary">{t('bo.support.ticket.state.closedHint')}</p> : null}
          </Block>
          <Block label={t('bo.support.ticket.delay')}>
            {answered !== null ? t('bo.support.ticket.firstAnswer', { duration: duration(answered) }) : ticket.status === 'open' ? <TicketDelay ticket={ticket} /> : <span className="text-text-muted">{t('bo.support.ticket.noAnswer')}</span>}
          </Block>
          <Block label={t('adminSupport.filter.category')}>{t(`adminSupport.category.${ticket.category}`)}</Block>
          <Block label={t('bo.support.ticket.incident')} testId="bo-support-ticket-incident">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className={ticket.incident ? undefined : 'text-text-muted'}>{ticket.incident ? ticket.incident.title : t('bo.support.ticket.incident.none')}</span>
              {write.allowed && ticketCan(ticket, 'link_incident') ? (
                <Button size="sm" variant="ghost" onClick={() => actions.open('incident', ticket)} disabledReason={write.disabledReason} data-testid="bo-support-ticket-link-incident">
                  {t(ticket.incident ? 'bo.support.ticket.incident.change' : 'bo.support.ticket.incident.link')}
                </Button>
              ) : null}
            </span>
          </Block>
          <Block label={t('bo.support.ticket.requester')}>
            <BoIdentity
              name={fullName(ticket.user) || ticket.user.email}
              src={ticket.user.avatarUrl}
              title={`${fullName(ticket.user)} · ${ticket.user.email}`}
              sub={[ticket.user.role ? t(`enum.Membership.role.${ticket.user.role}`) : null, ticket.user.platform || null].filter(Boolean).join(' · ') || undefined}
            />
            <Ltr className="mt-1 block truncate text-[13px] text-text-muted">{ticket.user.email}</Ltr>
          </Block>
          {ticket.context.lastError ? (
            <Block label={t('help.contact.context.lastError')}>
              <Ltr className="block break-words font-mono text-[12px]">{ticket.context.lastError}</Ltr>
            </Block>
          ) : null}
          {ticket.escalatedAt ? <Block label={t('bo.support.ticket.escalated')}>{[f.dateTime(ticket.escalatedAt), ticket.escalationNote].filter(Boolean).join(' · ')}</Block> : null}
          {write.allowed && ticketCan(ticket, 'escalate') && !ticket.escalatedAt ? (
            <Button variant="ghost" className="justify-start" onClick={() => actions.open('escalate', ticket)} disabledReason={write.disabledReason} data-testid="bo-support-ticket-escalate">
              {t('bo.support.action.escalate')}
            </Button>
          ) : null}
        </div>
      </OpsPanel>

      {shop ? (
        <OpsPanel title={t('bo.support.shop.title')} data-testid="bo-support-ticket-shop">
          <div className="flex flex-col gap-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2.5">
                  <BoThumb src={shop.logoUrl} name={shop.name} size={36} />
                  <span className="min-w-0 truncate text-[15px] font-medium">{shop.name}</span>
                </span>
                {pill ? (
                  <AdminPill group={pill.group} value={pill.value}>
                    {t(pill.key)}
                  </AdminPill>
                ) : null}
              </div>
              <div className="mt-1 text-[13px] text-text-secondary">
                {[d?.plan.name ?? shop.plan, t(`adminSupport.workspaceStatus.${shop.status}`), d?.wilaya, d ? t('bo.support.shop.members', { count: d.counts.members }) : null].filter(Boolean).join(' · ')}
              </div>
            </div>
            {detail.isPending ? (
              <Skeleton className="h-24" />
            ) : !d ? (
              <p className="text-[13px] text-text-muted">{t('bo.support.shop.unavailable')}</p>
            ) : (
              <>
                <Block label={t('admin.ws.col.credits')}>
                  <Ltr className={d.credits.exhausted ? 'tabular-nums text-accent-alert' : 'tabular-nums'}>{creditsText(d.credits, f.num, t)}</Ltr>
                  {d.credits.exhausted ? <span className="text-accent-alert"> · {t('admin.ws.credits.exhausted')}</span> : null}
                </Block>
                <Block label={t('admin.ws.col.pages')}>
                  {d.channels.length ? (
                    <ul className="flex flex-col gap-1">
                      {d.channels.map((c) => (
                        <li key={c.id} className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate">{c.name}</span>
                          <MonoChip tone={c.status === 'active' ? 'success' : 'warning'} className="shrink-0">
                            {t.has(`enum.Channel.status.${c.status}`) ? t(`enum.Channel.status.${c.status}`) : c.status}
                          </MonoChip>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-text-muted">{t('bo.support.shop.noPages')}</span>
                  )}
                </Block>
                <Block label={t('bo.support.shop.check')} testId="bo-support-ticket-shop-problems">
                  {problems.length ? (
                    <ul className="flex flex-col gap-1 text-accent-alert">
                      {problems.map((p, i) => (
                        <li key={i}>{problemText(p)}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-text-muted">{t('bo.support.shop.nothing')}</span>
                  )}
                </Block>
              </>
            )}
            <Block label={t('bo.support.shop.tickets')}>
              {ticket.previousTickets.count ? (
                [t('bo.support.shop.previous', { count: ticket.previousTickets.count }), ticket.previousTickets.avgSatisfaction !== null ? t('bo.support.shop.satisfaction', { note: f.dec(ticket.previousTickets.avgSatisfaction, 1) }) : null].filter(Boolean).join(' · ')
              ) : (
                <span className="text-text-muted">{t('bo.support.shop.firstTicket')}</span>
              )}
            </Block>
            <div className="flex flex-col gap-2">
              {actions.enterShop.allowed ? (
                <Button variant="primary" className="justify-center" onClick={() => actions.enterShop.enter(ticket)} disabledReason={write.offline ? t('banner.offline') : undefined} data-testid="bo-support-ticket-enter-shop">
                  {t('bo.support.action.enterShop')}
                </Button>
              ) : null}
              <Link href={shopHref(shop.id)} className={buttonClass({ className: 'justify-center' })} data-testid="bo-support-ticket-shop-record">
                {t('bo.support.action.shopRecord')}
              </Link>
            </div>
          </div>
        </OpsPanel>
      ) : null}
    </aside>
  );
}
