import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  backupsQueryOptions,
  deleteBackupSnapshotMutationOptions,
  runBackupMutationOptions,
  updateBackupSettingsMutationOptions,
} from '@wb2/core/hooks';
import {
  BACKUP_RETENTION_MAX,
  BACKUP_RETENTION_MIN,
  type BackupSettings,
  type BackupSnapshotInfo,
  type UpdateBackupSettingsInput,
} from '@wb2/core/types';
import { Database, HardDriveDownload } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { wb2Client } from '../../app/providers.js';
import { BackupSnapshotsList } from './BackupSnapshotsList.js';

function formatLastBackupSummary(settings: BackupSettings | undefined): string {
  if (!settings?.lastBackupAt) {
    return 'No backups yet';
  }
  const parsed = Date.parse(settings.lastBackupAt);
  const when = Number.isFinite(parsed)
    ? new Date(parsed).toLocaleString()
    : settings.lastBackupAt;
  const trigger = settings.lastBackupTrigger === 'post-sync' ? 'Post-sync' : 'Manual';
  return `Last backup: ${when} (${trigger})`;
}

interface BackupSettingsFormProps {
  settings: BackupSettings;
  isSaving: boolean;
  isRunning: boolean;
  onClearNotice: () => void;
  onSave: (input: UpdateBackupSettingsInput) => Promise<void>;
  onRunBackup: () => Promise<void>;
  onValidationError: (message: string | null) => void;
}

function BackupSettingsForm({
  settings,
  isSaving,
  isRunning,
  onClearNotice,
  onSave,
  onRunBackup,
  onValidationError,
}: BackupSettingsFormProps) {
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(settings.autoBackupEnabled);
  const [backupDir, setBackupDir] = useState(
    settings.isEnvOverride ? settings.effectiveBackupDir : (settings.backupDir ?? ''),
  );
  const [retentionText, setRetentionText] = useState(String(settings.retentionCount));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    onClearNotice();
    const parsedRetention = Number(retentionText.trim());
    if (
      !retentionText.trim() ||
      !Number.isFinite(parsedRetention) ||
      !Number.isInteger(parsedRetention) ||
      parsedRetention < BACKUP_RETENTION_MIN ||
      parsedRetention > BACKUP_RETENTION_MAX
    ) {
      onValidationError(
        `Retention count must be a whole number between ${BACKUP_RETENTION_MIN} and ${BACKUP_RETENTION_MAX}.`,
      );
      return;
    }
    onValidationError(null);

    const patch: UpdateBackupSettingsInput = {
      autoBackupEnabled,
      retentionCount: parsedRetention,
    };
    if (!settings.isEnvOverride) {
      patch.backupDir = backupDir.trim().length > 0 ? backupDir.trim() : null;
    }
    await onSave(patch);
  };

  return (
    <form noValidate onSubmit={(e) => { void handleSubmit(e); }} className="space-y-4">
      <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg px-4 py-3">
        <label
          htmlFor="backup-auto-enabled"
          className="text-sm font-medium text-ink cursor-pointer flex-1"
        >
          Automatic post-sync backup (every 24h)
          <span className="block text-xs text-muted font-normal mt-0.5">
            Creates a secret-scrubbed Backup Snapshot after sync succeeds if 24 hours have passed.
          </span>
        </label>
        <input
          id="backup-auto-enabled"
          type="checkbox"
          checked={autoBackupEnabled}
          onChange={(e) => {
            setAutoBackupEnabled(e.target.checked);
            onClearNotice();
          }}
          className="h-4 w-4 accent-accent"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-2 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="backup-directory-input"
              className="text-xs font-semibold uppercase tracking-wider text-muted"
            >
              Backup Directory
            </label>
            {settings.isEnvOverride && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2">
                Overridden by WB2_BACKUP_DIR
              </span>
            )}
          </div>
          <input
            id="backup-directory-input"
            type="text"
            value={backupDir}
            readOnly={settings.isEnvOverride}
            placeholder="./data/backups"
            onChange={(e) => {
              setBackupDir(e.target.value);
              onClearNotice();
              onValidationError(null);
            }}
            className={`w-full min-h-9 rounded-xl border border-line-strong px-3 py-1.5 text-xs font-mono text-ink ${
              settings.isEnvOverride ? 'bg-surface-2 cursor-not-allowed text-muted' : 'bg-bg'
            }`}
          />
          <p className="text-xs text-muted">
            {settings.isEnvOverride
              ? 'Unset WB2_BACKUP_DIR in your environment to edit this path here.'
              : settings.backupDir
                ? `Active directory: ${settings.effectiveBackupDir}. Clear and save to reset to default. Safe for OneDrive or Dropbox folders.`
                : `Leave blank to use default (${settings.effectiveBackupDir}). Safe for OneDrive or Dropbox folders.`}
          </p>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="backup-retention-input"
            className="text-xs font-semibold uppercase tracking-wider text-muted block"
          >
            Keep Last Snapshots
          </label>
          <input
            id="backup-retention-input"
            type="number"
            min={BACKUP_RETENTION_MIN}
            max={BACKUP_RETENTION_MAX}
            step={1}
            value={retentionText}
            onChange={(e) => {
              setRetentionText(e.target.value);
              onClearNotice();
              onValidationError(null);
            }}
            className="w-full min-h-9 rounded-xl border border-line-strong bg-bg px-3 py-1.5 text-xs num text-ink"
          />
          <p className="text-xs text-muted">
            Range: {BACKUP_RETENTION_MIN}–{BACKUP_RETENTION_MAX} snapshots.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={isSaving || isRunning}
          className="min-h-9 px-4 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold hover:opacity-90 disabled:opacity-50 transition"
        >
          {isSaving ? 'Saving…' : 'Save Backup Settings'}
        </button>
        <button
          type="button"
          disabled={isRunning || isSaving}
          onClick={() => {
            onClearNotice();
            onValidationError(null);
            void onRunBackup();
          }}
          className="min-h-9 px-4 py-1.5 rounded-xl border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-surface-2 disabled:opacity-50 transition"
        >
          <HardDriveDownload className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isRunning ? 'Backing up…' : 'Backup Now'}</span>
        </button>
      </div>
    </form>
  );
}

