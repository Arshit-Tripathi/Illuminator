import { useMemo, useState, useRef, useEffect } from 'react';
import type { GraphPoint, GraphMetric } from '@/types';
import { formatDate } from '@/types';

interface GraphProps {
  points: GraphPoint[];
  metric: GraphMetric;
  onPointClick: (testId: string) => void;
}

const WIDTH = 800;
const HEIGHT = 320;
const PADDING = { top: 30, right: 30, bottom: 50, left: 60 };
const PLOT_W = WIDTH - PADDING.left - PADDING.right;
const PLOT_H = HEIGHT - PADDING.top - PADDING.bottom;

export function PerformanceGraph({ points, metric, onPointClick }: GraphProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [containerWidth, setContainerWidth] = useState(WIDTH);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 0) setContainerWidth(Math.min(width, 1200));
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const width = containerWidth;
  const plotW = width - PADDING.left - PADDING.right;

  const { plottedPoints, yMax, yMin, yTicks } = useMemo(() => {
    if (points.length === 0) {
      return { plottedPoints: [], yMax: 100, yMin: 0, yTicks: [0, 25, 50, 75, 100] };
    }

    const values = points.map(p => p.metric_value);
    const rawMax = Math.max(...values, 0);
    const rawMin = Math.min(...values, 0);

    // For rank, the values are inverted (1/rank), so we need special handling
    // For other metrics, 0 is the natural floor
    const max = rawMax === 0 ? 10 : rawMax * 1.15;
    const min = 0;

    const tickCount = 5;
    const tickStep = (max - min) / (tickCount - 1);
    const ticks = Array.from({ length: tickCount }, (_, i) => min + i * tickStep);

    const xStep = points.length > 1 ? plotW / (points.length - 1) : 0;

    const plotted = points.map((p, i) => ({
      ...p,
      x: PADDING.left + (points.length > 1 ? i * xStep : plotW / 2),
      y: PADDING.top + PLOT_H - ((p.metric_value - min) / (max - min || 1)) * PLOT_H,
    }));

    return { plottedPoints: plotted, yMax: max, yMin: min, yTicks: ticks };
  }, [points, plotW]);

  // Build smooth line path
  const linePath = useMemo(() => {
    if (plottedPoints.length === 0) return '';
    return plottedPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  }, [plottedPoints]);

  // Build area path (filled under the line)
  const areaPath = useMemo(() => {
    if (plottedPoints.length === 0) return '';
    const first = plottedPoints[0];
    const last = plottedPoints[ plottedPoints.length - 1];
    const baseline = PADDING.top + PLOT_H;
    return `M ${first.x} ${baseline} ${plottedPoints.map(p => `L ${p.x} ${p.y}`).join(' ')} L ${last.x} ${baseline} Z`;
  }, [plottedPoints]);

  const formatYLabel = (val: number): string => {
    if (metric === 'Percentile') return `${val.toFixed(0)}%`;
    if (metric === 'Rank') {
      // Inverse: the y-axis value is 1/rank, so display the actual rank
      if (val === 0) return '0';
      const rank = Math.round(1 / val);
      return rank > 0 ? String(rank) : '0';
    }
    if (metric === 'Time Taken') {
      const seconds = Math.round(val);
      if (seconds < 60) return `${seconds}s`;
      const m = Math.floor(seconds / 60);
      const s = seconds % 60;
      return `${m}:${s.toString().padStart(2, '0')}`;
    }
    if (Number.isInteger(val)) return val.toString();
    return val.toFixed(1);
  };

  if (points.length === 0) {
    return (
      <div className="flex items-center justify-center h-[320px] text-slate-500 text-sm">
        No test data to plot
      </div>
    );
  }

  return (
    <div ref={containerRef} className="w-full overflow-x-auto">
      <svg
        width={width}
        height={HEIGHT}
        className="select-none"
        onMouseLeave={() => setHoveredIndex(null)}
      >
        <defs>
          <linearGradient id="areaGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Y-axis grid lines and labels */}
        {yTicks.map((tick, i) => {
          const y = PADDING.top + PLOT_H - ((tick - yMin) / (yMax - yMin || 1)) * PLOT_H;
          return (
            <g key={i}>
              <line
                x1={PADDING.left} y1={y} x2={width - PADDING.right} y2={y}
                stroke="#1e293b" strokeWidth="1" strokeDasharray="2 4"
              />
              <text
                x={PADDING.left - 8} y={y + 4}
                fill="#64748b" fontSize="11" textAnchor="end"
                className="tabular-nums"
              >
                {formatYLabel(tick)}
              </text>
            </g>
          );
        })}

        {/* X-axis labels */}
        {plottedPoints.map((p, i) => {
          // Show every Nth label to avoid crowding
          const interval = Math.max(1, Math.ceil(plottedPoints.length / 15));
          if (i % interval !== 0 && i !== plottedPoints.length - 1) return null;
          return (
            <text
              key={i}
              x={p.x} y={HEIGHT - PADDING.bottom + 20}
              fill="#64748b" fontSize="10" textAnchor="middle"
            >
              T{p.test_number}
            </text>
          );
        })}

        {/* Filled area */}
        <path d={areaPath} fill="url(#areaGradient)" />

        {/* Line */}
        <path
          d={linePath}
          fill="none"
          stroke="#3b82f6"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Points */}
        {plottedPoints.map((p, i) => (
          <g key={i}>
            {/* Invisible larger hit target */}
            <circle
              cx={p.x} cy={p.y} r="15"
              fill="transparent"
              className="cursor-pointer"
              onMouseEnter={() => setHoveredIndex(i)}
              onClick={() => onPointClick(p.test_id)}
            />
            {/* Visible point */}
            <circle
              cx={p.x} cy={p.y}
              r={hoveredIndex === i ? 6 : 4}
              fill={p.is_attempted ? '#3b82f6' : '#475569'}
              stroke={hoveredIndex === i ? '#60a5fa' : '#1e3a5f'}
              strokeWidth="2"
              className="cursor-pointer transition-all"
              onMouseEnter={() => setHoveredIndex(i)}
              onClick={() => onPointClick(p.test_id)}
            />
            {/* Unattempted indicator: ring */}
            {!p.is_attempted && (
              <circle
                cx={p.x} cy={p.y} r="8"
                fill="none" stroke="#475569" strokeWidth="1" strokeDasharray="2 2"
                className="pointer-events-none"
              />
            )}
          </g>
        ))}

        {/* Tooltip */}
        {hoveredIndex !== null && plottedPoints[hoveredIndex] && (
          <g className="pointer-events-none">
            {(() => {
              const p = plottedPoints[hoveredIndex];
              const tooltipW = 200;
              const tooltipH = 80;
              let tx = p.x + 12;
              if (tx + tooltipW > width) tx = p.x - tooltipW - 12;
              const ty = Math.max(PADDING.top, p.y - tooltipH - 12);

              return (
                <>
                  <rect
                    x={tx} y={ty} width={tooltipW} height={tooltipH}
                    rx="8" fill="#0f172a" stroke="#334155" strokeWidth="1"
                    opacity="0.95"
                  />
                  <text x={tx + 10} y={ty + 18} fill="#e2e8f0" fontSize="12" fontWeight="600">
                    Test {p.test_number}: {p.test_name.length > 20 ? p.test_name.substring(0, 20) + '…' : p.test_name}
                  </text>
                  <text x={tx + 10} y={ty + 36} fill="#94a3b8" fontSize="11">
                    Date: {formatDate(p.date)}
                  </text>
                  <text x={tx + 10} y={ty + 54} fill="#60a5fa" fontSize="12" fontWeight="500">
                    {metric}: {p.display_value}
                  </text>
                  {!p.is_attempted && (
                    <text x={tx + 10} y={ty + 70} fill="#64748b" fontSize="10" fontStyle="italic">
                      Not attempted
                    </text>
                  )}
                </>
              );
            })()}
          </g>
        )}

        {/* Axis labels */}
        <text x={width / 2} y={HEIGHT - 5} fill="#64748b" fontSize="11" textAnchor="middle">
          Tests (chronological order)
        </text>
        <text
          x={15} y={HEIGHT / 2}
          fill="#64748b" fontSize="11" textAnchor="middle"
          transform={`rotate(-90 15 ${HEIGHT / 2})`}
        >
          {metric}
        </text>
      </svg>
    </div>
  );
}
