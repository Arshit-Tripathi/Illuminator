/*
# JEE Test Analyzer — Complete Database Schema

## Purpose
Persistent storage for a personal JEE test-performance analysis system connected to Physics Wallah (PW).
Single-tenant app — no user accounts, no auth. All data is personal to the installation.

## New Tables

1. **sync_state** — Tracks PW synchronization metadata (last sync, status, errors, source hash)
2. **tests** — Normalized test records keyed by PW test_id. Contains test metadata, chronological test_number, attempted state, source hash, and raw PW payload
3. **test_performance** — Overall performance per test (score, rank, percentile, correct/wrong/skipped, accuracy, time)
4. **subject_performance** — Per-subject metrics (Physics, Chemistry, Maths) per test
5. **questions** — Backend-only raw question data per test+question_id. Stores all PW question-level fields including content, options, answers, solutions, difficulty, chapter/topic/subtopic. Never exposed to frontend directly — only through AI retrieval
6. **ai_analysis** — Cached Gemini analysis per test. Keyed by test_id + source_hash + analysis_version + model_id to prevent unnecessary regeneration
7. **chats** — AI chat conversations. test_id is nullable (null = global chat). Only explicitly saved chats are persisted
8. **raw_responses** — Preserves complete raw PW API responses for future extraction without refetching

## Security
- RLS enabled on every table
- Single-tenant: all policies are `TO anon, authenticated` with `USING (true)` / `WITH CHECK (true)` because this is a personal app with no sign-in
- Question data is protected by being excluded from frontend queries, not by RLS (the anon key needs read access for the app to work)

## Important Notes
- PW test_id is the canonical identity (text, unique). Test number is display ordering only.
- Source hashes enable change detection for AI analysis invalidation.
- All time values stored as integer seconds for graph-friendly numeric representation.
- Raw PW payloads stored as JSONB for future extraction.
*/

-- 1. sync_state
CREATE TABLE IF NOT EXISTS sync_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  last_successful_sync timestamptz,
  last_attempted_sync timestamptz,
  status text NOT NULL DEFAULT 'idle',
  error_message text,
  source_hash text,
  tests_discovered int DEFAULT 0,
  tests_new int DEFAULT 0,
  tests_updated int DEFAULT 0,
  tests_failed int DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE sync_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_crud_sync_state" ON sync_state;
CREATE POLICY "anon_crud_sync_state" ON sync_state FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_sync_state" ON sync_state;
CREATE POLICY "anon_insert_sync_state" ON sync_state FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_sync_state" ON sync_state;
CREATE POLICY "anon_update_sync_state" ON sync_state FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_sync_state" ON sync_state;
CREATE POLICY "anon_delete_sync_state" ON sync_state FOR DELETE TO anon, authenticated USING (true);

-- 2. tests
CREATE TABLE IF NOT EXISTS tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pw_test_id text NOT NULL UNIQUE,
  batch_id text NOT NULL DEFAULT 'user-configured',
  mapping_id text,
  test_number int,
  name text NOT NULL,
  test_date date,
  max_marks numeric,
  total_questions int,
  is_attempted boolean NOT NULL DEFAULT false,
  latest_attempt_id text,
  latest_attempt_timestamp timestamptz,
  source_hash text NOT NULL,
  raw_data jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE tests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_tests" ON tests;
CREATE POLICY "anon_select_tests" ON tests FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_tests" ON tests;
CREATE POLICY "anon_insert_tests" ON tests FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_tests" ON tests;
CREATE POLICY "anon_update_tests" ON tests FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_tests" ON tests;
CREATE POLICY "anon_delete_tests" ON tests FOR DELETE TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_tests_test_number ON tests(test_number);
CREATE INDEX IF NOT EXISTS idx_tests_pw_test_id ON tests(pw_test_id);
CREATE INDEX IF NOT EXISTS idx_tests_batch_id ON tests(batch_id);
CREATE INDEX IF NOT EXISTS idx_tests_test_date ON tests(test_date);

-- 3. test_performance
CREATE TABLE IF NOT EXISTS test_performance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id uuid NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  score numeric DEFAULT 0,
  max_marks numeric DEFAULT 0,
  percentage numeric DEFAULT 0,
  rank int DEFAULT 0,
  percentile numeric DEFAULT 0,
  correct int DEFAULT 0,
  wrong int DEFAULT 0,
  skipped int DEFAULT 0,
  attempt_percentage numeric DEFAULT 0,
  accuracy_percentage numeric DEFAULT 0,
  total_time_seconds int DEFAULT 0,
  raw_data jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(test_id)
);

ALTER TABLE test_performance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_perf" ON test_performance;
CREATE POLICY "anon_select_perf" ON test_performance FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_perf" ON test_performance;
CREATE POLICY "anon_insert_perf" ON test_performance FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_perf" ON test_performance;
CREATE POLICY "anon_update_perf" ON test_performance FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_perf" ON test_performance;
CREATE POLICY "anon_delete_perf" ON test_performance FOR DELETE TO anon, authenticated USING (true);

