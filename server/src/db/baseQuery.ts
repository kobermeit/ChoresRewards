import { and, eq, sql, SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { getDb, many } from './client';

export interface BaseQueryOptions {
  where?: SQL;
  orderBy?: SQL | SQL[];
  limit?: number;
  /** Pass `true` to include soft-deleted rows (`deleted = true`). Defaults to `false`. */
  includeDeleted?: boolean;
}

type SoftDeleteColumns = {
  deleted?: AnyPgColumn;
  deletedAt?: AnyPgColumn;
  updatedAt?: AnyPgColumn;
};

function deletedColumn(table: PgTable): AnyPgColumn | undefined {
  return (table as PgTable & SoftDeleteColumns).deleted;
}

/**
 * Returns `deleted = false` when the table supports soft deletes and `includeDeleted` is false.
 */
export function activeFilter(table: PgTable, includeDeleted = false): SQL | undefined {
  if (includeDeleted) return undefined;
  const col = deletedColumn(table);
  return col ? eq(col, false) : undefined;
}

/**
 * Combines an optional caller `where` clause with the automatic `deleted = false` filter.
 */
export function withActiveWhere(
  table: PgTable,
  where?: SQL,
  includeDeleted = false
): SQL | undefined {
  const active = activeFilter(table, includeDeleted);
  if (active && where) return and(active, where);
  return active || where;
}

/**
 * Query multiple rows (returned in snake_case legacy shape). Automatically excludes
 * soft-deleted rows unless `includeDeleted: true` is passed.
 */
export async function findMany<T = any>(
  table: PgTable,
  options: BaseQueryOptions = {}
): Promise<T[]> {
  const { where, orderBy, limit, includeDeleted = false } = options;
  let query: any = getDb().select().from(table as any);
  const combined = withActiveWhere(table, where, includeDeleted);
  if (combined) query = query.where(combined);
  if (orderBy) {
    const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
    if (clauses.length > 0) query = query.orderBy(...clauses);
  }
  if (limit !== undefined) query = query.limit(limit);
  return many<T>(query);
}

/**
 * Query a single row (returned in snake_case legacy shape). Automatically excludes
 * soft-deleted rows unless `includeDeleted: true` is passed.
 */
export async function findOne<T = any>(
  table: PgTable,
  options: Omit<BaseQueryOptions, 'limit'> = {}
): Promise<T | undefined> {
  const rows = await findMany<T>(table, { ...options, limit: 1 });
  return rows[0];
}

/**
 * Count rows matching `where`. Automatically excludes soft-deleted rows unless
 * `includeDeleted: true` is passed.
 */
export async function countActive(
  table: PgTable,
  options: Pick<BaseQueryOptions, 'where' | 'includeDeleted'> = {}
): Promise<number> {
  const { where, includeDeleted = false } = options;
  let query: any = getDb().select({ cnt: sql<number>`COUNT(*)::int` }).from(table as any);
  const combined = withActiveWhere(table, where, includeDeleted);
  if (combined) query = query.where(combined);
  const rows = await query;
  return Number(rows[0]?.cnt || 0);
}

/**
 * Soft-delete matching active rows (`deleted = true`, `deleted_at = NOW()`).
 * Safe against FK constraints on history/log tables.
 */
export async function softDelete(
  table: PgTable,
  where?: SQL,
  extraSet: Record<string, unknown> = {}
): Promise<{ changes: number }> {
  const cols = table as PgTable & SoftDeleteColumns;
  if (!cols.deleted) {
    throw new Error(`Table does not support soft deletes`);
  }
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const patch: Record<string, unknown> = {
    deleted: true,
    ...extraSet,
  };
  if (cols.deletedAt) patch.deletedAt = nowStr;
  if (cols.updatedAt) patch.updatedAt = nowStr;

  const combined = withActiveWhere(table, where, false);
  const query = getDb().update(table as any).set(patch);
  const result = combined ? await query.where(combined) : await query;
  return { changes: Number((result as { rowCount?: number | null })?.rowCount ?? 0) };
}

/**
 * Restore soft-deleted rows (`deleted = false`, `deleted_at = NULL`).
 */
export async function restoreDeleted(
  table: PgTable,
  where: SQL,
  extraSet: Record<string, unknown> = {}
): Promise<{ changes: number }> {
  const cols = table as PgTable & SoftDeleteColumns;
  if (!cols.deleted) {
    throw new Error(`Table does not support soft deletes`);
  }
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const patch: Record<string, unknown> = {
    deleted: false,
    ...extraSet,
  };
  if (cols.deletedAt) patch.deletedAt = null;
  if (cols.updatedAt) patch.updatedAt = nowStr;

  const result = await getDb().update(table as any).set(patch).where(where);
  return { changes: Number((result as { rowCount?: number | null })?.rowCount ?? 0) };
}
