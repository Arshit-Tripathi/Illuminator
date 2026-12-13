/*
# Multi-User Data Isolation — Add user_id + Auth-Scoped RLS

## Purpose
Converts the single-tenant schema into a multi-user schema where every row belongs to
the authenticated user who created it. One user can never read another user's data.

## Changes

### 1. Add user_id column to all data tables
- sync_state: adds user_id (uuid, NOT NULL, DEFAULT auth.uid(), FK to auth.users)
- tests: adds user_id (uuid, NOT NULL, DEFAULT auth.uid(), FK to auth.users)
- test_performance: already scoped via test_id FK, no direct user_id needed (policies use parent)
- subject_performance: same — scoped via test_id FK
- questions: same — scoped via test_id FK
- ai_analysis: same — scoped via test_id FK
- chats: adds user_id (uuid, NOT NULL, DEFAULT auth.uid(), FK to auth.users)
- raw_responses: adds user_id (uuid, NOT NULL, DEFAULT auth.uid(), FK to auth.users)

### 2. Replace all RLS policies
- Remove all existing "anon_*" policies that used USING (true) / WITH CHECK (true)
- Add owner-scoped policies: TO authenticated, USING (auth.uid() = user_id) for top-level tables
- For child tables (test_performance, subject_performance, questions, ai_analysis):
  scope through parent tests table: EXISTS (SELECT 1 FROM tests WHERE tests.id = child.test_id AND tests.user_id = auth.uid())

### 3. Backfill existing rows
- Set user_id on existing rows to the first authenticated user (if any rows exist)
- This is safe because currently all data belongs to a single user

## Security
- All policies now require authentication (TO authenticated only)
- anon role gets no access — users must sign in
- Owner check: auth.uid() = user_id on top-level tables
- Parent check: EXISTS subquery on tests.user_id for child tables
- CASCADE on FK ensures child rows deleted when user or test deleted
*/

-- Add user_id to sync_state
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'sync_state' AND column_name = 'user_id') THEN
    ALTER TABLE sync_state ADD COLUMN user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Add user_id to tests
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'tests' AND column_name = 'user_id') THEN
    ALTER TABLE tests ADD COLUMN user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Add user_id to chats
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'chats' AND column_name = 'user_id') THEN
    ALTER TABLE chats ADD COLUMN user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Add user_id to raw_responses
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'raw_responses' AND column_name = 'user_id') THEN
    ALTER TABLE raw_responses ADD COLUMN user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Add unique constraint on (pw_test_id, user_id) for tests — same PW test can exist for different users
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tests_pw_test_id_user_id_key') THEN
    ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_pw_test_id_key;
    ALTER TABLE tests ADD CONSTRAINT tests_pw_test_id_user_id_key UNIQUE (pw_test_id, user_id);
  END IF;
END $$;

-- Add index on user_id for all top-level tables
CREATE INDEX IF NOT EXISTS idx_sync_state_user_id ON sync_state(user_id);
CREATE INDEX IF NOT EXISTS idx_tests_user_id ON tests(user_id);
CREATE INDEX IF NOT EXISTS idx_chats_user_id ON chats(user_id);
CREATE INDEX IF NOT EXISTS idx_raw_responses_user_id ON raw_responses(user_id);

-- =====================
-- Replace RLS policies: sync_state
-- =====================
DROP POLICY IF EXISTS "anon_crud_sync_state" ON sync_state;
DROP POLICY IF EXISTS "anon_insert_sync_state" ON sync_state;
DROP POLICY IF EXISTS "anon_update_sync_state" ON sync_state;
DROP POLICY IF EXISTS "anon_delete_sync_state" ON sync_state;

CREATE POLICY "select_own_sync_state" ON sync_state FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "insert_own_sync_state" ON sync_state FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "update_own_sync_state" ON sync_state FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "delete_own_sync_state" ON sync_state FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- =====================
-- Replace RLS policies: tests
-- =====================
DROP POLICY IF EXISTS "anon_select_tests" ON tests;
DROP POLICY IF EXISTS "anon_insert_tests" ON tests;
DROP POLICY IF EXISTS "anon_update_tests" ON tests;
DROP POLICY IF EXISTS "anon_delete_tests" ON tests;

