import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import type { Env } from '../functions/s/index';

/** D1 is SQLite, so the real schema and statements run here. */
export function openD1(db = new DatabaseSync(':memory:')) {
  db.exec(readFileSync('functions/schema.sql', 'utf8'));
  type Statement = ReturnType<NonNullable<Env['LINKS']>['prepare']>;
  const prepare = (sql: string, values: (string | number)[] = []): Statement => ({
    bind: (...next) => prepare(sql, next),
    run: async () => db.prepare(sql).run(...values),
    first: async <T,>(column: string) => (db.prepare(sql).get(...values)?.[column] ?? null) as T | null,
    all: async <T,>() => ({ results: db.prepare(sql).all(...values) as T[] }),
  });
  const LINKS: Env['LINKS'] = {
    prepare: (sql) => prepare(sql),
    // One transaction, as on D1.
    batch: async (statements) => {
      db.exec('BEGIN');
      try {
        const done = [];
        for (const s of statements) done.push(await s.all());
        db.exec('COMMIT');
        return done;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { db, LINKS };
}
