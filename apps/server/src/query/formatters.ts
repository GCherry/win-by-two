import type {
  ActivityBalanceQueryData,
  BodyTrendsQueryData,
  CacheStatusQueryData,
  ExerciseProgressQueryData,
  MuscleBalanceQueryData,
  QueryEnvelope,
  RecentTrainingQueryData,
  RecoveryQueryData,
  RollupQueryData,
} from '@wb2/core/types';

function formatFreshnessHeader(envelope: QueryEnvelope<unknown>): string[] {
  const { freshness } = envelope;
  const fitbod = freshness.sources.fitbod;
  const google = freshness.sources['google-health'];
  const lines: string[] = [
    `## WB2 Query: \`${envelope.query}\``,
    '',
    `- **Queried at:** ${freshness.queriedAt}`,
    `- **Units:** ${freshness.unitSystem}`,
    `- **Fitbod:** ${fitbod.state} (${fitbod.freshnessLabel}${fitbod.hasData ? '' : ', no cached data'})`,
    `- **Google Health:** ${google.state} (${google.freshnessLabel}${google.hasData ? '' : ', no cached data'})`,
  ];
  if (freshness.peloton) {
    const countPart =
      freshness.peloton.cachedWorkoutsCount !== undefined
        ? `, ${freshness.peloton.cachedWorkoutsCount} cached workout(s)`
        : freshness.peloton.hasData
          ? ', has cached data'
          : ', no cached data';
    lines.push(
      `- **Peloton:** ${freshness.peloton.state} (${freshness.peloton.freshnessLabel}${countPart})`,
    );
  }

  if (freshness.warnings.length > 0) {
    lines.push('', '### Freshness Warnings');
    for (const warning of freshness.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  return lines;
}

export function formatQueryResultMarkdown(envelope: QueryEnvelope<unknown>): string {
  const lines = formatFreshnessHeader(envelope);
  lines.push('');

  switch (envelope.query) {
    case 'recent-training': {
      const data = envelope.data as RecentTrainingQueryData;
      lines.push(
        `### Recent Training (${data.window.range})`,
        `- **Workouts:** ${data.workoutCount} (${data.hiddenDuplicates} duplicate(s) hidden)`,
        `- **Total Duration:** ${data.totalDurationLabel}`,
        `- **Total Volume:** ${data.totalVolumeLabel}`,
      );
      if (data.pelotonSessionsCount && data.pelotonSessionsCount > 0) {
        const outputSuffix =
          data.pelotonTotalOutputKj !== null && data.pelotonTotalOutputKj !== undefined
            ? `, ${data.pelotonTotalOutputKj.toLocaleString('en-US')} kJ`
            : '';
        lines.push(`- **Peloton Enriched Sessions:** ${data.pelotonSessionsCount}${outputSuffix}`);
      }
      if (data.workouts.length > 0) {
        lines.push('', '| Date | Muscles | Sets | Duration | Volume |', '|---|---|---:|---:|---:|');
        for (const w of data.workouts) {
          lines.push(
            `| ${w.startedAt.slice(0, 10)} | ${w.muscleGroups.join(', ') || 'Workout'} | ${w.setsCount} | ${w.durationLabel} | ${w.totalVolumeLabel} |`,
          );
        }
      }
      if (data.personalRecords.length > 0) {
        lines.push('', '#### Personal Records');
        for (const pr of data.personalRecords) {
          lines.push(
            `- **${pr.exerciseName}** (${pr.metricType}): ${pr.formattedValue} on ${pr.achievedAt.slice(0, 10)}`,
          );
        }
      }
      break;
    }

    case 'muscle-balance': {
      const data = envelope.data as MuscleBalanceQueryData;
      lines.push(
        `### Muscle Balance (${data.windowKey}, source: ${data.source})`,
      );
      if (data.strengthScore) {
        lines.push(
          `- **Strength Score:** ${data.strengthScore.overallScore} (captured ${data.strengthScore.capturedAt.slice(0, 10)})`,
        );
      }
      if (data.neglectedMuscles.length > 0) {
        lines.push(
          `- **Neglected Muscles:** ${data.neglectedMuscles.map((m) => `${m.muscleGroup} (${m.percentage}%)`).join(', ')}`,
        );
      }
      if (data.muscles.length > 0) {
        lines.push('', '| Muscle Group | Sets | Volume (kg) | Share | Neglected |', '|---|---:|---:|---:|---|');
        for (const m of data.muscles) {
          lines.push(
            `| ${m.muscleGroup} | ${m.setsCount} | ${m.volumeKg} | ${m.percentage}% | ${m.neglected ? 'yes' : 'no'} |`,
          );
        }
      }
      break;
    }

    case 'exercise-progress': {
      const data = envelope.data as ExerciseProgressQueryData;
      lines.push(
        `### Exercise Progress: ${data.exerciseQuery || '(unspecified)'} (${data.window.range})`,
        `- **Matched:** ${data.matchedExercises.join(', ') || 'none'}`,
        `- **Sessions:** ${data.sessionsCount}`,
        `- **Best Weight:** ${data.bestWeightLabel ?? 'n/a'}`,
        `- **Best Est. 1RM (Epley):** ${data.bestEstimated1RmLabel ?? 'n/a'}`,
        `- **Total Volume:** ${data.totalVolumeLabel}`,
      );
      if (data.sessions.length > 0) {
        lines.push('', '| Date | Exercise | Sets | Reps | Max Weight | Est. 1RM | Volume |', '|---|---|---:|---:|---:|---:|---:|');
        for (const s of data.sessions) {
          lines.push(
            `| ${s.date} | ${s.exerciseName} | ${s.setsCount} | ${s.totalReps} | ${s.maxWeightLabel ?? 'n/a'} | ${s.estimated1RmLabel ?? 'n/a'} | ${s.totalVolumeLabel} |`,
          );
        }
      } else if (data.availableExercises.length > 0) {
        lines.push(`- **Available exercises (sample):** ${data.availableExercises.slice(0, 12).join(', ')}`);
      }
      if (data.personalRecords.length > 0) {
        lines.push('', '#### Personal Records');
        for (const pr of data.personalRecords) {
          lines.push(`- **${pr.exerciseName}** (${pr.metricType}): ${pr.formattedValue} on ${pr.achievedAt.slice(0, 10)}`);
        }
      }
      break;
    }

    case 'recovery': {
      const data = envelope.data as RecoveryQueryData;
      lines.push(
        `### Recovery (${data.window.range}, baseline: ${data.baselineDays}d)`,
        `- **Sleep:** ${data.sleep.avgDurationLabel ?? 'n/a'} avg across ${data.sleep.nightsCount} night(s) (target: ${data.sleep.targetLabel ?? 'none'})`,
        `- **HRV:** ${data.hrv.avg ?? 'n/a'} ms avg (latest: ${data.hrv.latest ?? 'n/a'} ms, range: ${data.hrv.baseline.min ?? 'n/a'}–${data.hrv.baseline.max ?? 'n/a'} ms, status: ${data.hrv.baseline.status})`,
        `- **RHR:** ${data.rhr.avg ?? 'n/a'} bpm avg (latest: ${data.rhr.latest ?? 'n/a'} bpm, range: ${data.rhr.baseline.min ?? 'n/a'}–${data.rhr.baseline.max ?? 'n/a'} bpm, status: ${data.rhr.baseline.status})`,
      );
      break;
    }

    case 'activity-balance': {
      const data = envelope.data as ActivityBalanceQueryData;
      lines.push(
        `### Workout vs. Activity Balance (${data.window.range})`,
        `- **Fitbod Workouts:** ${data.fitbodWorkoutsCount} (${data.fitbodDurationLabel}, ${data.fitbodVolumeLabel})`,
        `- **Google Health Activities:** ${data.googleActivitiesCount} (${data.googleDurationLabel}, ${data.googleDistanceLabel}, ${data.googleCaloriesKcal} kcal)`,
        `- **Deduplication:** ${data.dedup.totalDeduplicated} shown / ${data.dedup.totalRaw} raw (${data.dedup.hiddenDuplicates} hidden)`,
        `- **Daily Steps:** ${data.dailyActivity.avgDailySteps ?? 'n/a'} avg (${data.dailyActivity.daysCount} day(s), target: ${data.dailyActivity.stepsTargetDaily ?? 'none'})`,
        `- **Active Zone Minutes:** ${data.dailyActivity.totalAzm} total (weekly target: ${data.dailyActivity.azmTargetWeekly ?? 'none'})`,
      );
      if (
        (data.pelotonEnrichedCount ?? 0) > 0 ||
        (data.pelotonStandaloneCount ?? 0) > 0
      ) {
        const outputSuffix =
          data.pelotonTotalOutputKj !== null && data.pelotonTotalOutputKj !== undefined
            ? `, ${data.pelotonTotalOutputKj.toLocaleString('en-US')} kJ`
            : '';
        lines.push(
          `- **Peloton Sidecar:** ${data.pelotonEnrichedCount ?? 0} enriched, ${data.pelotonStandaloneCount ?? 0} standalone${outputSuffix}`,
        );
      }
      break;
    }

    case 'body-trends': {
      const data = envelope.data as BodyTrendsQueryData;
      lines.push(
        `### Body & Calorie Trends (${data.window.range})`,
        `- **Weight:** ${data.weight.latestLabel ?? 'n/a'} (delta: ${data.weight.delta ?? 'n/a'} kg, target: ${data.weight.targetLabel ?? 'none'})`,
        `- **Body Fat:** ${data.bodyFatPct.latestLabel ?? 'n/a'} (delta: ${data.bodyFatPct.delta ?? 'n/a'}%, target: ${data.bodyFatPct.targetLabel ?? 'none'})`,
        `- **Daily Calories:** ${data.dailyCaloriesKcal.latestLabel ?? 'n/a'} (avg: ${data.dailyCaloriesKcal.avg ?? 'n/a'} kcal, target: ${data.dailyCaloriesKcal.targetLabel ?? 'none'})`,
      );
      break;
    }

    case 'rollup': {
      const data = envelope.data as RollupQueryData;
      lines.push(`### ${data.period === 'monthly' ? 'Monthly' : 'Weekly'} Rollup (${data.window.range})`);
      if (data.buckets.length === 0) {
        lines.push('- No records in this window.');
      } else {
        lines.push(
          '',
          '| Period | Workouts | Volume | Activities | Avg Steps | Avg Sleep | Avg HRV | Latest Weight |',
          '|---|---:|---:|---:|---:|---:|---:|---:|',
        );
        for (const b of data.buckets) {
          lines.push(
            `| ${b.periodKey} | ${b.workoutsCount} | ${b.workoutVolumeLabel} | ${b.activitiesCount} | ${b.avgDailySteps ?? 'n/a'} | ${b.avgSleepLabel ?? 'n/a'} | ${b.avgHrvMs ?? 'n/a'} | ${b.latestWeightLabel ?? 'n/a'} |`,
          );
        }
      }
      break;
    }

    case 'status': {
      const data = envelope.data as CacheStatusQueryData;
      lines.push(
        '### Cache & Settings Status',
        `- **Default Range:** ${data.defaultTimeRange}`,
        `- **Workouts:** ${data.tableCounts.workouts} (${data.tableCounts.workoutSets} sets, ${data.tableCounts.personalRecords} PRs)`,
        `- **Daily Health Metrics:** ${data.tableCounts.dailyHealthMetrics}`,
        `- **Sleep Sessions:** ${data.tableCounts.sleepSessions}`,
        `- **Activities:** ${data.tableCounts.activities}`,
        `- **Body Measurements:** ${data.tableCounts.bodyMeasurements}`,
      );
      if ((data.tableCounts.pelotonWorkouts ?? 0) > 0 || envelope.freshness.peloton) {
        lines.push(`- **Peloton Cached Workouts:** ${data.tableCounts.pelotonWorkouts ?? 0}`);
      }
      break;
    }
  }

  return lines.join('\n');
}
