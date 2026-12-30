import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  BackupSnapshotInfo,
  BackupStatusResponse,
  DeleteBackupSnapshotResponse,
  RunBackupResponse,
  UpdateBackupSettingsInput,
} from '@wb2/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../../../app/providers.js';
import { DatabaseBackupsPanel } from '../DatabaseBackupsPanel.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function createBackupBackend(options?: {
  isEnvOverride?: boolean;
  directoryError?: string | null;
  lastErrorMessage?: string | null;
  snapshots?: BackupSnapshotInfo[];
}) {
  let state: BackupStatusResponse = {
    settings: {
      autoBackupEnabled: true,
      backupDir: options?.isEnvOverride ? null : '/tmp/wb2-backups',
      effectiveBackupDir: options?.isEnvOverride ? '/tmp/env-backups' : '/tmp/wb2-backups',
      isEnvOverride: options?.isEnvOverride ?? false,
      retentionCount: 14,
      lastBackupAt: options?.snapshots?.[0]?.createdAt ?? null,
      lastBackupFilename: options?.snapshots?.[0]?.filename ?? null,
      lastBackupSizeBytes: options?.snapshots?.[0]?.sizeBytes ?? null,
      lastBackupTrigger: options?.snapshots?.[0] ? 'manual' : null,
      lastErrorAt: options?.lastErrorMessage ? '2026-12-30T11:00:00.000Z' : null,
      lastErrorMessage: options?.lastErrorMessage ?? null,
      updatedAt: '2026-12-30T12:00:00.000Z',
    },
    snapshots: options?.snapshots ? [...options.snapshots] : [],
    directoryWritable: !options?.directoryError,
    directoryError: options?.directoryError ?? null,
  };

  const putBodies: UpdateBackupSettingsInput[] = [];
  const deletedFiles: string[] = [];

  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (input === '/api/backups' && method === 'GET') {
      return new Response(JSON.stringify(state), { status: 200 });
    }
    if (input === '/api/backups/settings' && method === 'PUT') {
      const body = JSON.parse(String(init?.body)) as UpdateBackupSettingsInput;
      putBodies.push(body);
      state = {
        ...state,
        settings: {
          ...state.settings,
          ...(body.autoBackupEnabled !== undefined ? { autoBackupEnabled: body.autoBackupEnabled } : {}),
          ...(body.retentionCount !== undefined ? { retentionCount: body.retentionCount } : {}),
          ...(body.backupDir !== undefined
            ? {
                backupDir: body.backupDir,
                effectiveBackupDir: body.backupDir ?? '/tmp/default-backups',
              }
            : {}),
          updatedAt: '2026-12-30T12:05:00.000Z',
        },
      };
      return new Response(JSON.stringify(state), { status: 200 });
    }
    if (input === '/api/backups/run' && method === 'POST') {
      const snapshot: BackupSnapshotInfo = {
        filename: 'wb2-backup-2026-12-30T13-00-00-000Z.sqlite',
        fullPath: '/tmp/wb2-backups/wb2-backup-2026-12-30T13-00-00-000Z.sqlite',
        kind: 'backup',
        sizeBytes: 24576,
        createdAt: '2026-12-30T13:00:00.000Z',
        restoreCommand:
          'pnpm wb2 restore "/tmp/wb2-backups/wb2-backup-2026-12-30T13-00-00-000Z.sqlite" --yes',
      };
      state = {
        ...state,
        settings: {
          ...state.settings,
          lastBackupAt: snapshot.createdAt,
          lastBackupFilename: snapshot.filename,
          lastBackupSizeBytes: snapshot.sizeBytes,
          lastBackupTrigger: 'manual',
          lastErrorAt: null,
          lastErrorMessage: null,
        },
        snapshots: [snapshot, ...state.snapshots],
      };
      const payload: RunBackupResponse = {
        snapshot,
        prunedFilenames: [],
        settings: state.settings,
        snapshots: state.snapshots,
      };
      return new Response(JSON.stringify(payload), { status: 200 });
    }
    if (input.startsWith('/api/backups/snapshots/') && method === 'DELETE') {
      const filename = decodeURIComponent(input.slice('/api/backups/snapshots/'.length));
      deletedFiles.push(filename);
      state = {
        ...state,
        settings: {
          ...state.settings,
          lastBackupFilename:
            state.settings.lastBackupFilename === filename
              ? null
              : state.settings.lastBackupFilename,
        },
        snapshots: state.snapshots.filter((s) => s.filename !== filename),
      };
      const payload: DeleteBackupSnapshotResponse = {
        deleted: true,
        filename,
        settings: state.settings,
        snapshots: state.snapshots,
      };
      return new Response(JSON.stringify(payload), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  });

  vi.stubGlobal('fetch', fetchMock);
  return { putBodies, deletedFiles };
}

function renderPanel() {
  const qc = createTestQueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <DatabaseBackupsPanel />
    </QueryClientProvider>,
  );
}

