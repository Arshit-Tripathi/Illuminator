import type {
  Test, TestPerformance, SubjectPerformance, AiAnalysis,
  Chat, ChatMessage, SyncState, Subject, GraphPoint, GraphMetric,
  TestSummary, GlobalAiContext, DeterministicAnalysis, AiAnalysisContent, TestCategory,
} from '@/types';
import { SUPABASE_ANON_KEY } from '@/lib/config';
import { supabase, ensureSession, EDGE_FUNCTION_BASE } from '@/lib/supabase';

async function parseJson(response: Response, fallback: string): Promise<{ error?: string; [k: string]: unknown }> {
  const text = await response.text();
  try { return JSON.parse(text); } catch { return { error: `${fallback} (HTTP ${response.status}): ${text.slice(0, 300)}` }; }
}

// Get the current user's access token for edge function calls
async function getAuthHeaders(): Promise<Record<string, string>> {
  const session = await ensureSession();
  const token = session?.access_token;
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`,
  };
}

export function getTestExamCategory(test: Test): Exclude<TestCategory, 'all'> | 'other' {
  const maxMarks = Math.round(Number(test.max_marks ?? test.performance?.max_marks ?? 0));
  if (maxMarks === 300) return 'mains';
  if (maxMarks === 180) return 'advanced';
  return 'other';
}

export function filterTestsByCategory(tests: Test[], category: TestCategory): Test[] {
  if (category === 'all') return tests;
  return tests.filter(test => getTestExamCategory(test) === category);
}

// =====================
// PW Sync Configuration
// =====================

export const PW_CONFIG = {
  apiHost: 'https://api.penpencil.co',
  testListEndpoint: '/v3/test-service/tests',
  testResultEndpoint: '/tests/{test_id}/my-result',
  previewTestEndpoint: '/tests/mapping/{mapping_id}/preview-test',
} as const;

// =====================
// Data Access Layer
// =====================

export async function fetchAllTests(): Promise<Test[]> {
  // The performance raw payload is large and unused here, so it is not selected.
  const columns = `
    *,
    performance:test_performance(id, test_id, score, max_marks, percentage, rank, percentile, correct, wrong, skipped, attempt_percentage, accuracy_percentage, total_time_seconds),
    subjects:subject_performance(*),
    ai_analysis:ai_analysis(id, test_id, analysis_version, model_id, source_hash, ai_analysis, generated_at, status, error_message, updated_at)
  `;
  const pageSize = 500;
  const rows: RawTestRow[] = [];
  for (let from = 0; ; from += pageSize) {
    for (let attempt = 0; ; attempt++) {
      const { data, error } = await supabase
        .from('tests')
        .select(columns)
        .order('test_number', { ascending: true })
        .order('id')
        .range(from, from + pageSize - 1);

      if (!error) {
        rows.push(...((data || []) as unknown as RawTestRow[]));
        break;
      }
      const transientFetchFailure = /failed to fetch|networkerror|load failed|quic/i.test(error.message);
      if (!transientFetchFailure || attempt === 1) {
        throw new Error(`Failed to load tests: ${error.message}`);
      }
      // Retry once when the browser drops the HTTP/3 response stream.
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    if (rows.length < from + pageSize) return numberAttempts(mergeSharedAttempts(rows.map(normalizeTest)));
  }
}

// PW lists one attempt under every batch that shares the test, each with its own
// test id. Show it once and keep it visible in all of those batches.
function mergeSharedAttempts(tests: Test[]): Test[] {
  const seen = new Map<string, Test>();
  return tests.filter(test => {
    if (!test.is_attempted || !test.mapping_id) return true;
    const first = seen.get(test.mapping_id);
    if (!first) {
      seen.set(test.mapping_id, test);
      return true;
    }
    first.batches = { ...test.batches, ...first.batches };
    return false;
  });
}

// Test numbers count attempted tests only: 1, 2, 3… in date order.
function numberAttempts(tests: Test[]): Test[] {
  const order = tests
    .filter(test => test.is_attempted)
    .sort((a, b) => (a.test_date || '').localeCompare(b.test_date || '') || a.id.localeCompare(b.id));
  const numbers = new Map(order.map((test, index) => [test.id, index + 1]));
  return tests
    .map(test => ({ ...test, test_number: numbers.get(test.id) ?? 0 }))
    .sort((a, b) => a.test_number - b.test_number);
}

const CURRENT_ANALYSIS_VERSION = 6;

export function needsAnalysis(test: Test): boolean {
  const analysis = test.ai_analysis;
  return test.is_attempted && !!test.performance && (
    !analysis
    || analysis.analysis_version < CURRENT_ANALYSIS_VERSION
    || analysis.status === 'pending'
    || analysis.status === 'stale'
    || analysis.status === 'failed'
  );
}

// The test a question is about, named ("AITS - 2") or numbered ("test 3").
export function findMentionedTest(message: string, tests: Test[]): Test | undefined {
  const text = message.toLowerCase();
  const named = tests
    .filter(test => {
      const name = test.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?<![a-z0-9])${name}(?![a-z0-9])`).test(text);
    })
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (named) return named;
  const number = Number(text.match(/\btest\s*#?\s*(\d+)/)?.[1]);
  return tests.find(test => test.is_attempted && test.test_number === number);
}

export async function fetchTestById(testId: string): Promise<Test | null> {
  const { data, error } = await supabase
    .from('tests')
    .select(`
      *,
      performance:test_performance(*),
      subjects:subject_performance(*),
      ai_analysis:ai_analysis(*)
    `)
    .eq('id', testId)
    .maybeSingle();

  if (error) throw new Error(`Failed to load test: ${error.message}`);
  return data ? normalizeTest(data) : null;
}

export async function fetchTestByPwId(pwTestId: string): Promise<Test | null> {
  const { data, error } = await supabase
    .from('tests')
    .select(`
      *,
      performance:test_performance(*),
      subjects:subject_performance(*),
      ai_analysis:ai_analysis(*)
    `)
    .eq('pw_test_id', pwTestId)
    .maybeSingle();

  if (error) throw new Error(`Failed to load test: ${error.message}`);
  return data ? normalizeTest(data) : null;
}

export async function fetchSyncState(): Promise<SyncState | null> {
  const { data, error } = await supabase
    .from('sync_state')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(`Failed to load sync state: ${error.message}`);
  return data as SyncState | null;
}

export async function fetchSavedChats(testId?: string): Promise<Chat[]> {
  let query = supabase.from('chats').select('*').eq('is_saved', true);
  if (testId) {
    query = query.eq('test_id', testId);
  }
  const { data, error } = await query.order('updated_at', { ascending: false });
  if (error) throw new Error(`Failed to load chats: ${error.message}`);
  return (data || []) as Chat[];
}

export async function saveChat(chatId: string, title?: string): Promise<void> {
  const update: Record<string, unknown> = { is_saved: true, updated_at: new Date().toISOString() };
  if (title) update.title = title;
  const { error } = await supabase.from('chats').update(update).eq('id', chatId);
  if (error) throw new Error(`Failed to save chat: ${error.message}`);
}

export async function deleteChat(chatId: string): Promise<void> {
  const { error } = await supabase.from('chats').delete().eq('id', chatId);
  if (error) throw new Error(`Failed to delete chat: ${error.message}`);
}

export async function createChat(testId: string | null, messages: ChatMessage[]): Promise<string> {
  const { data, error } = await supabase
    .from('chats')
    .insert({ test_id: testId, messages, is_saved: false })
    .select('id')
    .single();
  if (error) throw new Error(`Failed to create chat: ${error.message}`);
  return data.id;
}

export async function updateChatMessages(chatId: string, messages: ChatMessage[]): Promise<void> {
  const { error } = await supabase
    .from('chats')
    .update({ messages, updated_at: new Date().toISOString() })
    .eq('id', chatId);
  if (error) throw new Error(`Failed to update chat: ${error.message}`);
}

// =====================
// Edge Function Calls
// =====================

export interface SyncSource { type: 'batch' | 'series'; id: string; name: string }
export interface SyncSources { sources: SyncSource[]; warnings: string[] }
export interface DiscoverResult { found: number; added: number; attempted: string[]; needsDetail: string[]; warnings: string[] }
export interface DetailsResult { done: number; failed: number; warnings: string[] }

// The sync runs as many short requests so no single one hits the function time limit.
export async function callSync<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${EDGE_FUNCTION_BASE}/pw-sync`, {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(160_000),
  });
  const result = await parseJson(response, 'Sync failed');
  if (!response.ok) throw new Error(String(result.error || `Sync failed (HTTP ${response.status})`));
  return result as unknown as T;
}

export async function triggerAnalysis(testId: string, force = false): Promise<{ status: string; message: string }> {
  const response = await fetch(`${EDGE_FUNCTION_BASE}/gemini-analyze`, {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify({ testId, force }),
    signal: AbortSignal.timeout(130_000),
  });
  const result = await parseJson(response, 'Analysis failed');
  if (!response.ok) throw new Error(String(result.error || 'Analysis failed'));
  return {
    status: typeof result.status === 'string' ? result.status : 'completed',
    message: typeof result.message === 'string' ? result.message : 'Analysis completed',
  };
}

export async function sendChatMessage(
  message: string,
  testId: string | null,
  history: ChatMessage[],
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(`${EDGE_FUNCTION_BASE}/gemini-chat`, {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify({ message, testId, history: history.slice(-12).map(item => ({ ...item, content: item.content.slice(-1800) })) }),
    signal,
  });
  const result = await parseJson(response, 'Chat failed');
  if (!response.ok) throw new Error(String(result.error || 'Chat failed'));
  return result.response as string;
}

// =====================
// Normalization Helpers
// =====================

interface RawTestRow {
  id: string;
  pw_test_id: string;
  batch_id: string;
  mapping_id: string | null;
  test_number: number;
  name: string;
  test_date: string | null;
  max_marks: number | null;
  total_questions: number | null;
  is_attempted: boolean;
  latest_attempt_id: string | null;
  latest_attempt_timestamp: string | null;
  source_hash: string;
  raw_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  // PostgREST may return a one-to-one relationship as an object, while
  // one-to-many relationships are returned as arrays.
  performance: TestPerformance[] | TestPerformance | null;
  subjects: SubjectPerformance[] | null;
  ai_analysis: AiAnalysis[] | null;
}

function normalizeTest(row: RawTestRow): Test {
  const perf = Array.isArray(row.performance) ? row.performance[0] ?? null : row.performance;
  const subjects = (row.subjects || []).map(s => ({
    ...s,
    subject: s.subject as Subject,
  }));
  const ai = row.ai_analysis && row.ai_analysis.length > 0
    ? [...row.ai_analysis].sort((a, b) =>
      b.analysis_version - a.analysis_version ||
      new Date(b.generated_at || 0).getTime() - new Date(a.generated_at || 0).getTime()
    )[0]
    : null;
  return {
    id: row.id,
    pw_test_id: row.pw_test_id,
    batch_id: row.batch_id,
    mapping_id: row.mapping_id,
    test_number: row.test_number,
    name: row.name,
    test_date: row.test_date,
    max_marks: row.max_marks,
    total_questions: row.total_questions,
    is_attempted: row.is_attempted,
    latest_attempt_id: row.latest_attempt_id,
    latest_attempt_timestamp: row.latest_attempt_timestamp,
    source_hash: row.source_hash,
    raw_data: row.raw_data,
    batch_name: String(row.raw_data?._batchName || ''),
    batches: (row.raw_data?._batches as Record<string, string> | undefined)
      ?? { [row.batch_id]: String(row.raw_data?._batchName || row.batch_id) },
    created_at: row.created_at,
    updated_at: row.updated_at,
    performance: perf,
    subjects,
    ai_analysis: ai,
  };
}

// =====================
// Metric Calculations
// =====================

export function getScopedMetric(test: Test, scope: Subject | 'Total', metric: GraphMetric): number {
  if (scope === 'Total') {
    return getOverallMetric(test, metric);
  }
  const subj = test.subjects.find(s => s.subject === scope);
  if (!subj) return 0;
  switch (metric) {
    case 'Score': return subj.score;
    case 'Correct': return subj.correct;
    case 'Wrong': return subj.wrong;
    case 'Skipped': return subj.skipped;
    case 'Time Taken': return subj.time_seconds;
    case 'Rank': return getSubjectNumber(subj.raw_data, ['rank', 'subjectRank', 'sectionRank']);
    case 'Percentile': return getSubjectNumber(subj.raw_data, ['percentile', 'subjectPercentile', 'sectionPercentile']);
    default: return 0;
  }
}

function getSubjectNumber(data: Record<string, unknown> | null, keys: string[]): number {
  if (!data) return 0;
  const wanted = new Set(keys.map(key => key.toLowerCase()));
  const visit = (value: unknown): number => {
    if (!value || typeof value !== 'object') return 0;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = visit(item);
        if (found > 0) return found;
      }
      return 0;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (wanted.has(key.toLowerCase())) {
        const number = typeof child === 'number' ? child : Number(child);
        if (Number.isFinite(number) && number > 0) return number;
      }
    }
    for (const child of Object.values(value as Record<string, unknown>)) {
      const found = visit(child);
      if (found > 0) return found;
    }
    return 0;
  };
  return visit(data);
}

export function getScopedMaxMarks(test: Test, scope: Subject | 'Total'): number {
  if (scope === 'Total') return test.max_marks ?? test.performance?.max_marks ?? 0;
  const subject = test.subjects.find(item => item.subject === scope);
  if (!subject) return 0;
  const sectionMax = getSubjectNumber(subject.raw_data, [
    'maxMarks', 'maximumMarks', 'maxScore', 'fullMarks', 'totalMaxMarks',
  ]);
  if (sectionMax > 0) return sectionMax;
  // JEE tests generally split the total maximum evenly across the three subjects.
  return (test.max_marks ?? test.performance?.max_marks ?? 0) / 3;
}

function getOverallMetric(test: Test, metric: GraphMetric): number {
  if (!test.performance || !test.is_attempted) return 0;
  switch (metric) {
    case 'Score': return test.performance.score;
    case 'Rank': return test.performance.rank;
    case 'Percentile': return test.performance.percentile;
    case 'Correct': return test.performance.correct;
    case 'Wrong': return test.performance.wrong;
    case 'Skipped': return test.performance.skipped;
    case 'Time Taken': return test.performance.total_time_seconds;
    default: return 0;
  }
}

export interface MetricRow {
  label: string;
  value: string;
  raw: number;
}

export function getMetricRow(test: Test, scope: Subject | 'Total'): MetricRow[] {
  const isTotal = scope === 'Total';
  const perf = test.performance;
  const subj = !isTotal ? test.subjects.find(s => s.subject === scope) : null;
  const attempted = test.is_attempted;

  const val = (n: number | null | undefined): string => {
    if (!attempted) return '0';
    if (n === null || n === undefined || isNaN(n)) return '—';
    return Number.isInteger(n) ? n.toString() : n.toFixed(2);
  };

  if (isTotal) {
    return [
      { label: 'Score / Max', value: `${val(perf?.score ?? 0)} / ${val(test.max_marks ?? 0)}`, raw: perf?.score ?? 0 },
      { label: 'Rank', value: attempted ? val(perf?.rank ?? 0) : '0', raw: perf?.rank ?? 0 },
      { label: 'Percentile', value: attempted ? `${val(perf?.percentile ?? 0)}%` : '0%', raw: perf?.percentile ?? 0 },
      { label: 'Correct', value: val(perf?.correct ?? 0), raw: perf?.correct ?? 0 },
      { label: 'Wrong', value: val(perf?.wrong ?? 0), raw: perf?.wrong ?? 0 },
      { label: 'Skipped', value: val(perf?.skipped ?? 0), raw: perf?.skipped ?? 0 },
      { label: 'Accuracy', value: `${val(perf?.accuracy_percentage ?? 0)}%`, raw: perf?.accuracy_percentage ?? 0 },
      { label: 'Time Taken', value: formatDuration(perf?.total_time_seconds ?? 0), raw: perf?.total_time_seconds ?? 0 },
    ];
  }

  return [
    { label: 'Score / Max', value: `${val(subj?.score ?? 0)} / ${val(getScopedMaxMarks(test, scope))}`, raw: subj?.score ?? 0 },
    { label: 'Rank', value: attempted ? val(subj ? getSubjectNumber(subj.raw_data, ['rank', 'subjectRank', 'sectionRank']) || null : null) : '0', raw: subj ? getSubjectNumber(subj.raw_data, ['rank', 'subjectRank', 'sectionRank']) : 0 },
    { label: 'Percentile', value: attempted ? (subj && getSubjectNumber(subj.raw_data, ['percentile', 'subjectPercentile', 'sectionPercentile']) > 0 ? `${val(getSubjectNumber(subj.raw_data, ['percentile', 'subjectPercentile', 'sectionPercentile']))}%` : '—') : '0%', raw: subj ? getSubjectNumber(subj.raw_data, ['percentile', 'subjectPercentile', 'sectionPercentile']) : 0 },
    { label: 'Correct', value: val(subj?.correct ?? 0), raw: subj?.correct ?? 0 },
    { label: 'Wrong', value: val(subj?.wrong ?? 0), raw: subj?.wrong ?? 0 },
    { label: 'Skipped', value: val(subj?.skipped ?? 0), raw: subj?.skipped ?? 0 },
    { label: 'Accuracy', value: `${val(subj?.accuracy ?? 0)}%`, raw: subj?.accuracy ?? 0 },
    { label: 'Time Taken', value: formatDuration(subj?.time_seconds ?? 0), raw: subj?.time_seconds ?? 0 },
  ];
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '0:00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export function calculateAverage(tests: Test[], scope: Subject | 'Total', metric: GraphMetric): number {
  if (tests.length === 0) return 0;
  const values = tests.map(t => getScopedMetric(t, scope, metric));
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function buildGraphPoints(tests: Test[], metric: GraphMetric, scope: Subject | 'Total' = 'Total'): GraphPoint[] {
  const points = tests.flatMap(test => {
    const rawValue = getScopedMetric(test, scope, metric);
    const subjectRankUnavailable = scope !== 'Total' && metric === 'Rank' && rawValue === 0;
    if (subjectRankUnavailable) return [];
    let metricValue = rawValue;
    let displayValue = '';

    if (metric === 'Rank') {
      // Invert rank for visual: better rank (lower number) = higher position
      metricValue = rawValue > 0 ? 1 / rawValue : 0;
      displayValue = test.is_attempted ? (rawValue > 0 ? rawValue.toString() : '—') : '0';
    } else if (metric === 'Time Taken') {
      metricValue = rawValue;
      displayValue = formatDuration(rawValue);
    } else if (metric === 'Percentile') {
      displayValue = test.is_attempted ? `${rawValue.toFixed(1)}%` : '0%';
    } else {
      displayValue = test.is_attempted ? rawValue.toString() : '0';
    }

    return [{
      test_id: test.id,
      test_number: test.test_number,
      date: test.test_date,
      test_name: test.name,
      metric_value: metricValue,
      display_value: displayValue,
      actual_rank: metric === 'Rank' ? (test.is_attempted ? rawValue : null) : null,
      is_attempted: test.is_attempted,
    }];
  });
  return points;
}

export function buildTestSummary(test: Test): TestSummary {
  const perf = test.performance;
  return {
    test_number: test.test_number,
    name: test.name,
    date: test.test_date,
    is_attempted: test.is_attempted,
    score: perf?.score ?? 0,
    max_marks: test.max_marks ?? 0,
    percentage: perf?.percentage ?? 0,
    rank: perf?.rank ?? 0,
    percentile: perf?.percentile ?? 0,
    correct: perf?.correct ?? 0,
    wrong: perf?.wrong ?? 0,
    skipped: perf?.skipped ?? 0,
    accuracy: perf?.accuracy_percentage ?? 0,
    attempt_percentage: perf?.attempt_percentage ?? 0,
    total_time_seconds: perf?.total_time_seconds ?? 0,
  };
}

export function buildGlobalAiContext(tests: Test[]): GlobalAiContext {
  const summaries = tests.map(buildTestSummary);
  const attempted = summaries.filter(t => t.is_attempted);

  const subjectTrends: GlobalAiContext['subject_trends'] = {
    Physics: { scores: [], accuracies: [], averages: [] },
    Chemistry: { scores: [], accuracies: [], averages: [] },
    Maths: { scores: [], accuracies: [], averages: [] },
  };

  tests.forEach(test => {
    test.subjects.forEach(s => {
      const trend = subjectTrends[s.subject];
      if (trend) {
        trend.scores.push(s.score);
        trend.accuracies.push(s.accuracy);
        trend.averages.push(s.marks_per_hour ?? 0);
      }
    });
  });

  let best: TestSummary | null = null;
  let worst: TestSummary | null = null;
  let improvementTrend: GlobalAiContext['improvement_trend'] = 'insufficient_data';

  if (attempted.length >= 2) {
    best = attempted.reduce((max, t) => (t.percentage > max.percentage ? t : max));
    worst = attempted.reduce((min, t) => (t.percentage < min.percentage ? t : min));

    const firstHalf = attempted.slice(0, Math.ceil(attempted.length / 2));
    const secondHalf = attempted.slice(Math.ceil(attempted.length / 2));
    const firstAvg = firstHalf.reduce((s, t) => s + t.percentage, 0) / firstHalf.length;
    const secondAvg = secondHalf.reduce((s, t) => s + t.percentage, 0) / secondHalf.length;
    const diff = secondAvg - firstAvg;
    if (Math.abs(diff) < 2) improvementTrend = 'stable';
    else if (diff > 0) improvementTrend = 'improving';
    else improvementTrend = 'declining';
  }

  return {
    tests: summaries,
    subject_trends: subjectTrends,
    best_test: best,
    worst_test: worst,
    improvement_trend: improvementTrend,
  };
}

// =====================
// Marks/Hour Calculation
// =====================

export function calculateMarksPerHour(score: number, timeSeconds: number): number | null {
  if (timeSeconds <= 0 || score <= 0) return null;
  const hours = timeSeconds / 3600;
  if (hours <= 0) return null;
  return score / hours;
}