export function DatabaseBackupsPanel() {
  const queryClient = useQueryClient();
  const backupsQuery = useQuery(backupsQueryOptions(wb2Client));
  const data = backupsQuery.data;
  const settings = data?.settings;

  const [notice, setNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const updateMutation = useMutation(
    updateBackupSettingsMutationOptions(wb2Client, queryClient, {
      onSuccess: () => {
        setNotice('Backup settings saved');
        setErrorNotice(null);
      },
      onError: (err) => {
        setErrorNotice(err instanceof Error ? err.message : 'Failed to save backup settings.');
      },
    }),
  );

  const runMutation = useMutation(
    runBackupMutationOptions(wb2Client, queryClient, {
      onSuccess: (res) => {
        setNotice(`Backup snapshot created: ${res.snapshot.filename}`);
        setErrorNotice(null);
      },
      onError: (err) => {
        setErrorNotice(err instanceof Error ? err.message : 'Failed to create backup snapshot.');
      },
    }),
  );

  const deleteMutation = useMutation(
    deleteBackupSnapshotMutationOptions(wb2Client, queryClient, {
      onSuccess: (res) => {
        setNotice(`Backup snapshot deleted: ${res.filename}`);
        setErrorNotice(null);
      },
      onError: (err) => {
        setErrorNotice(err instanceof Error ? err.message : 'Failed to delete backup snapshot.');
      },
    }),
  );

  const handleCopyRestoreCommand = async (snapshot: BackupSnapshotInfo): Promise<boolean> => {
    setErrorNotice(null);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(snapshot.restoreCommand);
        setNotice(`Restore command copied for ${snapshot.filename}`);
        return true;
      } catch {
        setNotice(`Copy manually: ${snapshot.restoreCommand}`);
        return false;
      }
    }
    setNotice(`Copy manually: ${snapshot.restoreCommand}`);
    return false;
  };

  const statusError = errorNotice ?? data?.directoryError ?? settings?.lastErrorMessage ?? null;
  const formKey = settings
    ? `${settings.updatedAt}:${settings.effectiveBackupDir}:${settings.isEnvOverride}`
    : 'loading';

  return (
    <section
      aria-labelledby="database-backups-heading"
      data-testid="database-backups-panel"
      className="rounded-[18px] border border-line bg-surface p-6 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-accent" aria-hidden="true" />
            <h2 id="database-backups-heading" className="display-type text-xl text-ink">
              Database Backups
            </h2>
          </div>
          <p className="text-xs text-muted">
            Crash-consistent, secret-scrubbed SQLite Backup Snapshots safe for local or cloud-synced
            folders. OAuth tokens and saved LLM API keys are always excluded.
          </p>
        </div>
        <span
          className={`text-xs font-semibold px-3 py-1 rounded-full num ${
            settings?.lastBackupAt ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-muted'
          }`}
        >
          {formatLastBackupSummary(settings)}
        </span>
      </div>

      {statusError && (
        <div
          role="alert"
          data-testid="backup-error-banner"
          className="rounded-xl border border-danger bg-danger-soft px-4 py-2.5 text-xs text-danger"
        >
          {statusError}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-ok bg-ok-soft px-4 py-2.5 text-xs text-ok"
        >
          {notice}
        </div>
      )}

      {settings ? (
        <>
          <BackupSettingsForm
            key={formKey}
            settings={settings}
            isSaving={updateMutation.isPending}
            isRunning={runMutation.isPending}
            onClearNotice={() => setNotice(null)}
            onValidationError={(msg) => setErrorNotice(msg)}
            onSave={async (patch) => {
              try {
                await updateMutation.mutateAsync(patch);
              } catch {
                // Handled by updateMutation.onError
              }
            }}
            onRunBackup={async () => {
              try {
                await runMutation.mutateAsync();
              } catch {
                // Handled by runMutation.onError
              }
            }}
          />

          <BackupSnapshotsList
            snapshots={data?.snapshots ?? []}
            isDeleting={deleteMutation.isPending}
            onCopyRestoreCommand={handleCopyRestoreCommand}
            onDeleteSnapshot={async (filename) => {
              try {
                await deleteMutation.mutateAsync(filename);
              } catch {
                // Handled by deleteMutation.onError
              }
            }}
          />
        </>
      ) : backupsQuery.isError ? (
        <p className="text-xs text-muted">
          Backup status is unavailable right now. Start <code>wb2-server</code> to manage snapshots.
        </p>
      ) : (
        <p className="text-xs text-muted">Loading backup settings…</p>
      )}
    </section>
  );
}