describe('DatabaseBackupsPanel', () => {
  it('renders WB2_BACKUP_DIR read-only override, non-blocking error banner, and Backup/Pre-restore badges', async () => {
    createBackupBackend({
      isEnvOverride: true,
      lastErrorMessage: 'Backup drive disconnected',
      snapshots: [
        {
          filename: 'wb2-pre-restore-2026-12-29T10-00-00-000Z.sqlite',
          fullPath: '/tmp/env-backups/wb2-pre-restore-2026-12-29T10-00-00-000Z.sqlite',
          kind: 'pre-restore',
          sizeBytes: 12000,
          createdAt: '2026-12-29T10:00:00.000Z',
          restoreCommand:
            'pnpm wb2 restore "/tmp/env-backups/wb2-pre-restore-2026-12-29T10-00-00-000Z.sqlite" --yes',
        },
      ],
    });

    renderPanel();
    await waitFor(() => {
      expect(screen.getByTestId('backup-error-banner')).toHaveTextContent(
        'Backup drive disconnected',
      );
    });
    expect(screen.getByText('Overridden by WB2_BACKUP_DIR')).toBeVisible();
    expect(screen.getByLabelText('Backup Directory')).toHaveAttribute('readonly');
    expect(screen.getByText('Pre-restore')).toBeVisible();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('validates retention bounds (1 and 365), runs Backup Now, copies restore command, and performs inline two-step delete', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const backend = createBackupBackend();
    renderPanel();

    await waitFor(() => {
      expect(screen.getByLabelText(/Keep Last Snapshots/i)).toHaveValue(14);
    });

    // Reject out-of-range retention (0 and 366) with role="alert"
    fireEvent.change(screen.getByLabelText(/Keep Last Snapshots/i), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Backup Settings' }));
    await waitFor(() => {
      const banner = screen.getByTestId('backup-error-banner');
      expect(banner).toHaveAttribute('role', 'alert');
      expect(banner).toHaveTextContent(/between 1 and 365/i);
    });
    fireEvent.change(screen.getByLabelText(/Keep Last Snapshots/i), { target: { value: '366' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Backup Settings' }));
    await waitFor(() => {
      expect(screen.getByTestId('backup-error-banner')).toHaveTextContent(/between 1 and 365/i);
    });
    expect(backend.putBodies).toHaveLength(0);

    // Custom backupDir helper text should reflect active directory rather than default
    expect(screen.getByText(/Active directory: \/tmp\/wb2-backups/i)).toBeVisible();

    // Save min valid bound (1)
    fireEvent.change(screen.getByLabelText(/Keep Last Snapshots/i), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Backup Settings' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Backup settings saved');
    });
    expect(backend.putBodies[0]).toEqual({
      autoBackupEnabled: true,
      backupDir: '/tmp/wb2-backups',
      retentionCount: 1,
    });

    // Save max valid bound (365) with auto-backup disabled
    fireEvent.click(screen.getByLabelText(/Automatic post-sync backup/i));
    fireEvent.change(screen.getByLabelText(/Keep Last Snapshots/i), { target: { value: '365' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Backup Settings' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Backup settings saved');
    });
    expect(backend.putBodies[1]).toEqual({
      autoBackupEnabled: false,
      backupDir: '/tmp/wb2-backups',
      retentionCount: 365,
    });

    // Run Backup Now
    fireEvent.click(screen.getByRole('button', { name: 'Backup Now' }));
    const snapName = 'wb2-backup-2026-12-30T13-00-00-000Z.sqlite';
    await waitFor(() => {
      expect(screen.getByText(snapName)).toBeVisible();
    });

    // Copy restore command (success sets Copied state)
    const copyBtn = screen.getByRole('button', { name: `Copy restore command for ${snapName}` });
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `pnpm wb2 restore "/tmp/wb2-backups/${snapName}" --yes`,
      );
      expect(copyBtn).toHaveTextContent('Copied');
    });

    // Clipboard failure fallback clears Copied state and shows manual-copy notice
    writeText.mockRejectedValueOnce(new Error('permission denied'));
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        `Copy manually: pnpm wb2 restore "/tmp/wb2-backups/${snapName}" --yes`,
      );
      expect(copyBtn).toHaveTextContent('Copy Restore Command');
    });

    // Two-step delete: Cancel keeps snapshot
    fireEvent.click(screen.getByRole('button', { name: `Delete snapshot ${snapName}` }));
    fireEvent.click(screen.getByRole('button', { name: `Cancel delete ${snapName}` }));
    expect(backend.deletedFiles).toHaveLength(0);
    expect(screen.getByText(snapName)).toBeVisible();

    // Two-step delete: Confirm delete removes snapshot
    fireEvent.click(screen.getByRole('button', { name: `Delete snapshot ${snapName}` }));
    fireEvent.click(screen.getByRole('button', { name: `Confirm delete ${snapName}` }));
    await waitFor(() => {
      expect(screen.queryByText(snapName)).toBeNull();
    });
    expect(backend.deletedFiles).toEqual([snapName]);
  });
});
