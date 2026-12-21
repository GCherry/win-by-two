import {
  formatCalories,
  formatDistance,
  formatDuration,
  formatShortDateTime,
  formatVolume,
} from '@wb2/core/format';
import type {
  DedupOverride,
  UnifiedActivityRecord,
  UnifiedFeedItem,
  UnitSystem,
  UpsertDedupOverrideInput,
} from '@wb2/core/types';

export interface DedupControlDrawerProps {
  item: UnifiedFeedItem;
  units: UnitSystem;
  isMutating: boolean;
  errorMessage: string | null;
  onUpsertOverride: (input: UpsertDedupOverrideInput) => void;
  onResetOverride: (overrideId: string) => void;
}

function formatSourceLabel(record: UnifiedActivityRecord): string {
  const domain = record.kind === 'workout' ? 'Workout' : 'Activity';
  const source = record.source === 'fitbod' ? 'Fitbod' : 'Google Health';
  return `${domain} · ${source}`;
}

function formatKeyMetric(record: UnifiedActivityRecord, units: UnitSystem): string | null {
  if (record.source === 'fitbod' && record.totalVolumeKg !== null && record.totalVolumeKg > 0) {
    return formatVolume(record.totalVolumeKg, units);
  }
  if (record.distanceM !== null && record.distanceM > 0) {
    return formatDistance(record.distanceM, units);
  }
  if (record.caloriesKcal !== null && record.caloriesKcal > 0) {
    return formatCalories(record.caloriesKcal);
  }
  if (record.setsCount > 0) {
    return `${record.setsCount} ${record.setsCount === 1 ? 'set' : 'sets'}`;
  }
  return null;
}

function overrideMatchesPair(override: DedupOverride, idA: string, idB: string): boolean {
  return (
    (override.primaryRecordId === idA && override.secondaryRecordId === idB) ||
    (override.primaryRecordId === idB && override.secondaryRecordId === idA)
  );
}

function LinkedRecordCard({
  item,
  linked,
  units,
  activeOverride,
  isKeptBoth,
  isMutating,
  onUpsertOverride,
  onResetOverride,
}: {
  item: UnifiedFeedItem;
  linked: UnifiedActivityRecord;
  units: UnitSystem;
  activeOverride: DedupOverride | null;
  isKeptBoth: boolean;
  isMutating: boolean;
  onUpsertOverride: (input: UpsertDedupOverrideInput) => void;
  onResetOverride: (overrideId: string) => void;
}) {
  const isCrossSource = item.kind !== linked.kind;
  const keyMetric = formatKeyMetric(linked, units);
  const badgeClass =
    linked.source === 'fitbod'
      ? 'bg-accent text-accent-ink'
      : 'bg-accent-2-soft text-accent-2';

  const workoutId = item.kind === 'workout' ? item.id : linked.id;
  const activityId = item.kind === 'activity' ? item.id : linked.id;

  const preferFitbodActive = activeOverride?.action === 'prefer-fitbod';
  const preferGoogleActive = activeOverride?.action === 'prefer-google-health';
  const preferThisActive =
    activeOverride?.action === 'prefer-primary' && activeOverride.primaryRecordId === item.id;
  const preferLinkedActive =
    activeOverride?.action === 'prefer-primary' && activeOverride.primaryRecordId === linked.id;

  return (
    <div className="rounded-xl border border-line bg-bg p-3 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${badgeClass}`}>
              {formatSourceLabel(linked)}
            </span>
            {isKeptBoth && (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-ok-soft text-ok">
                Kept both
              </span>
            )}
          </div>
          <p className="text-xs font-bold text-ink">{linked.name}</p>
          <p className="text-[11px] text-muted num">
            {formatShortDateTime(linked.startedAt)} · {formatDuration(linked.durationSec)}
            {keyMetric ? ` · ${keyMetric}` : ''}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {isCrossSource ? (
          <>
            <button
              type="button"
              disabled={isMutating}
              aria-pressed={preferFitbodActive}
              onClick={() =>
                onUpsertOverride({
                  primaryRecordId: workoutId,
                  secondaryRecordId: activityId,
                  action: 'prefer-fitbod',
                })
              }
              className={`min-h-8 px-2.5 py-1 rounded-lg text-[11px] font-bold transition disabled:opacity-50 ${
                preferFitbodActive
                  ? 'bg-accent text-accent-ink'
                  : 'border border-line-strong bg-surface text-ink hover:bg-surface-2'
              }`}
            >
              Prefer Fitbod
            </button>
            <button
              type="button"
              disabled={isMutating}
              aria-pressed={preferGoogleActive}
              onClick={() =>
                onUpsertOverride({
                  primaryRecordId: workoutId,
                  secondaryRecordId: activityId,
                  action: 'prefer-google-health',
                })
              }
              className={`min-h-8 px-2.5 py-1 rounded-lg text-[11px] font-bold transition disabled:opacity-50 ${
                preferGoogleActive
                  ? 'bg-accent text-accent-ink'
                  : 'border border-line-strong bg-surface text-ink hover:bg-surface-2'
              }`}
            >
              Prefer Google Health
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={isMutating}
              aria-pressed={preferThisActive}
              onClick={() =>
                onUpsertOverride({
                  primaryRecordId: item.id,
                  secondaryRecordId: linked.id,
                  action: 'prefer-primary',
                })
              }
              className={`min-h-8 px-2.5 py-1 rounded-lg text-[11px] font-bold transition disabled:opacity-50 ${
                preferThisActive
                  ? 'bg-accent text-accent-ink'
                  : 'border border-line-strong bg-surface text-ink hover:bg-surface-2'
              }`}
            >
              Prefer this record
            </button>
            <button
              type="button"
              disabled={isMutating}
              aria-pressed={preferLinkedActive}
              onClick={() =>
                onUpsertOverride({
                  primaryRecordId: linked.id,
                  secondaryRecordId: item.id,
                  action: 'prefer-primary',
                })
              }
              className={`min-h-8 px-2.5 py-1 rounded-lg text-[11px] font-bold transition disabled:opacity-50 ${
                preferLinkedActive
                  ? 'bg-accent text-accent-ink'
                  : 'border border-line-strong bg-surface text-ink hover:bg-surface-2'
              }`}
            >
              Prefer linked record
            </button>
          </>
        )}

        {!isKeptBoth && (
          <button
            type="button"
            disabled={isMutating}
            onClick={() =>
              onUpsertOverride({
                primaryRecordId: isCrossSource ? workoutId : item.id,
                secondaryRecordId: isCrossSource ? activityId : linked.id,
                action: 'keep-both',
              })
            }
            className="min-h-8 px-2.5 py-1 rounded-lg border border-line-strong bg-surface text-ink text-[11px] font-semibold transition hover:bg-surface-2 disabled:opacity-50"
          >
            Keep both
          </button>
        )}

        {activeOverride && (
          <button
            type="button"
            disabled={isMutating}
            onClick={() => onResetOverride(activeOverride.id)}
            className="min-h-8 px-2.5 py-1 rounded-lg border border-line bg-surface-2 text-muted text-[11px] font-semibold transition hover:text-ink disabled:opacity-50"
          >
            Reset to default
          </button>
        )}
      </div>
    </div>
  );
}