-- 4. subject_performance
CREATE TABLE IF NOT EXISTS subject_performance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id uuid NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  subject text NOT NULL,
  score numeric DEFAULT 0,
  correct int DEFAULT 0,
  wrong int DEFAULT 0,
  skipped int DEFAULT 0,
  accuracy numeric DEFAULT 0,
  attempt_percentage numeric DEFAULT 0,
  time_seconds int DEFAULT 0,
  marks_per_hour numeric,
  raw_data jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(test_id, subject)
);

ALTER TABLE subject_performance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_subj" ON subject_performance;
CREATE POLICY "anon_select_subj" ON subject_performance FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_subj" ON subject_performance;
CREATE POLICY "anon_insert_subj" ON subject_performance FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_subj" ON subject_performance;
CREATE POLICY "anon_update_subj" ON subject_performance FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_subj" ON subject_performance;
CREATE POLICY "anon_delete_subj" ON subject_performance FOR DELETE TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_subj_test_id ON subject_performance(test_id);
CREATE INDEX IF NOT EXISTS idx_subj_subject ON subject_performance(subject);

-- 5. questions (backend-only, never sent to frontend directly)
CREATE TABLE IF NOT EXISTS questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id uuid NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  question_id text NOT NULL,
  raw_data jsonb,
  question_content text,
  options jsonb,
  correct_answer text,
  user_answer text,
  solution text,
  solution_media jsonb,
  question_media jsonb,
  difficulty_code int,
  chapter text,
  topic text,
  subtopic text,
  status text,
  marks numeric,
  time_seconds int,
  subject text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(test_id, question_id)
);

ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_questions" ON questions;
CREATE POLICY "anon_select_questions" ON questions FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_questions" ON questions;
CREATE POLICY "anon_insert_questions" ON questions FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_questions" ON questions;
CREATE POLICY "anon_update_questions" ON questions FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_questions" ON questions;
CREATE POLICY "anon_delete_questions" ON questions FOR DELETE TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_q_test_id ON questions(test_id);
CREATE INDEX IF NOT EXISTS idx_q_question_id ON questions(question_id);
CREATE INDEX IF NOT EXISTS idx_q_subject ON questions(subject);
CREATE INDEX IF NOT EXISTS idx_q_difficulty ON questions(difficulty_code);
CREATE INDEX IF NOT EXISTS idx_q_chapter ON questions(chapter);
CREATE INDEX IF NOT EXISTS idx_q_status ON questions(status);

-- 6. ai_analysis
CREATE TABLE IF NOT EXISTS ai_analysis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id uuid NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  analysis_version int NOT NULL DEFAULT 1,
  model_id text NOT NULL DEFAULT 'gemini-3.7-flash',
  source_hash text NOT NULL,
  deterministic_analysis jsonb,
  ai_analysis jsonb,
  generated_at timestamptz,
  status text NOT NULL DEFAULT 'pending',
  error_message text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(test_id, analysis_version, model_id)
);

ALTER TABLE ai_analysis ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_ai" ON ai_analysis;
CREATE POLICY "anon_select_ai" ON ai_analysis FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_ai" ON ai_analysis;
CREATE POLICY "anon_insert_ai" ON ai_analysis FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_ai" ON ai_analysis;
CREATE POLICY "anon_update_ai" ON ai_analysis FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_ai" ON ai_analysis;
CREATE POLICY "anon_delete_ai" ON ai_analysis FOR DELETE TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_ai_test_id ON ai_analysis(test_id);
CREATE INDEX IF NOT EXISTS idx_ai_status ON ai_analysis(status);

-- 7. chats
CREATE TABLE IF NOT EXISTS chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id uuid REFERENCES tests(id) ON DELETE CASCADE,
  messages jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_saved boolean NOT NULL DEFAULT false,
  title text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE chats ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_chats" ON chats;
CREATE POLICY "anon_select_chats" ON chats FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_chats" ON chats;
CREATE POLICY "anon_insert_chats" ON chats FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_update_chats" ON chats;
CREATE POLICY "anon_update_chats" ON chats FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_chats" ON chats;
CREATE POLICY "anon_delete_chats" ON chats FOR DELETE TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_chats_test_id ON chats(test_id);
CREATE INDEX IF NOT EXISTS idx_chats_saved ON chats(is_saved);

-- 8. raw_responses
CREATE TABLE IF NOT EXISTS raw_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint text NOT NULL,
  test_id text,
  response_data jsonb NOT NULL,
  fetched_at timestamptz DEFAULT now()
);

ALTER TABLE raw_responses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_select_raw" ON raw_responses;
CREATE POLICY "anon_select_raw" ON raw_responses FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "anon_insert_raw" ON raw_responses;
CREATE POLICY "anon_insert_raw" ON raw_responses FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "anon_delete_raw" ON raw_responses;
CREATE POLICY "anon_delete_raw" ON raw_responses FOR DELETE TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_raw_endpoint ON raw_responses(endpoint);
CREATE INDEX IF NOT EXISTS idx_raw_test_id ON raw_responses(test_id);
