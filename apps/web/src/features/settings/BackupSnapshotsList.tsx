import { formatBytes } from '@wb2/core/format';
import type { BackupSnapshotInfo } from '@wb2/core/types';
import { Check, Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';

function formatTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) {
    return iso;
  }
  return new Date(parsed).toLocaleString();
}

export interface BackupSnapshotsListProps {
  snapshots: readonly BackupSnapshotInfo[];
  isDeleting: boolean;
  onCopyRestoreCommand: (snapshot: BackupSnapshotInfo) => Promise<boolean> | boolean;
  onDeleteSnapshot: (filename: string) => Promise<void>;
}

export function BackupSnapshotsList({
  snapshots,
  isDeleting,
  onCopyRestoreCommand,
  onDeleteSnapshot,
}: BackupSnapshotsListProps) {
  const [armedFilename, setArmedFilename] = useState<string | null>(null);
  const [copiedFilename, setCopiedFilename] = useState<string | null>(null);

  const handleCopy = async (snapshot: BackupSnapshotInfo) => {
    const copied = await onCopyRestoreCommand(snapshot);
    setCopiedFilename((prev) => {
      if (copied) return snapshot.filename;
      return prev === snapshot.filename ? null : prev;
    });
  };

  const handleConfirmDelete = async (filename: string) => {
    await onDeleteSnapshot(filename);
    setArmedFilename((prev) => (prev === filename ? null : prev));
  };

  return (
    <div className="space-y-3 pt-2 border-t border-line">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
          Snapshots ({snapshots.length})
        </h3>
        <p className="text-xs text-muted">
          Restore runs offline via <code>wb2 restore</code> after stopping <code>wb2-server</code>.
        </p>
      </div>

      {snapshots.length === 0 ? (
        <p className="text-xs text-muted rounded-xl border border-line bg-bg px-4 py-3">
          No Backup Snapshots yet. Click <strong>Backup Now</strong> or run a sync to create one.
        </p>
      ) : (
        <ul className="space-y-2" aria-label="Backup snapshots list">
          {snapshots.map((snapshot) => {
            const isArmed = armedFilename === snapshot.filename;
            const isCopied = copiedFilename === snapshot.filename;
            return (
              <li
                key={snapshot.filename}
                data-testid="backup-snapshot-row"
                className="rounded-xl border border-line bg-bg p-3.5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-ink break-all">
                      {snapshot.filename}
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        snapshot.kind === 'pre-restore'
                          ? 'bg-accent-2-soft text-accent-2'
                          : 'bg-surface-2 text-ink'
                      }`}
                    >
                      {snapshot.kind === 'pre-restore' ? 'Pre-restore' : 'Backup'}
                    </span>
                  </div>
                  <div className="text-xs text-muted num">
                    {formatTimestamp(snapshot.createdAt)} · {formatBytes(snapshot.sizeBytes)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-label={`Copy restore command for ${snapshot.filename}`}
                    onClick={() => {
                      void handleCopy(snapshot);
                    }}
                    className="min-h-8 px-3 py-1.5 rounded-lg border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-surface-2 transition"
                  >
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-ok" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{isCopied ? 'Copied' : 'Copy Restore Command'}</span>
                  </button>

                  {isArmed ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isDeleting}
                        aria-label={`Confirm delete ${snapshot.filename}`}
                        onClick={() => {
                          void handleConfirmDelete(snapshot.filename);
                        }}
                        className="min-h-8 px-3 py-1.5 rounded-lg bg-danger text-invert-ink text-xs font-bold inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-50 transition"
                      >
                        {isDeleting ? 'Deleting…' : 'Confirm delete'}
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        aria-label={`Cancel delete ${snapshot.filename}`}
                        onClick={() => setArmedFilename(null)}
                        className="min-h-8 px-2.5 py-1.5 rounded-lg border border-line-strong bg-surface text-muted hover:text-ink text-xs font-medium disabled:opacity-50 transition"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isDeleting}
                      aria-label={`Delete snapshot ${snapshot.filename}`}
                      onClick={() => setArmedFilename(snapshot.filename)}
                      className="min-h-8 px-2.5 py-1.5 rounded-lg border border-line-strong bg-surface text-muted hover:text-danger hover:border-danger text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
