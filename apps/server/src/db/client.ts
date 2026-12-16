import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.js';

export type Wb2Database = BetterSQLite3Database<typeof schema>;

export interface Wb2DbHandle {
  db: Wb2Database;
  sqlite: Database.Database;
  dbPath: string;
  close: () => void;
}

const DEFAULT_DB_PATH = fileURLToPath(
  new URL('../../../../data/wb2.sqlite', import.meta.url),
);

const MIGRATIONS_DIR = fileURLToPath(
  new URL('../../drizzle', import.meta.url),
);

export function resolveDbPath(explicitPath?: string): string {
  return explicitPath ?? process.env.WB2_DB_PATH ?? DEFAULT_DB_PATH;
}

export function createDb(explicitPath?: string): Wb2DbHandle {
  const dbPath = resolveDbPath(explicitPath);

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');

  const db = drizzle(sqlite, { schema });
  try {
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  } catch (err) {
    sqlite.close();
    throw err;
  }

  return {
    db,
    sqlite,
    dbPath,
    close: () => {
      sqlite.close();
    },
  };
}
