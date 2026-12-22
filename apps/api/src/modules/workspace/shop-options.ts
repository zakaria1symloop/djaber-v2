// Shop options (03 §20 SET « Options de la boutique », owner decision 21/12/2026): the choices of one shop, always complete.
// Services read them here (or with `completeShopOptions(workspace.options)` when they already hold the workspace row):
// never the raw JSON.
import { prisma, type Tx } from '@djaber/db';
import { completeShopOptions, type ShopOptions } from '@djaber/shared';

export async function shopOptionsOf(db: Tx | typeof prisma, workspaceId: string): Promise<ShopOptions> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { options: true } });
  return completeShopOptions(ws?.options);
}
