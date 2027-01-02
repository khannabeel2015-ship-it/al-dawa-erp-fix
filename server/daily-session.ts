import type { DbLike } from './db.ts';

/**
 * Only an OPEN session for the current Pakistan business date should block
 * the one-time CIH reset or opening-cash entry. Historical stale OPEN rows
 * must not prevent the administrator from completing today's setup.
 */
export function findOpenDailySession(db: Pick<DbLike, 'prepare'>, businessDate: string): { id: number } | undefined {
  return db.prepare(
    "SELECT id FROM daily_sessions WHERE business_date = ? AND status = 'OPEN' LIMIT 1"
  ).get(businessDate) as { id: number } | undefined;
}