export function DedupControlDrawer({
  item,
  units,
  isMutating,
  errorMessage,
  onUpsertOverride,
  onResetOverride,
}: DedupControlDrawerProps) {
  const keptBothLinks = item.keptBothLinks ?? [];
  const activeOverride = item.activeOverride;
  const matchedActiveOverride =
    activeOverride !== null &&
    item.linkedDuplicates.some((linked) => overrideMatchesPair(activeOverride, item.id, linked.id));

  return (
    <div
      className="mt-3 pt-3 border-t border-line space-y-2.5"
      aria-label={`Deduplication controls for ${item.name}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-muted">
          {item.linkedDuplicates.length > 0
            ? 'Overlapping record(s) linked to this entry:'
            : 'Separated record(s) currently kept alongside this entry:'}
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-line bg-danger-soft px-3 py-2 text-xs text-ink"
        >
          {errorMessage}
        </div>
      )}

      {item.linkedDuplicates.length > 0 && (
        <div className="space-y-2">
          {item.linkedDuplicates.map((linked) => {
            const pairOverride =
              activeOverride && overrideMatchesPair(activeOverride, item.id, linked.id)
                ? activeOverride
                : null;
            return (
              <LinkedRecordCard
                key={linked.id}
                item={item}
                linked={linked}
                units={units}
                activeOverride={pairOverride}
                isKeptBoth={false}
                isMutating={isMutating}
                onUpsertOverride={onUpsertOverride}
                onResetOverride={onResetOverride}
              />
            );
          })}
        </div>
      )}

      {keptBothLinks.length > 0 && (
        <div className="space-y-2">
          {item.linkedDuplicates.length > 0 && (
            <p className="text-[11px] font-semibold text-muted">
              Separated pair(s) kept alongside this entry:
            </p>
          )}
          {keptBothLinks.map((link) => (
            <LinkedRecordCard
              key={link.override.id}
              item={item}
              linked={link.linkedRecord}
              units={units}
              activeOverride={link.override}
              isKeptBoth={true}
              isMutating={isMutating}
              onUpsertOverride={onUpsertOverride}
              onResetOverride={onResetOverride}
            />
          ))}
        </div>
      )}

      {activeOverride && !matchedActiveOverride && (
        <div>
          <button
            type="button"
            disabled={isMutating}
            onClick={() => onResetOverride(activeOverride.id)}
            className="min-h-8 px-2.5 py-1 rounded-lg border border-line bg-surface-2 text-muted text-[11px] font-semibold transition hover:text-ink disabled:opacity-50"
          >
            Reset to default
          </button>
        </div>
      )}
    </div>
  );
}
