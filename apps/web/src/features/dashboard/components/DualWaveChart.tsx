import { shapeDualWaveSeries } from '@wb2/core/domain';
import type { DualWavePoint, UnitSystem, WaveGranularity } from '@wb2/core/types';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface DualWaveChartProps {
  waveSeries: readonly DualWavePoint[];
  waveGranularity: WaveGranularity;
  units: UnitSystem;
}

interface TooltipPayloadEntry {
  dataKey?: string | number | ((obj: unknown) => unknown);
  value?: number | string | null;
}

function WaveTooltip({
  active,
  label,
  payload,
  volumeUnitLabel,
}: {
  active?: boolean;
  label?: string;
  payload?: readonly TooltipPayloadEntry[];
  volumeUnitLabel: 'lb' | 'kg';
}) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const volumeEntry = payload.find((p) => p.dataKey === 'volumeDisplay');
  const hrvEntry = payload.find((p) => p.dataKey === 'hrvMs');

  return (
    <div className="rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs shadow-sm space-y-1">
      <div className="font-bold text-ink">{label}</div>
      {typeof volumeEntry?.value === 'number' && (
        <div className="flex items-center justify-between gap-4 num">
          <span className="text-muted">Volume</span>
          <span className="font-bold text-accent">
            {volumeEntry.value.toLocaleString('en-US')} {volumeUnitLabel}
          </span>
        </div>
      )}
      {typeof hrvEntry?.value === 'number' && (
        <div className="flex items-center justify-between gap-4 num">
          <span className="text-muted">HRV</span>
          <span className="font-bold text-accent-2">{hrvEntry.value.toFixed(1)} ms</span>
        </div>
      )}
    </div>
  );
}

function granularityLabel(granularity: WaveGranularity): string {
  switch (granularity) {
    case 'day':
      return 'daily buckets';
    case 'week':
      return 'weekly buckets';
    case 'month':
      return 'monthly buckets';
  }
}

export function DualWaveChart({
  waveSeries,
  waveGranularity,
  units,
}: DualWaveChartProps) {
  const shaped = shapeDualWaveSeries(waveSeries, units);
  const hasAnySeries = shaped.hasVolumeData || shaped.hasHrvData;

  return (
    <figure className="rounded-[18px] border border-line bg-surface p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-extrabold text-ink">
            Workout Volume &amp; HRV Recovery Wave
          </h2>
          <figcaption className="text-xs text-muted">
            Fitbod lifting volume ({shaped.volumeUnitLabel}) paired with Google Health HRV (ms) across{' '}
            {granularityLabel(waveGranularity)}.
          </figcaption>
        </div>

        <div className="flex items-center gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-accent" aria-hidden="true" />
            <span>Volume ({shaped.volumeUnitLabel})</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-accent-2" aria-hidden="true" />
            <span>HRV (ms)</span>
          </span>
        </div>
      </div>

      {!hasAnySeries ? (
        <div
          data-testid="dual-wave-empty"
          className="h-52 rounded-xl border border-line bg-surface-2 flex flex-col items-center justify-center text-center px-4 gap-1"
        >
          <p className="text-sm font-bold text-ink">No trend data for this range yet</p>
          <p className="text-xs text-muted">
            Connect Fitbod MCP or Google Health and sync to plot lifting volume and HRV trends.
          </p>
        </div>
      ) : (
        <div className="h-56 w-full" data-testid="dual-wave-chart">
          <ResponsiveContainer
            width="100%"
            height="100%"
            minWidth={0}
            initialDimension={{ width: 560, height: 224 }}
          >
            <ComposedChart
              data={shaped.points}
              margin={{ top: 10, right: 8, left: 0, bottom: 0 }}
              accessibilityLayer
            >
              <CartesianGrid stroke="var(--wb2-line)" strokeDasharray="3 4" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: 'var(--wb2-muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: 'var(--wb2-line)' }}
                minTickGap={20}
              />
              <YAxis
                yAxisId="volume"
                tick={{ fill: 'var(--wb2-muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={52}
                tickFormatter={(val: number) =>
                  val >= 1000
                    ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k`
                    : String(Math.round(val))
                }
                label={{
                  value: shaped.volumeUnitLabel,
                  angle: -90,
                  position: 'insideLeft',
                  fill: 'var(--wb2-muted)',
                  fontSize: 10,
                }}
              />
              <YAxis
                yAxisId="hrv"
                orientation="right"
                tick={{ fill: 'var(--wb2-muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={56}
                unit=" ms"
              />
              <Tooltip
                content={(props) => (
                  <WaveTooltip
                    active={props.active}
                    label={typeof props.label === 'string' ? props.label : undefined}
                    payload={props.payload as readonly TooltipPayloadEntry[] | undefined}
                    volumeUnitLabel={shaped.volumeUnitLabel}
                  />
                )}
              />
              {shaped.hasVolumeData && (
                <Area
                  yAxisId="volume"
                  type="monotone"
                  dataKey="volumeDisplay"
                  name={`Fitbod Volume (${shaped.volumeUnitLabel})`}
                  stroke="var(--wb2-accent)"
                  strokeWidth={2.5}
                  fill="var(--wb2-accent-soft)"
                  connectNulls
                  isAnimationActive={false}
                />
              )}
              {shaped.hasHrvData && (
                <Line
                  yAxisId="hrv"
                  type="monotone"
                  dataKey="hrvMs"
                  name="HRV (ms)"
                  stroke="var(--wb2-accent-2)"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: 'var(--wb2-accent-2)' }}
                  connectNulls
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Accessible semantic data table alternative */}
      <table className="visually-hidden">
        <caption>
          Workout volume ({shaped.volumeUnitLabel}) and HRV (ms) trend data
        </caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Volume ({shaped.volumeUnitLabel})</th>
            <th scope="col">HRV (ms)</th>
          </tr>
        </thead>
        <tbody>
          {shaped.points.map((pt) => (
            <tr key={pt.bucketKey}>
              <td>{pt.label}</td>
              <td>
                {pt.volumeDisplay !== null ? pt.volumeDisplay.toLocaleString('en-US') : 'No data'}
              </td>
              <td>{pt.hrvMs !== null ? pt.hrvMs.toFixed(1) : 'No data'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
