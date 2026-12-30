import fs from 'node:fs';
import path from 'node:path';
import { BackupValidationError } from './settings.js';

export interface ServerPidFileContent {
  pid: number;
  startedAt: string;
  dbPath: string;
}

function throwUnreadablePid(pidPath: string, cause?: unknown): never {
  throw new BackupValidationError(
    `Unreadable server PID file at ${pidPath}. Verify wb2-server is stopped and remove it before running wb2 restore.`,
    { status: 409, code: 'invalid_pid_file', ...(cause !== undefined ? { cause } : {}) },
  );
}

export function getServerPidFilePath(dbPath: string): string {
  return `${path.resolve(dbPath)}.server.pid`;
}

export function writeServerPidFile(
  dbPath: string,
  meta?: { pid?: number; startedAt?: string },
): string | null {
  if (dbPath === ':memory:') {
    return null;
  }
  const resolvedDbPath = path.resolve(dbPath);
  const pidPath = getServerPidFilePath(resolvedDbPath);
  const payload: ServerPidFileContent = {
    pid: meta?.pid ?? process.pid,
    startedAt: meta?.startedAt ?? new Date().toISOString(),
    dbPath: resolvedDbPath,
  };
  const dir = path.dirname(pidPath);
  const isPosix = process.platform !== 'win32';
  fs.mkdirSync(dir, { recursive: true, ...(isPosix ? { mode: 0o700 } : {}) });
  fs.writeFileSync(pidPath, JSON.stringify(payload, null, 2), {
    encoding: 'utf8',
    ...(isPosix ? { mode: 0o600 } : {}),
  });
  return pidPath;
}

export function removeServerPidFile(dbPath: string, expectedPid = process.pid): void {
  if (dbPath === ':memory:') {
    return;
  }
  const pidPath = getServerPidFilePath(dbPath);
  try {
    const raw = fs.readFileSync(pidPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerPidFileContent>;
    if (parsed.pid !== expectedPid) {
      return;
    }
    fs.unlinkSync(pidPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Ignore stale/malformed PID cleanup errors on shutdown.
    }
  }
}

export function defaultIsProcessAlive(pid: number): 'alive' | 'dead' | 'eperm' {
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') {
      return 'dead';
    }
    if (code === 'EPERM') {
      return 'eperm';
    }
    return 'alive';
  }
}

export function assertServerNotRunning(
  targetDbPath: string,
  options?: { isProcessAlive?: (pid: number) => 'alive' | 'dead' | 'eperm' },
): void {
  if (targetDbPath === ':memory:') {
    return;
  }
  const pidPath = getServerPidFilePath(targetDbPath);
  let raw: string;
  try {
    raw = fs.readFileSync(pidPath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throwUnreadablePid(pidPath, err);
  }
  let parsed: Partial<ServerPidFileContent>;
  try {
    parsed = JSON.parse(raw) as Partial<ServerPidFileContent>;
  } catch (err) {
    throwUnreadablePid(pidPath, err);
  }
  if (typeof parsed.pid !== 'number' || !Number.isInteger(parsed.pid) || parsed.pid <= 0) {
    throwUnreadablePid(pidPath);
  }
  const probe = options?.isProcessAlive ?? defaultIsProcessAlive;
  const state = probe(parsed.pid);
  if (state === 'alive' || state === 'eperm') {
    throw new BackupValidationError(
      `wb2-server appears to be running (PID ${parsed.pid}, ${pidPath}). Stop wb2-server before running wb2 restore.`,
      { status: 409, code: 'server_running' },
    );
  }
}
