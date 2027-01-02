# Win By Two

Win By Two is a local-first fitness tracker that combines Fitbod strength training data with Google Health activity, sleep, recovery, and body measurements.

## Language

### Domain records and metrics

**Workout**:
A strength or cardio training record synced from Fitbod, including its exercise sets, muscle groups, and training volume.
_Avoid_: Fitbod log, training log, gym log

**Activity**:
A cardio or general movement record synced from Google Health or surfaced from a standalone Peloton workout, such as a ride, run, walk, row, or swim, tracked separately from a Fitbod Workout.
_Avoid_: cardio log, movement log

**Health Metric**:
A daily or point-in-time physiological measurement synced from Google Health, such as steps, active zone minutes, calories, resting heart rate, heart rate variability, sleep, weight, or body fat.
_Avoid_: wellness score, biometric score

**Personal Baseline Range**:
The lower-to-upper reference band for a user's resting heart rate or heart rate variability, taken from Google Health's explicit personal range when available or derived locally from the 10th to 90th percentile of trailing cached readings.
_Avoid_: normal range, population average

**Conversation**:
A persisted Ask WB2 question-and-answer dialog stored locally with its ordered user and assistant messages, distinct from sleep, exercise, or protocol sessions.
_Avoid_: chat session, Q&A session, chat thread

**Report**:
A repeatable, schema-validated analytical snapshot or coaching brief stored locally with its run provenance and sync freshness stamp for historical comparison, distinct from an ad-hoc Ask WB2 **Conversation**.
_Avoid_: saved prompt report, canned query

### Sync, deduplication, and authentication

**Sync Source**:
An external fitness or health provider connected to Win By Two (Fitbod or Google Health) with its own credentials, sync cursor, and freshness state.
_Avoid_: data connector, upstream feed

**Enrichment Sidecar**:
An optional provider connection stored alongside primary records that attaches class, instructor, and performance telemetry onto matching sessions in place, and surfaces unmatched completed sessions as standalone **Activities**, without acting as a primary **Sync Source**.
_Avoid_: Peloton Sync Source, third data connector

**Deduplication Override**:
A persistent user choice on a pair of records that keeps both entries visible or selects the primary entry without deleting either underlying record.
_Avoid_: merge rule, hard delete

**CIMD**:
Client ID Metadata Document, an OAuth 2.1 public-client pattern in which the client identifier is a publicly hosted HTTPS URL pointing to a static JSON metadata document rather than a pre-registered or dynamically registered client ID.
_Avoid_: DCR client, static client secret

### Persistence and durability

**Backup Snapshot**:
A point-in-time, secret-scrubbed copy of the local SQLite database stored as a standalone file for disaster recovery and safe storage in cloud-synced folders, distinct from a human-readable spreadsheet workbook.
_Avoid_: DB export, raw database copy

**Diagnostic Log**:
A persisted, secret-redacted local operational audit entry explaining how a critical sync, authentication, integration, or automated report error occurred alongside concrete recovery steps.
_Avoid_: crash dump, telemetry dump
