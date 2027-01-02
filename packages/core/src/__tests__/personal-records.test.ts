import { describe, expect, it, vi } from 'vitest';
import { createWb2Client } from '../api/index.js';
import { buildPersonalRecordsPath } from '../api/paths.js';
import {
  classifyPersonalRecordQueryMatch,
  getPersonalRecordHighlightSegments,
  matchesPersonalRecordQuery,
  matchesPersonalRecordText,
  tokenizePersonalRecordQuery,
} from '../domain/index.js';
import { personalRecordsQueryOptions, wb2Keys } from '../hooks/index.js';
import type { PersonalRecordsResponse } from '../types/index.js';

describe('@wb2/core personal records path, keys, and LIKE search matcher', () => {
  it('serializes range, exercise, muscleGroup, q, and limit in buildPersonalRecordsPath', () => {
    expect(buildPersonalRecordsPath()).toBe('/api/personal-records');
    expect(buildPersonalRecordsPath({ range: '30D', muscleGroup: '   ', q: '  ' })).toBe(
      '/api/personal-records?range=30D',
    );
    expect(
      buildPersonalRecordsPath({
        range: '90D',
        exercise: 'Dumbbell Hammer Pause Curl',
        muscleGroup: 'Lower Back',
        q: 'incline press',
        limit: 50,
      }),
    ).toBe(
      '/api/personal-records?range=90D&exercise=Dumbbell%20Hammer%20Pause%20Curl&muscleGroup=Lower%20Back&q=incline%20press&limit=50',
    );
  });

  it('includes muscleGroup and q in wb2Keys.personalRecords and forwards params via Wb2Client', async () => {
    const emptyResponse: PersonalRecordsResponse = {
      range: '30D',
      exercise: null,
      muscleGroup: 'Biceps',
      q: 'curl',
      totalCount: 0,
      exercises: [],
      muscleGroups: [],
      exerciseDirectory: [],
      records: [],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(emptyResponse), { status: 200 }));
    const client = createWb2Client({ baseUrl: 'http://127.0.0.1:8765', fetch: fetchMock });

    const opts = personalRecordsQueryOptions(client, {
      range: '30D',
      muscleGroup: ' Biceps ',
      q: ' curl ',
    });
    expect(opts.queryKey).toEqual([
      ...wb2Keys.personalRecordsAll(),
      '30D',
      '',
      'Biceps',
      'curl',
      'default',
    ]);
    expect(
      wb2Keys.personalRecords({ range: '30D', muscleGroup: 'Biceps', q: 'curl' }),
    ).toEqual(opts.queryKey);
    expect(
      wb2Keys.personalRecords({ range: '30D', muscleGroup: 'Hamstrings' }),
    ).not.toEqual(wb2Keys.personalRecords({ range: '30D', muscleGroup: 'Biceps' }));

    const result = await client.getPersonalRecords({
      range: '30D',
      muscleGroup: 'Biceps',
      q: 'curl',
    });
    expect(result.muscleGroup).toBe('Biceps');
    expect(result.q).toBe('curl');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8765/api/personal-records?range=30D&muscleGroup=Biceps&q=curl',
      expect.any(Object),
    );
  });

  it('supports case-insensitive LIKE substring, multi-token, and plural-tolerant matching', () => {
    expect(tokenizePersonalRecordQuery('   Incline   Press  ')).toEqual(['incline', 'press']);
    expect(tokenizePersonalRecordQuery('   ')).toEqual([]);

    // Empty / whitespace query matches everything
    expect(
      matchesPersonalRecordQuery({ exerciseName: 'Bench Press', muscleGroup: 'Chest' }, '   '),
    ).toBe(true);
    expect(
      classifyPersonalRecordQueryMatch({ exerciseName: 'Bench Press', muscleGroup: 'Chest' }, ''),
    ).toBeNull();

    // Substring LIKE matching across name and muscleGroup
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps' },
        'curl',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Romanian Deadlift', muscleGroup: 'Hamstrings' },
        'ham',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery({ exerciseName: 'Glute Ham Raise', muscleGroup: null }, 'ham'),
    ).toBe(true);

    // Multi-token across name alone and across name + muscleGroup
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Incline Dumbbell Squeeze Press', muscleGroup: 'Chest' },
        'incline press',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps' },
        'bicep curl',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps' },
        'bicep squat',
      ),
    ).toBe(false);

    // Plural-tolerant matching (singular <-> plural)
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps' },
        'bicep',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Dumbbell Bicep Curl', muscleGroup: null },
        'biceps',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Romanian Deadlift', muscleGroup: 'Hamstrings' },
        'hamstring',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Lying Hamstring Curl', muscleGroup: null },
        'hamstrings',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Standing Calf Raise', muscleGroup: 'Calves' },
        'calf',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery(
        { exerciseName: 'Standing Calf Raise', muscleGroup: null },
        'calves',
      ),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery({ exerciseName: 'Seated Heel Raise', muscleGroup: 'Calves' }, 'calf'),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery({ exerciseName: 'Dumbbell Fly', muscleGroup: 'Chest' }, 'flies'),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery({ exerciseName: 'Chest Flies', muscleGroup: 'Chest' }, 'fly'),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery({ exerciseName: 'Bench Press', muscleGroup: 'Chest' }, 'presses'),
    ).toBe(true);
    expect(
      matchesPersonalRecordQuery({ exerciseName: 'Cable Crunch', muscleGroup: 'Abs' }, 'crunches'),
    ).toBe(true);

    // Short-stem boundary protection: "abs" matches Abs & Ab Wheel, NOT Cable Row; "axes" does NOT match Max Effort
    expect(matchesPersonalRecordText('Ab Wheel Rollout', 'abs')).toBe(true);
    expect(matchesPersonalRecordText('Abs', 'abs')).toBe(true);
    expect(matchesPersonalRecordText('Cable Row', 'abs')).toBe(false);
    expect(matchesPersonalRecordText('Max Effort Press', 'axes')).toBe(false);
    expect(matchesPersonalRecordText('Ax Chop', 'axes')).toBe(true);
    expect(
      matchesPersonalRecordQuery({ exerciseName: 'Cable Row', muscleGroup: 'Back' }, 'abs'),
    ).toBe(false);
  });

  it('classifies matches into both, name, muscle-group, or null for autocomplete ranking', () => {
    expect(
      classifyPersonalRecordQueryMatch(
        { exerciseName: 'Dumbbell Bicep Curl', muscleGroup: 'Biceps' },
        'bicep',
      ),
    ).toBe('both');
    expect(
      classifyPersonalRecordQueryMatch(
        { exerciseName: 'Bicep Blaster', muscleGroup: null },
        'bicep',
      ),
    ).toBe('name');
    expect(
      classifyPersonalRecordQueryMatch(
        { exerciseName: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps' },
        'bicep',
      ),
    ).toBe('muscle-group');
    expect(
      classifyPersonalRecordQueryMatch(
        { exerciseName: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps' },
        'bicep curl',
      ),
    ).toBe('both');
    expect(
      classifyPersonalRecordQueryMatch(
        { exerciseName: 'Dumbbell Bicep Curl', muscleGroup: 'Biceps' },
        'quad',
      ),
    ).toBeNull();
  });

  it('produces merged plural-tolerant highlight segments honoring short-stem word boundaries', () => {
    expect(getPersonalRecordHighlightSegments('Biceps', 'bicep')).toEqual([
      { text: 'Bicep', matched: true },
      { text: 's', matched: false },
    ]);
    expect(getPersonalRecordHighlightSegments('Dumbbell Bicep Curl', 'biceps')).toEqual([
      { text: 'Dumbbell ', matched: false },
      { text: 'Bicep', matched: true },
      { text: ' Curl', matched: false },
    ]);
    expect(getPersonalRecordHighlightSegments('Standing Calf Raise', 'calves')).toEqual([
      { text: 'Standing ', matched: false },
      { text: 'Calf', matched: true },
      { text: ' Raise', matched: false },
    ]);
    // Short-stem boundary protection: "abs" highlights "Ab" in "Ab Wheel" but never "ab" in "Cable Row"
    expect(getPersonalRecordHighlightSegments('Ab Wheel Rollout', 'abs')).toEqual([
      { text: 'Ab', matched: true },
      { text: ' Wheel Rollout', matched: false },
    ]);
    expect(getPersonalRecordHighlightSegments('Cable Row', 'abs')).toEqual([
      { text: 'Cable Row', matched: false },
    ]);
  });
});
