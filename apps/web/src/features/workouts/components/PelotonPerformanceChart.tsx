import { shapePelotonPerformanceSeries } from '@wb2/core/domain';
import type { PelotonPerformanceSeries, UnitSystem } from '@wb2/core/types';
import { useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface PelotonPerformanceChartProps {
  series: PelotonPerformanceSeries;
  discipline: string;
  units: UnitSystem;
}

interface TooltipPayloadEntry {
  value?: number | null;
  payload?: { elapsedLabel?: string; formattedValue?: string | null };
}

function CurveTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: readonly TooltipPayloadEntry[];
  label: string;
}) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const entry = payload[0];
  const formatted = entry?.payload?.formattedValue;
  if (!formatted) {
    return null;
  }
  return (
    <div className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-xs shadow-sm">
      <div className="font-bold text-ink num">{entry?.payload?.elapsedLabel}</div>
      <div className="text-muted num">
        {label}: <strong className="text-accent font-bold">{formatted}</strong>
      </div>
    </div>
  );
}

export function PelotonPerformanceChart({
  series,
  discipline,
  units,
}: PelotonPerformanceChartProps) {
  const shaped = shapePelotonPerformanceSeries(series, discipline, units);
  const [selectedTabId, setSelectedTabId] = useState<string | null>(null);

  if (!shaped || shaped.tabs.length === 0) {
    return null;
  }

  const activeTab = shaped.tabs.find((t) => t.id === selectedTabId) ?? shaped.tabs[0]!;

  return (
    <div className="space-y-2.5" data-testid="peloton-performance-chart">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Peloton performance curve metric"
          className="inline-flex flex-wrap items-center p-0.5 rounded-xl border border-line-strong bg-surface"
        >
          {shaped.tabs.map((tab) => {
            const isSelected = tab.id === activeTab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedTabId(tab.id)}
                className={`min-h-7 px-2.5 py-0.5 rounded-lg text-[11px] transition ${
                  isSelected
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <span className="text-[11px] text-muted num">
          {activeTab.unitLabel} · {shaped.everyNSeconds}s samples
        </span>
      </div>

      <div className="h-48 w-full rounded-xl border border-line bg-surface p-2">
        <ResponsiveContainer
          width="100%"
          height="100%"
          minWidth={0}
          initialDimension={{ width: 560, height: 200 }}
        >
          <LineChart
            data={activeTab.points}
            margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            accessibilityLayer
          >
            <CartesianGrid stroke="var(--wb2-line)" strokeDasharray="3 4" vertical={false} />
            <XAxis
              dataKey="elapsedLabel"
              tick={{ fill: 'var(--wb2-muted)', fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: 'var(--wb2-line)' }}
              minTickGap={24}
            />
            <YAxis
              reversed={activeTab.invertYAxis}
              tick={{ fill: 'var(--wb2-muted)', fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={44}
            />
            <Tooltip content={<CurveTooltip label={activeTab.label} />} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="var(--wb2-accent)"
              strokeWidth={2}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <table className="visually-hidden">
        <caption>
          {activeTab.label} ({activeTab.unitLabel}) samples
        </caption>
        <thead>
          <tr>
            <th scope="col">Elapsed</th>
            <th scope="col">{activeTab.label}</th>
          </tr>
        </thead>
        <tbody>
          {activeTab.points.map((pt) => (
            <tr key={pt.offsetSec}>
              <td>{pt.elapsedLabel}</td>
              <td>{pt.formattedValue ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
