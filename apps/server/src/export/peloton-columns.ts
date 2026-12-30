import { formatPelotonDisciplineLabel } from '@wb2/core/format';
import type { PelotonEnrichmentSummary } from '@wb2/core/types';
import type { ExportActivityRow } from './data-types.js';
import { finiteOrNull, roundOrNull, sanitizeSpreadsheetText } from './validation.js';

export const PELOTON_ACTIVITY_COLUMNS = [
  { header: 'Class Title', key: 'pelotonClassTitle' },
  { header: 'Instructor', key: 'pelotonInstructor' },
  { header: 'Discipline', key: 'pelotonDiscipline' },
  { header: 'Total Output (kJ)', key: 'pelotonTotalOutputKj' },
  { header: 'Output PR', key: 'pelotonIsTotalWorkPr' },
  { header: 'Avg Output (W)', key: 'pelotonAvgOutputWatts' },
  { header: 'Avg Cadence (rpm)', key: 'pelotonAvgCadenceRpm' },
  { header: 'Avg Resistance (%)', key: 'pelotonAvgResistancePct' },
  { header: 'Strive Score', key: 'pelotonStriveScore' },
  { header: 'FTP (W)', key: 'pelotonFtpWatts' },
  { header: 'Leaderboard Rank', key: 'pelotonLeaderboardRank' },
] as const;

export function toPelotonExportFields(
  summary: PelotonEnrichmentSummary,
): Partial<ExportActivityRow> {
  return {
    pelotonClassTitle: summary.classTitle,
    pelotonInstructor: summary.instructorName,
    pelotonDiscipline: formatPelotonDisciplineLabel(summary.discipline),
    pelotonTotalOutputKj: summary.totalOutputKj,
    pelotonIsTotalWorkPr: summary.isTotalWorkPr,
    pelotonAvgOutputWatts: summary.avgOutputWatts,
    pelotonAvgCadenceRpm: summary.avgCadenceRpm,
    pelotonAvgResistancePct: summary.avgResistancePct,
    pelotonStriveScore: summary.striveScore,
    pelotonFtpWatts: summary.ftpWatts,
    pelotonLeaderboardRank: summary.leaderboardRank,
  };
}

export function formatPelotonActivityCells(a: ExportActivityRow): Record<string, unknown> {
  return {
    pelotonClassTitle: sanitizeSpreadsheetText(a.pelotonClassTitle ?? null),
    pelotonInstructor: sanitizeSpreadsheetText(a.pelotonInstructor ?? null),
    pelotonDiscipline: sanitizeSpreadsheetText(a.pelotonDiscipline ?? null),
    pelotonTotalOutputKj: roundOrNull(a.pelotonTotalOutputKj ?? null, 1),
    pelotonIsTotalWorkPr:
      a.pelotonIsTotalWorkPr === true ? 'Yes' : a.pelotonIsTotalWorkPr === false ? 'No' : null,
    pelotonAvgOutputWatts: roundOrNull(a.pelotonAvgOutputWatts ?? null, 0),
    pelotonAvgCadenceRpm: roundOrNull(a.pelotonAvgCadenceRpm ?? null, 0),
    pelotonAvgResistancePct: roundOrNull(a.pelotonAvgResistancePct ?? null, 0),
    pelotonStriveScore: roundOrNull(a.pelotonStriveScore ?? null, 1),
    pelotonFtpWatts: roundOrNull(a.pelotonFtpWatts ?? null, 0),
    pelotonLeaderboardRank: finiteOrNull(a.pelotonLeaderboardRank ?? null),
  };
}
