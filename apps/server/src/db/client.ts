import fs from 'node:fs';
import os from 'node:os';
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

function enforcePosixFileMode(filePath: string, mode: number): void {
  if (fs.existsSync(filePath)) {
    fs.chmodSync(filePath, mode);
  }
}

export function createDb(explicitPath?: string): Wb2DbHandle {
  const dbPath = resolveDbPath(explicitPath);
  const isPosix = process.platform !== 'win32';
  const isFileDb = dbPath !== ':memory:';

  if (isFileDb) {
    const dbDir = path.dirname(dbPath);
    fs.mkdirSync(dbDir, { recursive: true, ...(isPosix ? { mode: 0o700 } : {}) });
    if (isPosix) {
      if (path.resolve(dbDir) !== path.resolve(os.tmpdir())) {
        fs.chmodSync(dbDir, 0o700);
      }
      if (!fs.existsSync(dbPath)) {
        const fd = fs.openSync(dbPath, 'a', 0o600);
        fs.closeSync(fd);
      }
      fs.chmodSync(dbPath, 0o600);
    }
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

  if (isFileDb && isPosix) {
    enforcePosixFileMode(dbPath, 0o600);
    enforcePosixFileMode(`${dbPath}-wal`, 0o600);
    enforcePosixFileMode(`${dbPath}-shm`, 0o600);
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
