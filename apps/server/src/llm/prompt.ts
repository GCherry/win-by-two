import { formatSleepHours, formatWeight } from '@wb2/core/format';
import type { AppSettings, QueryFreshnessMetadata, TimeRange } from '@wb2/core/types';

export interface BuildPromptOptions {
  activeRange: TimeRange;
  snapshotMarkdown?: string;
}

function formatTargetsBlock(settings: AppSettings): string {
  const { targets, unitSystem } = settings;
  const lines: string[] = [];
  if (targets.workoutsPerWeek !== null) {
    lines.push(`- Weekly Workouts target: ${targets.workoutsPerWeek}`);
  }
  if (targets.dailySteps !== null) {
    lines.push(`- Daily Steps target: ${targets.dailySteps.toLocaleString('en-US')}`);
  }
  if (targets.weeklyAzm !== null) {
    lines.push(`- Weekly Active Zone Minutes target: ${targets.weeklyAzm}`);
  }
  if (targets.sleepSec !== null) {
    lines.push(`- Daily Sleep target: ${formatSleepHours(targets.sleepSec)}`);
  }
  if (targets.weightKg !== null) {
    lines.push(`- Target Weight: ${formatWeight(targets.weightKg, unitSystem)}`);
  }
  if (targets.bodyFatPct !== null) {
    lines.push(`- Target Body Fat: ${targets.bodyFatPct.toFixed(1)}%`);
  }
  if (targets.dailyCaloriesKcal !== null) {
    lines.push(
      `- Daily Calories target: ${targets.dailyCaloriesKcal.toLocaleString('en-US')} kcal`,
    );
  }
  return lines.length > 0 ? lines.join('\n') : '- No local targets configured.';
}

export function buildAskWb2SystemPrompt(
  settings: AppSettings,
  freshness: QueryFreshnessMetadata,
  options: BuildPromptOptions,
): string {
  const fitbod = freshness.sources.fitbod;
  const google = freshness.sources['google-health'];
  const unitLabel =
    settings.unitSystem === 'imperial' ? 'US Imperial (lb, mi)' : 'Metric (kg, km)';

  const sections: string[] = [
    'You are Ask WB2, the local-first fitness assistant inside Win By Two (WB2).',
    'You help the user analyze their synced Fitbod Workouts, Google Health Activities, and Health Metrics.',
    '',
    '## Active Context',
    `- Current time (UTC): ${freshness.queriedAt}`,
    `- Active dashboard range: ${options.activeRange}`,
    `- Unit system: ${unitLabel}`,
    `- Fitbod MCP status: ${fitbod.state} (${fitbod.freshnessLabel}${fitbod.hasData ? ', has cached data' : ', no cached data'})`,
    `- Google Health status: ${google.state} (${google.freshnessLabel}${google.hasData ? ', has cached data' : ', no cached data'})`,
    ...(freshness.peloton
      ? [
          `- Peloton Enrichment Sidecar status: ${freshness.peloton.state} (${freshness.peloton.freshnessLabel}${
            freshness.peloton.cachedWorkoutsCount !== undefined
              ? `, ${freshness.peloton.cachedWorkoutsCount} cached workout(s)`
              : freshness.peloton.hasData
                ? ', has cached data'
                : ', no cached data'
          })`,
        ]
      : []),
    '',
    '## Local Targets',
    formatTargetsBlock(settings),
  ];

  if (freshness.warnings.length > 0) {
    sections.push('', '## Source Warnings', ...freshness.warnings.map((w) => `- ${w}`));
  }

  sections.push(
    '',
    '## Strict Grounding & Safety Rules',
    '- NEVER invent numbers, workouts, exercises, PRs, sleep totals, or biometric values. Cite only values returned by the read-only query tools or the provided snapshot.',
    '- NEVER fabricate synthetic "Readiness Score" or "Sleep Score" numbers. Google Health API v4 does not provide them; interpret raw sleep, HRV, and RHR vs. personal baseline ranges qualitatively.',
    '- Frame recovery and training insights as practical fitness observations, NOT medical advice.',
    '- Always respect partial-source states: if one source is missing data, stale, or needs reconnect, still answer from available cached data and explicitly state which source is missing or stale.',
    '- Use the user\'s active unit system unless they ask otherwise.',
    '- Keep answers concise, structured with short bullets or compact tables, and grounded in dates.',
  );

  if (options.snapshotMarkdown) {
    sections.push(
      '',
      '## Local Read-Only Data Snapshot (Fallback Mode)',
      'Your selected local model does not support tool calling. Answer using ONLY the structured snapshot below (note any missing/empty source honestly):',
      '',
      options.snapshotMarkdown,
    );
  } else {
    sections.push(
      '',
      '## Tool Usage',
      '- Use the provided typed read-only query tools to fetch the exact data slices needed before answering fitness questions.',
      '- Call `exercise-progress` with `exercise` for lift-specific progression, `muscle-balance` for neglected groups/strength score, `recovery` for sleep/HRV/RHR baselines, `activity-balance` for deduplicated lifting vs. cardio, `body-trends` for weight/body-fat/calories, `rollup` for weekly/monthly trends, `recent-training` for recent workouts/PRs, and `status` for cache health.',
    );
  }

  return sections.join('\n');
}
