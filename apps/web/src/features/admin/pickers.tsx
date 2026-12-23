'use client';
// Server-searched pickers of the admin dialogs: workspace (GET /admin/workspaces?q) and plan (GET /admin/plans).
import type { AdminWorkspaceRowDto } from '@djaber/shared';
import { Combobox, type ComboOption } from '@djaber/ui';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { useAdminList } from './api';
import { workspaceIdentity } from './workspaces/status';

export function WorkspacePicker({ id, value, onChange, invalid, initialLabel }: { id?: string; value: string | null; onChange: (id: string | null, ws: { id: string; name: string } | null) => void; invalid?: boolean; initialLabel?: string }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const h = window.setTimeout(() => setDebounced(q), 300);
    return () => window.clearTimeout(h);
  }, [q]);
  const list = useAdminList<AdminWorkspaceRowDto>('/admin/workspaces', { ...(debounced.trim().length >= 2 ? { q: debounced.trim() } : {}), pageSize: 25 });
  const rows = list.data?.rows ?? [];
  // names are not unique: the owner's e-mail under the name tells two workspaces of the same name apart (bug hunt 01/12; UX-149: no slug)
  const options: ComboOption[] = rows.map((w) => ({ value: w.id, label: w.name, hint: w.plan.name, description: workspaceIdentity(w) }));
  // the picked workspace stays shown when the next search no longer lists it
  const [picked, setPicked] = useState<ComboOption | null>(null);
  if (value && !options.some((o) => o.value === value)) {
    // last: Enter in the search takes the first RESULT
    if (picked?.value === value) options.push(picked);
    else if (initialLabel) options.push({ value, label: initialLabel });
  }
  return (
    <Combobox
      id={id}
      value={value}
      onChange={(v, o) => {
        setPicked(o);
        onChange(v, v && o ? { id: v, name: o.label } : null);
      }}
      options={options}
      placeholder={t('admin.picker.workspace')}
      searchPlaceholder={t('admin.picker.workspaceSearch')}
      emptyLabel={t('admin.picker.none')}
      onSearch={setQ}
      loading={list.isFetching}
      invalid={invalid}
    />
  );
}
