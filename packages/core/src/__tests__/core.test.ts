import { describe, expect, it, vi } from 'vitest';
import { createWb2Client, Wb2ApiError } from '../api/index.js';
import {
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PALETTE,
  DEFAULT_TIME_RANGE,
  getInitialShellPreferences,
} from '../domain/index.js';
import {
  formatDistance,
  formatDuration,
  formatTimeRangeLabel,
  formatWeight,
} from '../format/index.js';

describe('@wb2/core formatters', () => {
  it('converts SI weight and distance to imperial and metric', () => {
    expect(formatWeight(100, 'metric')).toBe('100.0 kg');
    expect(formatWeight(100, 'imperial')).toBe('220.5 lb');
    expect(formatDistance(5000, 'metric')).toBe('5.00 km');
    expect(formatDistance(5000, 'imperial')).toBe('3.11 mi');
  });

  it('formats durations and time ranges', () => {
    expect(formatDuration(2700)).toBe('45m');
    expect(formatDuration(5400)).toBe('1h 30m');
    expect(formatTimeRangeLabel('7D')).toBe('Last 7 Days');
  });
});

describe('@wb2/core domain defaults', () => {
  it('defaults to Mint Gold Black dark mode and 7D range', () => {
    const prefs = getInitialShellPreferences();
    expect(prefs.palette).toBe(DEFAULT_THEME_PALETTE);
    expect(prefs.mode).toBe(DEFAULT_THEME_MODE);
    expect(prefs.timeRange).toBe(DEFAULT_TIME_RANGE);
  });
});

describe('@wb2/core API client', () => {
  it('forwards AbortSignal to injected fetch and parses health response', async () => {
    const payload = {
      status: 'ok',
      service: 'wb2-server',
      version: '0.1.0',
      timestamp: '2026-12-15T11:25:00.000Z',
      sources: [],
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    const controller = new AbortController();
    const client = createWb2Client({ baseUrl: 'http://127.0.0.1:8765/', fetch: fetchMock });

    const res = await client.getHealth({ signal: controller.signal });
    expect(res.status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8765/api/health',
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('throws Wb2ApiError on non-OK HTTP status', async () => {
    const fetchMock = vi.fn(async () => new Response('Unavailable', { status: 503 }));
    const client = createWb2Client({ baseUrl: '', fetch: fetchMock });

    await expect(client.getHealth()).rejects.toBeInstanceOf(Wb2ApiError);
  });
});
