// « Archiver » and « Supprimer » of a product open ONE dialog (12 §21 « Supprimer / archiver »). Button sweep 22/12:
// « Supprimer » opened it on « Archiver » — title « Archiver « … » ? », main button « Archiver » — so the item promised a
// deletion and the dialog an archive. The dialog now opens on what was clicked:
//   - « Archiver » ⇒ archive chosen (the reversible one), « Supprimer définitivement » still offered below;
//   - « Supprimer » ⇒ « Supprimer définitivement » chosen: title « Supprimer « … » ? », red button « Supprimer »;
//   - a product already archived can only be deleted for good: the archive choice is not offered again.
// The server refuses the hard delete of a product an order / sale / purchase refers to (`PRODUCT_HAS_ORDERS`): the menu
// item is then greyed with that reason, and the choice inside the dialog too.
import type { ActionDescriptor } from '@djaber/shared';

export type DeleteMode = 'archive' | 'hard';
export type DeleteIntent = 'archive' | 'delete';

/** Can the product be deleted for good, as far as its descriptors say (no descriptor: the API decides). */
export const hardDeleteAllowed = (actions: readonly Pick<ActionDescriptor, 'key' | 'enabled'>[] | undefined): boolean => actions?.find((a) => a.key === 'delete')?.enabled !== false;

/** The choices the dialog offers and the one it opens on. */
export function deleteDialogStart(intent: DeleteIntent, p: { archived?: boolean; actions?: readonly Pick<ActionDescriptor, 'key' | 'enabled'>[] }): { mode: DeleteMode; modes: DeleteMode[] } {
  if (p.archived) return { mode: 'hard', modes: ['hard'] };
  return { mode: intent === 'delete' && hardDeleteAllowed(p.actions) ? 'hard' : 'archive', modes: ['archive', 'hard'] };
}