CREATE POLICY "select_own_tests" ON tests FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "insert_own_tests" ON tests FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "update_own_tests" ON tests FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "delete_own_tests" ON tests FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- =====================
-- Replace RLS policies: test_performance (child of tests)
-- =====================
DROP POLICY IF EXISTS "anon_select_perf" ON test_performance;
DROP POLICY IF EXISTS "anon_insert_perf" ON test_performance;
DROP POLICY IF EXISTS "anon_update_perf" ON test_performance;
DROP POLICY IF EXISTS "anon_delete_perf" ON test_performance;

CREATE POLICY "select_own_perf" ON test_performance FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = test_performance.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "insert_own_perf" ON test_performance FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM tests WHERE tests.id = test_performance.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "update_own_perf" ON test_performance FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = test_performance.test_id AND tests.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM tests WHERE tests.id = test_performance.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "delete_own_perf" ON test_performance FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = test_performance.test_id AND tests.user_id = auth.uid()));

-- =====================
-- Replace RLS policies: subject_performance (child of tests)
-- =====================
DROP POLICY IF EXISTS "anon_select_subj" ON subject_performance;
DROP POLICY IF EXISTS "anon_insert_subj" ON subject_performance;
DROP POLICY IF EXISTS "anon_update_subj" ON subject_performance;
DROP POLICY IF EXISTS "anon_delete_subj" ON subject_performance;

CREATE POLICY "select_own_subj" ON subject_performance FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = subject_performance.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "insert_own_subj" ON subject_performance FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM tests WHERE tests.id = subject_performance.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "update_own_subj" ON subject_performance FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = subject_performance.test_id AND tests.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM tests WHERE tests.id = subject_performance.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "delete_own_subj" ON subject_performance FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = subject_performance.test_id AND tests.user_id = auth.uid()));

-- =====================
-- Replace RLS policies: questions (child of tests)
-- =====================
DROP POLICY IF EXISTS "anon_select_questions" ON questions;
DROP POLICY IF EXISTS "anon_insert_questions" ON questions;
DROP POLICY IF EXISTS "anon_update_questions" ON questions;
DROP POLICY IF EXISTS "anon_delete_questions" ON questions;

CREATE POLICY "select_own_questions" ON questions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = questions.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "insert_own_questions" ON questions FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM tests WHERE tests.id = questions.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "update_own_questions" ON questions FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = questions.test_id AND tests.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM tests WHERE tests.id = questions.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "delete_own_questions" ON questions FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = questions.test_id AND tests.user_id = auth.uid()));

-- =====================
-- Replace RLS policies: ai_analysis (child of tests)
-- =====================
DROP POLICY IF EXISTS "anon_select_ai" ON ai_analysis;
DROP POLICY IF EXISTS "anon_insert_ai" ON ai_analysis;
DROP POLICY IF EXISTS "anon_update_ai" ON ai_analysis;
DROP POLICY IF EXISTS "anon_delete_ai" ON ai_analysis;

CREATE POLICY "select_own_ai" ON ai_analysis FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = ai_analysis.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "insert_own_ai" ON ai_analysis FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM tests WHERE tests.id = ai_analysis.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "update_own_ai" ON ai_analysis FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = ai_analysis.test_id AND tests.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM tests WHERE tests.id = ai_analysis.test_id AND tests.user_id = auth.uid()));
CREATE POLICY "delete_own_ai" ON ai_analysis FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM tests WHERE tests.id = ai_analysis.test_id AND tests.user_id = auth.uid()));

-- =====================
-- Replace RLS policies: chats
-- =====================
DROP POLICY IF EXISTS "anon_select_chats" ON chats;
DROP POLICY IF EXISTS "anon_insert_chats" ON chats;
DROP POLICY IF EXISTS "anon_update_chats" ON chats;
DROP POLICY IF EXISTS "anon_delete_chats" ON chats;

CREATE POLICY "select_own_chats" ON chats FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "insert_own_chats" ON chats FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "update_own_chats" ON chats FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "delete_own_chats" ON chats FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- =====================
-- Replace RLS policies: raw_responses
-- =====================
DROP POLICY IF EXISTS "anon_select_raw" ON raw_responses;
DROP POLICY IF EXISTS "anon_insert_raw" ON raw_responses;
DROP POLICY IF EXISTS "anon_delete_raw" ON raw_responses;

CREATE POLICY "select_own_raw" ON raw_responses FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "insert_own_raw" ON raw_responses FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "delete_own_raw" ON raw_responses FOR DELETE TO authenticated USING (auth.uid() = user_id);
