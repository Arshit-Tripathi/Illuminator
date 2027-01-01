// =====================
// Core Domain Types
// =====================

export type Subject = 'Physics' | 'Chemistry' | 'Maths';
export type Scope = 'Total' | Subject;
export type TestCategory = 'mains' | 'advanced' | 'all';
export type GraphMetric = 'Score' | 'Rank' | 'Percentile' | 'Correct' | 'Wrong' | 'Skipped' | 'Time Taken';
export type DifficultyCode = 1 | 2 | 3;
export type Difficulty = 'Easy' | 'Medium' | 'Hard';
export type AnalysisStatus = 'pending' | 'analyzing' | 'completed' | 'failed' | 'stale';
export type View = 'dashboard' | 'tests' | 'ai';
export type SyncStatus = 'idle' | 'syncing' | 'success' | 'partial' | 'failed';

export interface Test {
  id: string;
  pw_test_id: string;
  batch_id: string;
  batch_name?: string;
  batches?: Record<string, string>;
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
  performance: TestPerformance | null;
  subjects: SubjectPerformance[];
  ai_analysis: AiAnalysis | null;
}

export interface TestPerformance {
  id: string;
  test_id: string;
  score: number;
  max_marks: number;
  percentage: number;
  rank: number;
  percentile: number;
  correct: number;
  wrong: number;
  skipped: number;
  attempt_percentage: number;
  accuracy_percentage: number;
  total_time_seconds: number;
  raw_data: Record<string, unknown> | null;
}

export interface SubjectPerformance {
  id: string;
  test_id: string;
  subject: Subject;
  score: number;
  correct: number;
  wrong: number;
  skipped: number;
  accuracy: number;
  attempt_percentage: number;
  time_seconds: number;
  marks_per_hour: number | null;
  raw_data: Record<string, unknown> | null;
}

export interface Question {
  id: string;
  test_id: string;
  question_id: string;
  question_content: string | null;
  options: unknown | null;
  correct_answer: string | null;
  user_answer: string | null;
  solution: string | null;
  solution_media: unknown | null;
  question_media: unknown | null;
  difficulty_code: DifficultyCode | null;
  chapter: string | null;
  topic: string | null;
  subtopic: string | null;
  status: string | null;
  marks: number | null;
  time_seconds: number | null;
  subject: Subject | null;
}

export interface AiAnalysis {
  id: string;
  test_id: string;
  analysis_version: number;
  model_id: string;
  source_hash: string;
  deterministic_analysis: DeterministicAnalysis | null;
  ai_analysis: AiAnalysisContent | null;
  generated_at: string | null;
  status: AnalysisStatus;
  error_message: string | null;
  updated_at?: string | null;
}

export interface DeterministicAnalysis {
  overall: {
    score: number;
    max_marks: number;
    percentage: number;
    rank: number;
    percentile: number;
    correct: number;
    wrong: number;
    skipped: number;
    attempt_percentage: number;
    accuracy_percentage: number;
    total_time_seconds: number;
  };
  subjects: Array<{
    subject: Subject;
    score: number;
    correct: number;
    wrong: number;
    skipped: number;
    accuracy: number;
    attempt_percentage: number;
    time_seconds: number;
    marks_per_hour: number | null;
  }>;
  difficulty_distribution: Record<Difficulty, number>;
  question_count: number;
  topic_performance?: Array<Record<string, string | number | null>>;
  subtopic_performance?: Array<Record<string, string | number | null>>;
  is_attempted: boolean;
}

export interface AiAnalysisContent {
  summary?: string;
  patterns?: string;
  focus_areas?: string;
  next_steps?: string;
  overall_observations?: string[];
  subject_observations?: string[];
  question_difficulty_observations?: string[];
  topic_observations?: string[];
  subtopic_observations?: string[];
  question_level_findings?: string[];
  notable_patterns?: string[];
  strengths?: string[];
  weaknesses?: string[];
  actionable_suggestions?: string[];
  study_plan?: string[];
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export interface Chat {
  id: string;
  test_id: string | null;
  messages: ChatMessage[];
  is_saved: boolean;
  title: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncState {
  id: string;
  last_successful_sync: string | null;
  last_attempted_sync: string | null;
  status: SyncStatus;
  error_message: string | null;
  source_hash: string | null;
  tests_discovered: number;
  tests_new: number;
  tests_updated: number;
  tests_failed: number;
}

// =====================
// Graph Data Types
// =====================

export interface GraphPoint {
  test_id: string;
  test_number: number;
  date: string | null;
  test_name: string;
  metric_value: number;
  display_value: string;
  actual_rank: number | null;
  is_attempted: boolean;
}

// =====================
// AI Context Types
// =====================

export interface TestSummary {
  test_number: number;
  name: string;
  date: string | null;
  is_attempted: boolean;
  score: number;
  max_marks: number;
  percentage: number;
  rank: number;
  percentile: number;
  correct: number;
  wrong: number;
  skipped: number;
  accuracy: number;
  attempt_percentage: number;
  total_time_seconds: number;
}

export interface GlobalAiContext {
  tests: TestSummary[];
  subject_trends: Record<Subject, { scores: number[]; accuracies: number[]; averages: number[] }>;
  best_test: TestSummary | null;
  worst_test: TestSummary | null;
  improvement_trend: 'improving' | 'declining' | 'stable' | 'insufficient_data';
}

// =====================
// Helper Functions
// =====================

export const difficultyCodeToLabel = (code: DifficultyCode | null): Difficulty | '—' => {
  if (code === null) return '—';
  switch (code) {
    case 1: return 'Easy';
    case 2: return 'Medium';
    case 3: return 'Hard';
    default: return '—';
  }
};

export const formatTime = (seconds: number): string => {
  if (!seconds || seconds <= 0) return '0:00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
};

export const formatDate = (date: string | null): string => {
  if (!date) return '—';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '—';
  const dd = d.getDate().toString().padStart(2, '0');
  const mm = (d.getMonth() + 1).toString().padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
};

export const formatNumber = (val: number | null | undefined, decimals = 2): string => {
  if (val === null || val === undefined || isNaN(val)) return '—';
  return Number.isInteger(val) ? val.toString() : val.toFixed(decimals);
};
