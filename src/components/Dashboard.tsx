import { useState, useMemo, useEffect } from 'react';
import type { Test, Scope, GraphMetric, TestCategory } from '@/types';
import {
  getMetricRow, calculateAverage, buildGraphPoints, formatDuration, getScopedMaxMarks, filterTestsByCategory,
} from '@/lib/api';
import { getMeta, setMeta } from '@/lib/offline-cache';
import { Card, MetricCard, Select, PerformanceGraph, ExamCategorySelector } from '@/components/exports';
import { BarChart3, TrendingUp, Activity, Clock, Target, Award, AlertCircle } from 'lucide-react';

interface DashboardProps {
  tests: Test[];
  category: TestCategory;
  onCategoryChange: (category: TestCategory) => void;
  onPointClick: (testId: string) => void;
  isOnline: boolean;
}

const METRIC_OPTIONS: { value: GraphMetric; label: string }[] = [
  { value: 'Score', label: 'Score' },
  { value: 'Rank', label: 'Rank' },
  { value: 'Percentile', label: 'Percentile' },
  { value: 'Correct', label: 'Correct' },
  { value: 'Wrong', label: 'Wrong' },
  { value: 'Skipped', label: 'Skipped' },
  { value: 'Time Taken', label: 'Time Taken' },
];

const SCOPE_OPTIONS: { value: Scope; label: string }[] = [
  { value: 'Total', label: 'Total' },
  { value: 'Physics', label: 'Physics' },
  { value: 'Chemistry', label: 'Chemistry' },
  { value: 'Maths', label: 'Maths' },
];

const metricIcons: Record<GraphMetric, typeof BarChart3> = {
  'Score': Target,
  'Rank': Award,
  'Percentile': Activity,
  'Correct': TrendingUp,
  'Wrong': AlertCircle,
  'Skipped': Activity,
  'Time Taken': Clock,
};

