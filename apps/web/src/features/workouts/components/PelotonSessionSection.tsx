import { shapePelotonHrZones } from '@wb2/core/domain';
import {
  formatDuration,
  formatPaceFromMps,
  formatPelotonDisciplineLabel,
  formatPowerWatts,
  formatRowSplitFromMps,
  formatSpeedFromMps,
  formatWorkKj,
} from '@wb2/core/format';
import type { PelotonSessionDetail, UnitSystem } from '@wb2/core/types';
import { Award, Trophy } from 'lucide-react';
import { PelotonPerformanceChart } from './PelotonPerformanceChart.js';

export interface PelotonSessionSectionProps {
  peloton: PelotonSessionDetail;
  units: UnitSystem;
}

const ZONE_BAR_CLASSES: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'bg-surface-2',
  2: 'bg-ok-soft',
  3: 'bg-accent-soft',
  4: 'bg-accent',
  5: 'bg-danger',
};

export function PelotonSessionSection({ peloton, units }: PelotonSessionSectionProps) {
  const tiles: Array<{ label: string; value: string }> = [];
  if (peloton.totalOutputKj !== null && peloton.totalOutputKj > 0) {
    tiles.push({ label: 'Total Output', value: formatWorkKj(peloton.totalOutputKj) });
  }
  if (peloton.avgOutputWatts !== null) {
    tiles.push({ label: 'Avg Output', value: formatPowerWatts(peloton.avgOutputWatts) });
  }
  if (peloton.maxOutputWatts !== null) {
    tiles.push({ label: 'Max Output', value: formatPowerWatts(peloton.maxOutputWatts) });
  }
  if (peloton.avgCadenceRpm !== null) {
    tiles.push({ label: 'Avg Cadence', value: `${Math.round(peloton.avgCadenceRpm)} rpm` });
  }
  if (peloton.avgResistancePct !== null) {
    tiles.push({ label: 'Avg Resistance', value: `${Math.round(peloton.avgResistancePct)}%` });
  }
  const disc = peloton.discipline.trim().toLowerCase();
  if (disc === 'caesar' || disc === 'caesar_bootcamp' || disc === 'rowing') {
    const split =
      peloton.avgSpeedMps !== null ? formatRowSplitFromMps(peloton.avgSpeedMps) : null;
    if (split) tiles.push({ label: 'Avg Split', value: split });
    if (peloton.avgStrokeRateSpm !== null) {
      tiles.push({
        label: 'Stroke Rate',
        value: `${Math.round(peloton.avgStrokeRateSpm)} spm`,
      });
    }
  } else if (disc === 'running' || disc === 'walking' || disc === 'tread_bootcamp') {
    const pace =
      peloton.avgSpeedMps !== null ? formatPaceFromMps(peloton.avgSpeedMps, units) : null;
    if (pace) tiles.push({ label: 'Avg Pace', value: pace });
    if (peloton.avgInclinePct !== null) {
      tiles.push({ label: 'Avg Incline', value: `${peloton.avgInclinePct.toFixed(1)}%` });
    }
  } else if (peloton.avgSpeedMps !== null && peloton.avgSpeedMps > 0) {
    tiles.push({ label: 'Avg Speed', value: formatSpeedFromMps(peloton.avgSpeedMps, units) });
  }
  if (peloton.striveScore !== null) {
    tiles.push({ label: 'Strive Score', value: peloton.striveScore.toFixed(1) });
  }
  if (peloton.ftpWatts !== null) {
    tiles.push({ label: 'FTP', value: formatPowerWatts(peloton.ftpWatts) });
  }
  if (peloton.leaderboardRank !== null) {
    const rankText =
      peloton.totalLeaderboardUsers !== null
        ? `#${peloton.leaderboardRank.toLocaleString('en-US')} / ${peloton.totalLeaderboardUsers.toLocaleString('en-US')}`
        : `#${peloton.leaderboardRank.toLocaleString('en-US')}`;
    tiles.push({ label: 'Leaderboard', value: rankText });
  }
  if (peloton.difficultyRating !== null) {
    tiles.push({ label: 'Difficulty', value: peloton.difficultyRating.toFixed(1) });
  }

  const hrZones = shapePelotonHrZones(peloton.hrZonesSec);

  return (
    <section
      aria-label="Peloton session details"
      data-testid="peloton-session-section"
      className="rounded-xl border border-line bg-bg p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent-soft text-accent">
              Peloton · {formatPelotonDisciplineLabel(peloton.discipline)}
            </span>
            {peloton.isTotalWorkPr && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2">
                <Trophy className="w-2.5 h-2.5" aria-hidden="true" />
                <span>Output PR</span>
              </span>
            )}
          </div>
          <h4 className="text-xs font-bold text-ink truncate">{peloton.displayTitle}</h4>
        </div>
      </div>

      {tiles.length > 0 && (
        <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-lg bg-surface-2 px-2.5 py-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                {tile.label}
              </dt>
              <dd className="text-xs font-extrabold text-ink num mt-0.5">{tile.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {hrZones && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-ink">Heart Rate Zones</span>
            <span className="text-muted num">{formatDuration(hrZones.totalSec)} total</span>
          </div>
          <div
            className="flex h-3 w-full overflow-hidden rounded-full border border-line"
            role="img"
            aria-label={`Heart rate zones: ${hrZones.zones.map((z) => `${z.label} ${z.pct}%`).join(', ')}`}
          >
            {hrZones.zones.map((zone) =>
              zone.pct > 0 ? (
                <div
                  key={zone.zone}
                  className={ZONE_BAR_CLASSES[zone.zone]}
                  style={{ width: `${zone.pct}%` }}
                />
              ) : null,
            )}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted num">
            {hrZones.zones.map((zone) => (
              <span key={zone.zone} className="inline-flex items-center gap-1">
                <span
                  className={`h-2 w-2 rounded-full border border-line ${ZONE_BAR_CLASSES[zone.zone]}`}
                  aria-hidden="true"
                />
                <span>
                  {zone.label}: {Math.round(zone.pct)}%
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {peloton.performanceSeries && (
        <PelotonPerformanceChart
          series={peloton.performanceSeries}
          discipline={peloton.discipline}
          units={units}
        />
      )}

      {peloton.achievements.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {peloton.achievements.map((ach) => (
            <span
              key={ach.id}
              className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border border-line bg-surface text-ink"
            >
              <Award className="w-2.5 h-2.5 text-accent-2" aria-hidden="true" />
              <span>{ach.name}</span>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
