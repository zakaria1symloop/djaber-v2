// Simultaneous actions (04 §11): a row is locked before its state is checked, so of two actions sent in the same instant the second
// one sees the result of the first. Advisory lock for what has no row yet (a limit, a name, a phone).
import type { Tx } from '@djaber/db';

export const lockRowById = async (tx: Tx, table: 'Workspace' | 'Client' | 'User' | 'AccountDeletionRequest', id: string): Promise<void> => {
  await tx.$queryRawUnsafe(`SELECT "id" FROM "${table}" WHERE "id" = $1::uuid FOR UPDATE`, id);
};

export const lockKey = async (tx: Tx, key: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
};
