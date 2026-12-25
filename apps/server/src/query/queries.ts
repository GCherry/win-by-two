import type { QueryEnvelope, QueryName } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  QUERY_CATALOG,
  QUERY_NAMES,
  type ActivityBalanceQueryParams,
  type BaseQueryParams,
  type BodyTrendsQueryParams,
  type CacheStatusQueryParams,
  type MuscleBalanceQueryParams,
  type QueryCatalogEntry,
  type RecentTrainingQueryParams,
  type RecoveryQueryParams,
  type RollupQueryParams,
} from './shared.js';
import { queryMuscleBalance, queryRecentTraining } from './training.js';
import { queryActivityBalance, queryRecovery } from './health.js';
import { queryBodyTrends, queryCacheStatus, queryRollup } from './trends-rollup.js';
import { queryExerciseProgress, type ExerciseProgressQueryParams } from './exercise-progress.js';

export {
  QUERY_CATALOG,
  QUERY_NAMES,
  queryActivityBalance,
  queryBodyTrends,
  queryCacheStatus,
  queryExerciseProgress,
  queryMuscleBalance,
  queryRecentTraining,
  queryRecovery,
  queryRollup,
  type ActivityBalanceQueryParams,
  type BaseQueryParams,
  type BodyTrendsQueryParams,
  type CacheStatusQueryParams,
  type ExerciseProgressQueryParams,
  type MuscleBalanceQueryParams,
  type QueryCatalogEntry,
  type RecentTrainingQueryParams,
  type RecoveryQueryParams,
  type RollupQueryParams,
};

export function runNamedQuery(
  db: Wb2Database,
  name: QueryName,
  params?: Record<string, unknown> & BaseQueryParams,
): QueryEnvelope<unknown> {
  switch (name) {
    case 'recent-training':
      return queryRecentTraining(db, params as RecentTrainingQueryParams);
    case 'muscle-balance':
      return queryMuscleBalance(db, params as MuscleBalanceQueryParams);
    case 'exercise-progress':
      return queryExerciseProgress(db, params as ExerciseProgressQueryParams);
    case 'recovery':
      return queryRecovery(db, params as RecoveryQueryParams);
    case 'activity-balance':
      return queryActivityBalance(db, params as ActivityBalanceQueryParams);
    case 'body-trends':
      return queryBodyTrends(db, params as BodyTrendsQueryParams);
    case 'rollup':
      return queryRollup(db, params as RollupQueryParams);
    case 'status':
      return queryCacheStatus(db, params as CacheStatusQueryParams);
  }
}
