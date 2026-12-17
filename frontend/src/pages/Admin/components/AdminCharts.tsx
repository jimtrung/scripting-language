import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AnalyticsRangePreset, AnalyticsRangeQuery } from '../../../api/admin.api';
import styles from './AdminCharts.module.css';

/**
 * Shared chart palette. Values are CSS custom properties so every chart
 * follows the active light/dark theme (see --chart-* in index.css).
 */
export const CHART_PALETTE = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
];

const ChartEmpty = ({ text }: { text: string }) => (
  <p className={styles.chartEmpty}>{text}</p>
);

export function formatDurationCompact(seconds: number, language?: string): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const isVi = language?.startsWith('vi');
  if (isVi) {
    if (hrs >= 1) return `${hrs.toLocaleString('vi-VN')}g ${mins}p`;
    if (mins >= 1) return `${mins}p ${s % 60}s`;
    return `${s} giây`;
  }
  if (hrs >= 1) return `${hrs.toLocaleString()}h ${mins}m`;
  if (mins >= 1) return `${mins}m ${s % 60}s`;
  return `${s}s`;
}

export function formatBytes(bytes: number): string {
  const b = Math.max(0, Number(bytes) || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

export function formatBucketLabel(raw: string, language?: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  const locale = language?.startsWith('vi') ? 'vi-VN' : 'en-US';
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

export const DateRangeFilter = ({
  value,
  onChange,
  showGranularity = false,
  presetIds,
}: {
  value: AnalyticsRangeQuery;
  onChange: (next: AnalyticsRangeQuery) => void;
  showGranularity?: boolean;
  /** Restrict the visible presets (e.g. Artist analytics has no "today" preset). */
  presetIds?: AnalyticsRangePreset[];
}) => {
  const { t } = useTranslation();
  const allPresets: Array<{ id: AnalyticsRangePreset; label: string }> = [
    { id: 'today', label: t('admin.charts.today') },
    { id: '7d', label: t('admin.charts.7d') },
    { id: '30d', label: t('admin.charts.30d') },
    { id: '90d', label: t('admin.charts.90d') },
    { id: '12m', label: t('admin.charts.12m') },
    { id: 'custom', label: t('admin.charts.custom') },
  ];
  const presets = presetIds ? allPresets.filter((p) => presetIds.includes(p.id)) : allPresets;

  const activePreset = value.range || '30d';

  return (
    <div className={styles.rangeBar} role="group" aria-label="Date range filter">
      {presets.map((p) => (
        <button
          key={p.id}
          type="button"
          className={`${styles.rangeBtn} ${activePreset === p.id ? styles.rangeBtnActive : ''}`}
          onClick={() => {
            if (p.id === 'custom') {
              const end = new Date().toISOString().slice(0, 10);
              const start = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
              onChange({ ...value, range: 'custom', startDate: value.startDate || start, endDate: value.endDate || end });
            } else {
              onChange({ ...value, range: p.id, startDate: undefined, endDate: undefined });
            }
          }}
        >
          {p.label}
        </button>
      ))}

      {activePreset === 'custom' && (
        <>
          <input
            type="date"
            aria-label="Start date"
            className={styles.dateInput}
            value={(value.startDate || '').slice(0, 10)}
            onChange={(e) => onChange({ ...value, range: 'custom', startDate: e.target.value })}
          />
          <input
            type="date"
            aria-label="End date"
            className={styles.dateInput}
            value={(value.endDate || '').slice(0, 10)}
            onChange={(e) => onChange({ ...value, range: 'custom', endDate: e.target.value })}
          />
        </>
      )}

      {showGranularity && (
        <select
          aria-label="Chart granularity"
          className={styles.dateInput}
          value={value.granularity || ''}
          onChange={(e) =>
            onChange({
              ...value,
              granularity: (e.target.value || undefined) as 'day' | 'week' | 'month' | undefined,
            })
          }
        >
          <option value="">{t('admin.charts.autoInterval')}</option>
          <option value="day">{t('admin.charts.daily')}</option>
          <option value="week">{t('admin.charts.weekly')}</option>
          <option value="month">{t('admin.charts.monthly')}</option>
        </select>
      )}
    </div>
  );
};

export type KpiAccentTone = 'lime' | 'blue' | 'green' | 'amber' | 'coral' | 'purple' | 'neutral';

const KPI_TONE_CLASS: Record<KpiAccentTone, string> = {
  lime: styles.kpiToneLime,
  blue: styles.kpiToneBlue,
  green: styles.kpiToneGreen,
  amber: styles.kpiToneAmber,
  coral: styles.kpiToneCoral,
  purple: styles.kpiTonePurple,
  neutral: styles.kpiToneNeutral,
};

export const KpiCard = ({
  label,
  value,
  sub,
  changePercent,
  trend,
  accent = 'neutral',
}: {
  label: string;
  value: string | number;
  sub?: string;
  changePercent?: number;
  trend?: 'up' | 'down' | 'flat';
  accent?: KpiAccentTone;
}) => {
  const { t } = useTranslation();
  const deltaClass =
    trend === 'up' ? styles.deltaUp : trend === 'down' ? styles.deltaDown : styles.deltaFlat;
  const arrow = trend === 'up' ? '▲' : trend === 'down' ? '▼' : '•';

  return (
    <article className={`${styles.kpiCard} ${KPI_TONE_CLASS[accent]}`}>
      <div className={styles.kpiHeader}>
        <span className={styles.kpiLabel}>{label}</span>
        {accent !== 'neutral' && <span className={styles.kpiDot} aria-hidden="true" />}
      </div>
      <div className={styles.kpiValue}>{typeof value === 'number' ? value.toLocaleString() : value}</div>
      <div className={styles.kpiFoot}>
        <span>{sub || t('admin.charts.selectedPeriod')}</span>
        {changePercent !== undefined && (
          <span className={deltaClass}>
            {arrow}{' '}
            {changePercent >= 999
              ? '>+999%'
              : changePercent > 0
                ? `+${changePercent}%`
                : `${changePercent}%`}
          </span>
        )}
      </div>
    </article>
  );
};

export const LineAreaChart = ({
  data,
  color = CHART_PALETTE[0],
  valueFormatter = (v: number) => v.toLocaleString(),
  height = 190,
  ariaLabel = 'Trend chart',
}: {
  data: Array<{ label: string; value: number }>;
  color?: string;
  valueFormatter?: (v: number) => string;
  height?: number;
  ariaLabel?: string;
}) => {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState<number | null>(null);
  if (!data.length) {
    return <ChartEmpty text={t('admin.charts.noActivity')} />;
  }

  const width = 640;
  const padX = 28;
  const padY = 18;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2 - 18;
  const maxVal = Math.max(...data.map((d) => d.value), 1);

  const pts = data.map((d, idx) => {
    const x =
      data.length === 1 ? padX + plotW / 2 : padX + (idx / (data.length - 1)) * plotW;
    const y = padY + plotH - (d.value / maxVal) * plotH;
    return { ...d, x, y };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(padY + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padY + plotH).toFixed(1)} Z`;

  return (
    <div className={styles.chartWrap}>
      {hovered !== null && pts[hovered] && (
        <div className={styles.chartTooltip}>
          {pts[hovered].label}: <strong>{valueFormatter(pts[hovered].value)}</strong>
        </div>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={styles.svgChart}
        role="img"
        aria-label={ariaLabel}
      >
        {[0, 0.5, 1].map((ratio) => {
          const y = padY + plotH * (1 - ratio);
          return (
            <line
              key={ratio}
              x1={padX}
              y1={y}
              x2={width - padX}
              y2={y}
              style={{ stroke: 'var(--border-subtle)' }}
              strokeDasharray="3 3"
            />
          );
        })}
        <path d={areaPath} style={{ fill: color }} fillOpacity={0.14} />
        <path d={linePath} fill="none" style={{ stroke: color }} strokeWidth={2.2} strokeLinejoin="round" />
        {pts.map((p, idx) => (
          <g key={`${p.label}-${idx}`}>
            <circle
              cx={p.x}
              cy={p.y}
              r={12}
              fill="transparent"
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHovered(idx)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => setHovered((cur) => (cur === idx ? null : idx))}
            />
            <circle
              cx={p.x}
              cy={p.y}
              r={hovered === idx ? 5 : 3}
              style={{ fill: color, pointerEvents: 'none' }}
            />
            {(idx === 0 || idx === pts.length - 1 || idx === Math.floor(pts.length / 2)) && (
              <text
                x={p.x}
                y={height - 4}
                textAnchor="middle"
                className={styles.axisLabel}
              >
                {p.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
};

export const HorizontalRankBars = ({
  items,
  color = CHART_PALETTE[0],
  valueFormatter = (v: number) => v.toLocaleString(),
  emptyText = 'No data available.',
}: {
  items: Array<{ id: string; title: string; subtitle?: string; value: number }>;
  color?: string;
  valueFormatter?: (v: number) => string;
  emptyText?: string;
}) => {
  if (!items.length) {
    return <ChartEmpty text={emptyText} />;
  }
  const maxVal = Math.max(...items.map((i) => i.value), 1);
  return (
    <div className={styles.rankList}>
      {items.map((item) => (
        <div key={item.id} className={styles.rankItem}>
          <div className={styles.rankMeta}>
            <span className={styles.rankTitle}>
              {item.title}
              {item.subtitle && <span className={styles.rankSub}>· {item.subtitle}</span>}
            </span>
            <span className={styles.rankVal}>{valueFormatter(item.value)}</span>
          </div>
          <div className={styles.rankTrack}>
            <div
              className={styles.rankFill}
              style={{ width: `${Math.max(3, (item.value / maxVal) * 100)}%`, background: color }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};

export const DonutChart = ({
  slices,
  ariaLabel = 'Distribution chart',
  centerLabel,
  emptyText,
  colors,
}: {
  slices: Array<{ label: string; value: number; sharePercent?: number }>;
  ariaLabel?: string;
  centerLabel?: string;
  emptyText?: string;
  /** Optional per-slice colors (theme tokens), e.g. semantic success/warning/error. */
  colors?: string[];
}) => {
  const { t, i18n } = useTranslation();
  const validSlices = slices.filter((s) => Number(s.value || 0) > 0);
  const total = validSlices.reduce((sum, s) => sum + Number(s.value || 0), 0);
  if (!validSlices.length || total === 0) {
    return <ChartEmpty text={emptyText ?? t('admin.charts.noGenreStreams')} />;
  }

  // Group slices beyond top 6 into an "Other" slice so the donut always closes 100% with no black gap
  const topSlices = validSlices.slice(0, 6);
  const restValue = validSlices.slice(6).reduce((sum, s) => sum + Number(s.value || 0), 0);
  const displaySlices =
    restValue > 0
      ? [
          ...topSlices,
          {
            label: t('admin.charts.other', {
              defaultValue: i18n.language?.startsWith('vi') ? 'Khác' : 'Other',
            }),
            value: restValue,
            sharePercent: Number(((restValue / total) * 100).toFixed(1)),
          },
        ]
      : topSlices;

  const sliceColor = (idx: number) =>
    colors?.[idx] ?? (idx < CHART_PALETTE.length ? CHART_PALETTE[idx] : 'var(--text-disabled)');

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className={styles.donutLayout}>
      <svg width="148" height="148" viewBox="0 0 148 148" role="img" aria-label={ariaLabel}>
        {displaySlices.map((s, idx) => {
          const isLast = idx === displaySlices.length - 1;
          const frac = s.value / total;
          const dash = isLast ? Math.max(0, circumference - offset) : frac * circumference;
          const el = (
            <circle
              key={`${s.label}-${idx}`}
              cx="74"
              cy="74"
              r={radius}
              fill="none"
              style={{ stroke: sliceColor(idx) }}
              strokeWidth="18"
              strokeDasharray={`${dash} ${Math.max(0, circumference - dash)}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 74 74)"
            >
              <title>
                {s.label}: {s.value.toLocaleString()} ({s.sharePercent ?? Math.round(frac * 100)}%)
              </title>
            </circle>
          );
          offset += dash;
          return el;
        })}
        <text
          x="74"
          y="72"
          textAnchor="middle"
          className={styles.donutTotal}
        >
          {total.toLocaleString()}
        </text>
        <text x="74" y="88" textAnchor="middle" className={styles.donutCaption}>
          {centerLabel ?? t('admin.charts.streamsUpper')}
        </text>
      </svg>

      <div className={styles.legendList}>
        {displaySlices.map((s, idx) => (
          <div key={`${s.label}-${idx}`} className={styles.legendItem}>
            <span className={styles.legendLeft}>
              <span
                className={styles.legendDot}
                style={{ background: sliceColor(idx) }}
              />
              <span>{s.label}</span>
            </span>
            <span className={styles.legendVal}>
              {s.value.toLocaleString()} ({s.sharePercent ?? Number(((s.value / total) * 100).toFixed(1))}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export const ActivityHeatmap = ({
  cells,
}: {
  cells: Array<{ dayOfWeek: number; hourOfDay: number; streams: number }>;
}) => {
  const { t } = useTranslation();
  const days = DAY_KEYS.map((k) => t(`admin.charts.days.${k}`));
  const map = new Map<string, number>();
  let maxStreams = 0;
  for (const c of cells) {
    const key = `${c.dayOfWeek}:${c.hourOfDay}`;
    map.set(key, c.streams);
    if (c.streams > maxStreams) maxStreams = c.streams;
  }

  return (
    <div className={styles.chartWrap}>
      <div className={styles.heatmapGrid} role="img" aria-label={t('admin.dashboard.activityHeatmapTitle')}>
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className={styles.heatHourLabel}>
            {h % 6 === 0 ? `${h}h` : ''}
          </span>
        ))}
        {days.map((day, dIdx) => (
          <div key={DAY_KEYS[dIdx]} style={{ display: 'contents' }}>
            <span>{day}</span>
            {Array.from({ length: 24 }, (_, h) => {
              const count = map.get(`${dIdx}:${h}`) || 0;
              const alpha = maxStreams > 0 ? Math.max(0.08, count / maxStreams) : 0;
              return (
                <div
                  key={`${dIdx}-${h}`}
                  className={styles.heatCell}
                  style={
                    count > 0
                      ? {
                          background: `color-mix(in srgb, var(--chart-1) ${Math.round(alpha * 100)}%, transparent)`,
                        }
                      : undefined
                  }
                  title={`${day} ${String(h).padStart(2, '0')}:00 — ${count} ${t('admin.charts.streamsUnit')}`}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};