export function Dashboard({ tests, category, onCategoryChange, onPointClick, isOnline }: DashboardProps) {
  const [selectedTestPwId, setSelectedTestPwId] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('Total');
  const [graphMetric, setGraphMetric] = useState<GraphMetric>('Score');
  const dashboardTests = useMemo(
    () => filterTestsByCategory(tests, category).filter(test => test.is_attempted),
    [tests, category],
  );

  // Restore saved selections from session
  useEffect(() => {
    (async () => {
      const savedTest = await getMeta<string>('dash_selected_test');
      const savedScope = await getMeta<Scope>('dash_scope');
      const savedMetric = await getMeta<GraphMetric>('dash_metric');
      if (savedTest) setSelectedTestPwId(savedTest);
      if (savedScope) setScope(savedScope);
      if (savedMetric) setGraphMetric(savedMetric);
    })();
  }, []);

  // Persist selections
  useEffect(() => {
    if (selectedTestPwId) setMeta('dash_selected_test', selectedTestPwId);
  }, [selectedTestPwId]);
  useEffect(() => {
    setMeta('dash_scope', scope);
  }, [scope]);
  useEffect(() => {
    setMeta('dash_metric', graphMetric);
  }, [graphMetric]);

  const testOptions = useMemo(() => {
    const opts = dashboardTests.map(t => ({
      value: t.pw_test_id,
      label: `Test ${t.test_number}`,
    }));
    opts.push({ value: '__average__', label: 'Average' });
    return opts;
  }, [dashboardTests]);

  // Auto-select first test if none selected and tests exist
  useEffect(() => {
    if (dashboardTests.length === 0) {
      if (selectedTestPwId !== null) setSelectedTestPwId(null);
      return;
    }
    if (selectedTestPwId === '__average__') return;
    if (!dashboardTests.some(t => t.pw_test_id === selectedTestPwId)) {
      setSelectedTestPwId(dashboardTests[0].pw_test_id);
    }
  }, [dashboardTests, selectedTestPwId]);

  const isAverage = selectedTestPwId === '__average__';
  const selectedTest = !isAverage ? dashboardTests.find(t => t.pw_test_id === selectedTestPwId) : null;

  const metricRows = useMemo(() => {
    if (isAverage) {
      // Calculate average metrics across all tests for the selected scope
      const avgScore = calculateAverage(dashboardTests, scope, 'Score');
      const avgCorrect = Math.round(calculateAverage(dashboardTests, scope, 'Correct'));
      const avgWrong = Math.round(calculateAverage(dashboardTests, scope, 'Wrong'));
      const avgSkipped = Math.round(calculateAverage(dashboardTests, scope, 'Skipped'));
      const avgTime = Math.round(calculateAverage(dashboardTests, scope, 'Time Taken'));
      const percentileTests = dashboardTests.filter(t => (
        scope === 'Total' || getMetricRow(t, scope).find(row => row.label === 'Percentile')?.value !== '—'
      ));
      const avgPercentile = percentileTests.length > 0
        ? calculateAverage(percentileTests, scope, 'Percentile')
        : 0;
      const rankTests = dashboardTests.filter(t => (
        scope === 'Total' || getMetricRow(t, scope).find(row => row.label === 'Rank')?.value !== '—'
      ));
      const avgRank = rankTests.length > 0
        ? Math.round(calculateAverage(rankTests, scope, 'Rank'))
        : 0;

      // Calculate average accuracy
      const attemptedTests = dashboardTests;
      let avgAccuracy = 0;
      if (attemptedTests.length > 0) {
        if (scope === 'Total') {
          const accs = attemptedTests.map(t => t.performance?.accuracy_percentage ?? 0);
          avgAccuracy = accs.reduce((s, a) => s + a, 0) / accs.length;
        } else {
          const accs = attemptedTests.map(t => {
            const subj = t.subjects.find(s => s.subject === scope);
            return subj?.accuracy ?? 0;
          });
          avgAccuracy = accs.reduce((s, a) => s + a, 0) / accs.length;
        }
      }

      const maxMarks = dashboardTests.length > 0
        ? dashboardTests.reduce((sum, test) => sum + getScopedMaxMarks(test, scope), 0) / dashboardTests.length
        : 0;
      const formattedMaxMarks = Number.isInteger(maxMarks) ? maxMarks.toString() : maxMarks.toFixed(1);
      return [
        { label: 'Score / Max', value: `${avgScore.toFixed(1)} / ${formattedMaxMarks}`, raw: avgScore },
        { label: 'Rank', value: rankTests.length > 0 ? avgRank.toString() : '—', raw: avgRank },
        { label: 'Percentile', value: percentileTests.length > 0 ? `${avgPercentile.toFixed(1)}%` : '—', raw: avgPercentile },
        { label: 'Correct', value: avgCorrect.toString(), raw: avgCorrect },
        { label: 'Wrong', value: avgWrong.toString(), raw: avgWrong },
        { label: 'Skipped', value: avgSkipped.toString(), raw: avgSkipped },
        { label: 'Accuracy', value: `${avgAccuracy.toFixed(1)}%`, raw: avgAccuracy },
        { label: 'Time Taken', value: formatDuration(avgTime), raw: avgTime },
      ];
    }
    if (!selectedTest) return [];
    return getMetricRow(selectedTest, scope);
  }, [isAverage, selectedTest, dashboardTests, scope]);

  const graphPoints = useMemo(
    () => buildGraphPoints(dashboardTests, graphMetric, scope),
    [dashboardTests, graphMetric, scope],
  );

  if (tests.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <BarChart3 className="mb-4 text-slate-600" size={48} />
        <h3 className="text-lg font-semibold text-slate-300 mb-2">No Test Data Yet</h3>
        <p className="text-sm text-slate-500 max-w-md">
          Synchronize with Physics Wallah to load your test data. Once synced, your dashboard will show performance metrics and an interactive trend graph.
        </p>
      </div>
    );
  }

  const MetricIcon = metricIcons[graphMetric];

  return (
    <div className="space-y-6">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ExamCategorySelector tests={tests} value={category} onChange={onCategoryChange} />
        {dashboardTests.length > 0 && <div className="flex flex-wrap items-center gap-3">
        <Select
          value={selectedTestPwId ?? ''}
          onChange={setSelectedTestPwId}
          options={testOptions}
          label="Test:"
        />
        <Select
          value={scope}
          onChange={setScope}
          options={SCOPE_OPTIONS}
          label="Scope:"
        />
        {isAverage && (
          <span className="text-xs text-blue-400 bg-blue-500/10 border border-blue-500/20 px-2 py-1 rounded">
            Showing average across {dashboardTests.length} attempted tests
          </span>
        )}
        </div>}
      </div>

      {dashboardTests.length === 0 ? (
        <div className="rounded-xl border border-slate-700/50 bg-slate-800/30 px-5 py-10 text-center">
          <p className="text-sm font-medium text-slate-300">No attempted tests in this category yet</p>
          <p className="mt-1 text-xs text-slate-500">Unattempted tests remain available in Test History.</p>
        </div>
      ) : <>
      {/* Metric Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8 gap-3">
        {metricRows.map((row) => (
          <MetricCard
            key={row.label}
            label={row.label}
            value={row.value}
          />
        ))}
      </div>

      {/* Graph Section */}
      <Card className="p-4">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <MetricIcon className="text-blue-400" size={18} />
            <h3 className="text-sm font-semibold text-slate-200">
              Tests vs {scope === 'Total' ? 'Total' : scope} {graphMetric}
            </h3>
          </div>
          <Select
            value={graphMetric}
            onChange={setGraphMetric}
            options={METRIC_OPTIONS}
            label="Metric:"
          />
        </div>
        <PerformanceGraph
          points={graphPoints}
          metric={graphMetric}
          onPointClick={(databaseTestId) => {
            const test = tests.find(item => item.id === databaseTestId);
            if (test) onPointClick(test.pw_test_id);
          }}
        />
        {graphMetric === 'Rank' && (
          <p className="text-xs text-slate-500 mt-2 ml-12">
            Note: Better rank appears higher on the graph. Hover to see actual rank values.
          </p>
        )}
      </Card>
      </>}

      {!isOnline && (
        <div className="flex items-center gap-2 text-xs text-amber-400 bg-amber-500/5 border border-amber-500/10 rounded-lg px-3 py-2">
          <AlertCircle size={14} />
          Offline mode — showing cached data. New sync and AI requests are unavailable.
        </div>
      )}
    </div>
  );
}
