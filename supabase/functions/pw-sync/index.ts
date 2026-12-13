// JEE Test Analyzer — PW Sync Edge Function (multi-user, v2)
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const PW_API_HOST = 'https://api.penpencil.co';

// Test lists to sync: exactly two categories, AITS and Other. The PW test list is
// filtered by category + section, so each needs its own request. Results are merged
// and de-duplicated by test id further down.
interface PwSource { name: string; categoryId: string; categorySectionId: string; required: boolean }
function getSources(categoryId: string, categorySectionId: string): PwSource[] {
  return [
    { name: 'AITS', categoryId, categorySectionId, required: true },
    { name: 'Other', categoryId, categorySectionId: 'Other_Tests', required: false },
  ];
}

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Extract user ID from the JWT in the Authorization header
function getUserIdFromRequest(req: Request): string | null {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return null;
  const token = authHeader.replace('Bearer ', '');
  if (!token || token === supabaseServiceKey) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(atob(parts[1]));
    return payload.sub || null;
  } catch {
    return null;
  }
}

interface PwTestItem {
  testId?: string;
  _id?: string;
  id?: string;
  title?: string;
  name?: string;
  testName?: string;
  maxMarks?: number;
  totalMarks?: number;
  totalQuestion?: number;
  totalQuestions?: number;
  questionCount?: number;
  startDate?: string;
  endDate?: string;
  testDate?: string;
  testStartTime?: string;
  testEndTime?: string;
  attempt?: unknown;
  attemptList?: unknown[];
  attempts?: unknown;
  isAttempted?: boolean;
  attempted?: boolean;
  mappingId?: string;
  testMappingId?: string;
  testStudentMappingId?: string;
  testActivityStatus?: string;
  tag1?: string;
  duration?: number;
  totalDuration?: number;
  result?: unknown;
  [key: string]: unknown;
}

interface PwResultData {
  testId?: string;
  _id?: string;
  marks?: number;
  score?: number;
  totalMarks?: number;
  maxMarks?: number;
  rank?: number;
  percentile?: number | string;
  totalCorrect?: number;
  correct?: number;
  totalWrong?: number;
  wrong?: number;
  totalUnanswered?: number;
  unanswered?: number;
  skipped?: number;
  totalAttempted?: number;
  attempted?: number;
  accuracy?: number;
  timeTaken?: number;
  totalTime?: number;
  duration?: number;
  subjectWiseData?: unknown[];
  subjectStats?: unknown[];
  subjects?: unknown[];
  questionData?: unknown[];
  questions?: unknown[];
  result?: unknown;
  [key: string]: unknown;
}

function deepFind(obj: unknown, keys: string[]): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    if (key in (obj as Record<string, unknown>)) {
      return (obj as Record<string, unknown>)[key];
    }
  }
  for (const value of Object.values(obj as Record<string, unknown>)) {
    if (value && typeof value === 'object') {
      const found = deepFind(value, keys);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function deepFindAll(obj: unknown, key: string, results: unknown[] = []): unknown[] {
  if (!obj || typeof obj !== 'object') return results;
  if (Array.isArray(obj)) {
    obj.forEach(item => deepFindAll(item, key, results));
    return results;
  }
  if (key in (obj as Record<string, unknown>)) {
    const val = (obj as Record<string, unknown>)[key];
    if (Array.isArray(val)) results.push(...val);
    else results.push(val);
  }
  for (const value of Object.values(obj as Record<string, unknown>)) {
    if (value && typeof value === 'object') {
      deepFindAll(value, key, results);
    }
  }
  return results;
}

function getString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val);
}

function getNumber(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
  return isNaN(n) ? 0 : n;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function localizedText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  const record = asRecord(value);
  const texts = asRecord(record.texts);
  return getString(texts.en ?? texts.hi ?? record.en ?? record.hi ?? record.text ?? record.value);
}

function pwImageUrl(value: unknown): string | null {
  const record = asRecord(value);
  const directUrl = getString(record.url || record.src);
  if (directUrl.startsWith('https://')) return directUrl;
  const baseUrl = getString(record.baseUrl);
  const key = getString(record.key);
  return baseUrl && key ? `${baseUrl.replace(/\/$/, '')}/${key.replace(/^\//, '')}` : null;
}

function getImageUrls(value: unknown): string[] {
  const record = asRecord(value);
  const urls: string[] = [];
  const imageIds = asRecord(record.imageIds);
  for (const localized of Object.values(imageIds)) {
    const url = pwImageUrl(localized);
    if (url) urls.push(url);
  }
  for (const key of ['imageUrl', 'image', 'url']) {
    const url = pwImageUrl(record[key]);
    if (url) urls.push(url);
  }
  return [...new Set(urls)];
}

function optionLabel(option: unknown): string {
  const record = asRecord(option);
  const optionText = localizedText(record.texts ?? record.text ?? record.value);
  const imageUrls = getImageUrls(record);
  return [optionText, ...imageUrls.map(url => `[image: ${url}]`)].filter(Boolean).join(' ');
}

// PW wraps result fields differently across test types and API versions. Read a
// metric from the result payload itself or its nested result/attempt containers.
function getResultNumber(data: PwResultData, keys: string[]): number {
  for (const key of keys) {
    const value = deepFind(data, [key]);
    if (value !== undefined && value !== null && typeof value !== 'object') return getNumber(value);
  }
  return 0;
}

function getPwTestId(item: PwTestItem): string {
  return getString(item.testId || item._id || item.id);
}

function getTestName(item: PwTestItem): string {
  return getString(item.title || item.name || item.testName || 'Unknown Test');
}

function getTestDate(item: PwTestItem): string | null {
  const dateStr = getString(item.testDate || item.startDate || item.testStartTime || item.startTime);
  if (!dateStr) return null;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    return d.toISOString().split('T')[0];
  } catch {
    return null;
  }
}

function getMaxMarks(item: PwTestItem): number {
  return getNumber(item.maxMarks || item.totalMarks);
}

function getTotalQuestions(item: PwTestItem): number {
  return getNumber(item.totalQuestion || item.totalQuestions || item.questionCount);
}

function getMappingId(item: PwTestItem): string | null {
  const value = item.mappingId || item.testMappingId || item.testStudentMappingId || deepFind(item, ['mappingId', 'testMappingId', 'testStudentMappingId']);
  const mid = getString(asRecord(value)._id || asRecord(value).id || value);
  return mid || null;
}

function isAttempted(item: PwTestItem): boolean {
  // In the PW test-list response, `attempts` is a numeric count, not an array.
  if (getNumber(deepFind(item, ['attempts', 'attemptCount', 'totalAttempts'])) > 0) return true;

  // PW sometimes reports a stale/false top-level flag while storing the actual
  // attempt under a nested test/user/result object. Positive evidence anywhere
  // in the response must take precedence over that flag.
  const hasNestedAttempt = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value)) return value.some(hasNestedAttempt);

    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const normalizedKey = key.toLowerCase();
      if (['isattempted', 'attempted', 'hasattempted'].includes(normalizedKey)) {
        if (child === true || child === 1 || (typeof child === 'string' && child.toLowerCase() === 'true')) return true;
      }
      if (['attemptlist', 'attempts', 'attempthistory', 'myattempts', 'studentattempts'].includes(normalizedKey)) {
        if (typeof child === 'number' && child > 0) return true;
        if (typeof child === 'string' && Number(child) > 0) return true;
        if (Array.isArray(child) && child.length > 0) return true;
        if (child && typeof child === 'object' && hasNestedAttempt(child)) return true;
      }
      if (['attemptid', 'attempt_id', 'submittedat', 'submittime', 'attempttime'].includes(normalizedKey)) {
        if (child !== null && child !== undefined && child !== '') return true;
      }
      if (child && typeof child === 'object' && hasNestedAttempt(child)) return true;
    }
    return false;
  };

  if (hasNestedAttempt(item)) return true;
  const activityStatus = getString(deepFind(item, ['testActivityStatus'])).toLowerCase();
  const resultTag = getString(deepFind(item, ['tag1'])).toLowerCase();
  if (['finished', 'submitted', 'evaluated', 'resultdeclared'].includes(activityStatus)) return true;
  if (resultTag === 'resultdeclared') return true;
  if (item.isAttempted !== undefined) return item.isAttempted === true || item.isAttempted === 1 || item.isAttempted === 'true';
  if (item.attempted !== undefined) return item.attempted === true || item.attempted === 1 || item.attempted === 'true';
  return false;
}

function getAttemptInfo(item: PwTestItem): { attemptId: string | null; attemptTimestamp: string | null } {
  const attempts = (item.attemptList || item.attempts) as unknown[];
  if (Array.isArray(attempts) && attempts.length > 0) {
    const latest = attempts[attempts.length - 1] as Record<string, unknown>;
    return {
      attemptId: getString(latest._id || latest.attemptId || latest.id),
      attemptTimestamp: getString(latest.attemptTime || latest.createdAt || latest.submittedAt || latest.endTime),
    };
  }
  return { attemptId: null, attemptTimestamp: null };
}

function computeSourceHash(data: unknown): string {
  const str = JSON.stringify(data);
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16);
}

function parseDurationToSeconds(val: unknown): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return Math.round(val);
  if (typeof val === 'string') {
    const parts = val.split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    const n = Number(val);
    if (!isNaN(n)) return Math.round(n);
  }
  return 0;
}

function normalizeSubjectName(raw: string): 'Physics' | 'Chemistry' | 'Maths' | null {
  const lower = raw.toLowerCase().trim();
  if (lower === 'physics' || lower === 'phy') return 'Physics';
  if (lower === 'chemistry' || lower === 'chem') return 'Chemistry';
  if (lower === 'maths' || lower === 'math' || lower === 'mathematics') return 'Maths';
  return null;
}

function parseSubjectStats(resultData: PwResultData): Array<{
  subject: 'Physics' | 'Chemistry' | 'Maths';
  score: number; correct: number; wrong: number; skipped: number;
  accuracy: number; attempt_percentage: number; time_seconds: number; marks_per_hour: number | null;
  raw_data: Record<string, unknown>;
}> {
  const rawSubjects = resultData.subjectWiseData || resultData.subjectStats || resultData.subjects || resultData.sections || [];
  const results: Array<{
    subject: 'Physics' | 'Chemistry' | 'Maths';
    score: number; correct: number; wrong: number; skipped: number;
    accuracy: number; attempt_percentage: number; time_seconds: number; marks_per_hour: number | null;
    raw_data: Record<string, unknown>;
  }> = [];

  if (Array.isArray(rawSubjects)) {
    for (const raw of rawSubjects) {
      const subjName = deepFind(raw, ['subject', 'subjectName', 'name']) as string;
      const normalized = normalizeSubjectName(getString(subjName));
      if (!normalized) continue;

      const score = getNumber(deepFind(raw, ['userScore', 'marks', 'score', 'obtainedMarks', 'totalScore', 'correctScore']));
      const correct = getNumber(deepFind(raw, ['correctQuestions', 'correct', 'totalCorrect', 'correctCount']));
      const wrong = getNumber(deepFind(raw, ['inCorrectQuestions', 'incorrectQuestions', 'wrong', 'totalWrong', 'wrongCount']));
      const skipped = getNumber(deepFind(raw, ['unAttemptedQuestions', 'unanswered', 'totalUnanswered', 'skipped', 'totalSkipped']));
      const attempted = correct + wrong;
      const total = attempted + skipped;
      const accuracy = attempted > 0 ? (correct / attempted) * 100 : 0;
      const attemptPct = total > 0 ? (attempted / total) * 100 : 0;
      const timeSeconds = parseDurationToSeconds(deepFind(raw, ['timeTaken', 'time', 'totalTime', 'duration']));
      const marksPerHour = timeSeconds > 0 && score > 0 ? score / (timeSeconds / 3600) : null;

      results.push({
        subject: normalized,
        score, correct, wrong, skipped,
        accuracy: Math.round(accuracy * 100) / 100,
        attempt_percentage: Math.round(attemptPct * 100) / 100,
        time_seconds: timeSeconds,
        marks_per_hour: marksPerHour !== null ? Math.round(marksPerHour * 100) / 100 : null,
        raw_data: raw as Record<string, unknown>,
      });
    }
  }

  return results;
}

function parseQuestions(resultData: PwResultData, testId: string): Array<Record<string, unknown>> {
  const idNames = new Map<string, string>();
  const collectIdNames = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(collectIdNames);
      return;
    }
    const record = value as Record<string, unknown>;
    for (const [key, child] of Object.entries(record)) {
      if (key.endsWith('Id') && child && typeof child === 'object') {
        const idRecord = child as Record<string, unknown>;
        if (idRecord._id && idRecord.name) idNames.set(String(idRecord._id), String(idRecord.name));
      }
      collectIdNames(child);
    }
  };
  collectIdNames(resultData);

  const rawQuestions = resultData.questionData || resultData.questions || [];
  const allQuestionArrays = deepFindAll(resultData, 'questions') as unknown[];
  const questionArrays = deepFindAll(resultData, 'questionData') as unknown[];

  const allQs: unknown[] = [];
  if (Array.isArray(rawQuestions)) allQs.push(...rawQuestions);
  // deepFindAll returns the contents of matching arrays, so these values are
  // usually individual question objects (not arrays). Preserve both shapes
  // because PW responses vary between wrapped and nested question payloads.
  for (const item of allQuestionArrays) {
    if (Array.isArray(item)) allQs.push(...item);
    else allQs.push(item);
  }
  for (const item of questionArrays) {
    if (Array.isArray(item)) allQs.push(...item);
    else allQs.push(item);
  }

  const seen = new Set<string>();
  const results: Array<Record<string, unknown>> = [];

  for (const q of allQs) {
    if (!q || typeof q !== 'object') continue;
    const qObj = q as Record<string, unknown>;
    const question = asRecord(qObj.question);
    const yourResult = asRecord(qObj.yourResult);
    const numberValue = getNumber(question.questionNumber || qObj.questionNumber || qObj.number);
    const qId = getString(
      question._id || question.questionId || question.question_id || question.qid ||
      qObj._id || qObj.questionId || qObj.question_id || qObj.id || qObj.qid ||
      (numberValue > 0 ? `${testId}:q${numberValue}` : ''),
    );
    if (!qId || seen.has(qId)) continue;
    seen.add(qId);

    const difficulty = getNumber(question.difficulty || question.difficultyLevel || question.level || qObj.difficulty || qObj.difficultyLevel || qObj.level);
    const subjectValue = question.subject || question.subjectName || question.subjectId || qObj.subject || qObj.subjectName || question.sectionId || qObj.sectionId;
    const subjectKey = getString(asRecord(subjectValue)._id || subjectValue);
    const subjectRaw = getString(asRecord(subjectValue).name || idNames.get(subjectKey) || subjectValue || deepFind(qObj, ['subjectName']));
    const status = getString(yourResult.status || qObj.status || qObj.answerStatus || qObj.isCorrect);
    const options = Array.isArray(question.options) ? question.options : Array.isArray(qObj.options) ? qObj.options : [];
    const optionMap = new Map<string, string>();
    options.forEach(option => {
      const item = asRecord(option);
      const label = optionLabel(option);
      for (const id of [item._id, item.optionId, item.id]) if (id) optionMap.set(String(id), label || String(id));
    });
    const answerText = (ids: unknown, fallback: unknown) => {
      if (typeof fallback === 'string' && fallback.trim()) return fallback;
      if (!Array.isArray(ids)) return '';
      return ids.map(id => optionMap.get(String(id)) || String(id)).join(', ');
    };
    const questionImages = getImageUrls(question);
    const solutionDescriptions = Array.isArray(question.solutionDescription) ? question.solutionDescription : [];
    const solutionImages = solutionDescriptions.flatMap(item => getImageUrls(item));
    const solutionVideos = solutionDescriptions.flatMap(item => {
      const itemRecord = asRecord(item);
      const videos = asRecord(itemRecord.videos);
      return Object.values(videos).map(video => getString(asRecord(video).videoUrl)).filter(Boolean);
    });
    const questionText = localizedText(question.texts ?? question.questionText ?? question.statement ?? question.title);
    const markedText = getString(yourResult.markedSolutionText);

    results.push({
      test_id: testId,
      question_id: qId,
      raw_data: qObj,
      question_content: questionText || (questionImages.length ? '[Question is provided as an image]' : null),
      options: options.map((option, index) => ({
        id: getString(asRecord(option)._id || asRecord(option).optionId || asRecord(option).id),
        label: String.fromCharCode(65 + index),
        text: optionLabel(option),
      })),
      correct_answer: answerText(question.solutions, question.correctAnswer || question.answer || question.rightAnswer) || null,
      user_answer: markedText || answerText(yourResult.markedSolutions, qObj.userAnswer || qObj.selectedAnswer || qObj.markedAnswer) || null,
      solution: localizedText(question.solution || question.explanation || question.answerExplanation) || null,
      solution_media: { image_urls: [...new Set(solutionImages)], video_urls: [...new Set(solutionVideos)] },
      question_media: { image_urls: questionImages },
      difficulty_code: difficulty > 0 ? difficulty : null,
      chapter: getString(asRecord(question.chapterId).name || idNames.get(getString(question.chapterId)) || question.chapterName || deepFind(qObj, ['chapterName'])) || null,
      topic: getString(asRecord(question.topicId).name || idNames.get(getString(question.topicId)) || question.topicName || deepFind(qObj, ['topicName'])) || null,
      subtopic: getString(asRecord(question.subTopicId).name || idNames.get(getString(question.subTopicId)) || question.subTopicName || deepFind(qObj, ['subTopicName'])) || null,
      status: status || null,
      marks: getNumber(question.positiveMarks || question.maxMarks || qObj.marks || qObj.positiveMarks || qObj.maxMarks) || null,
      time_seconds: parseDurationToSeconds(yourResult.timeTaken || qObj.timeTaken || qObj.timeSpent || qObj.duration) || null,
      subject: normalizeSubjectName(subjectRaw),
    });
  }

  return results;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const userId = getUserIdFromRequest(req);
    if (!userId) {
      return new Response(
        JSON.stringify({ error: 'Authentication required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const body = await req.json();
    const pwAuthToken = body.pwAuthToken;
    const batchId = typeof body.batchId === 'string' ? body.batchId.trim() : '';
    const categoryId = typeof body.categoryId === 'string' ? body.categoryId.trim() : '';
    const categorySectionId = typeof body.categorySectionId === 'string' ? body.categorySectionId.trim() : '';

    if (!pwAuthToken || !batchId || !categoryId || !categorySectionId) {
      return new Response(
        JSON.stringify({ error: 'PW session and your batch, category, and section IDs are required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // Update sync state to syncing
    await supabase.from('sync_state').insert({
      status: 'syncing',
      last_attempted_sync: new Date().toISOString(),
      user_id: userId,
    });

    // Step 1: Fetch all tests from the batch
    const sources = getSources(categoryId, categorySectionId);
    const allPwTests: PwTestItem[] = [];
    const sourceCounts: Record<string, number | string> = {};

    for (const src of sources) {
      let url = `${PW_API_HOST}/v3/test-service/tests?testType=All&testStatus=All&attemptStatus=All&batchId=${encodeURIComponent(batchId)}&isSubjective=false`;
      url += `&categoryId=${src.categoryId}&categorySectionId=${src.categorySectionId}`;
      url += '&isPurchased=true';

      let page = 1;
      const maxPages = 20;
      let count = 0;
      try {
        while (page <= maxPages) {
          const response = await fetch(`${url}&page=${page}`, {
            headers: {
              'Authorization': `Bearer ${pwAuthToken}`,
              'Client-id': 'WEB',
              'Content-Type': 'application/json',
            },
          });

          if (!response.ok) {
            const errText = await response.text();
            if (page === 1) throw new Error(`PW API returned ${response.status}: ${errText.slice(0, 200)}`);
            break;
          }

          const pwResponse = await response.json();
          const testData = pwResponse.data || pwResponse;
          const tests = testData.tests || testData.testList || testData || [];

          if (!Array.isArray(tests) || tests.length === 0) break;

          allPwTests.push(...(tests as PwTestItem[]));
          count += tests.length;

          if (tests.length < 20) break;
          page++;
        }
        sourceCounts[src.name] = count;
      } catch (err) {
        if (src.required) throw err;
        sourceCounts[src.name] = `skipped: ${err instanceof Error ? err.message : 'error'}`;
      }
    }

    // Store raw response
    await supabase.from('raw_responses').insert({
      endpoint: '/v3/test-service/tests',
      response_data: { tests: allPwTests },
      user_id: userId,
    });

    // Step 2: Deduplicate by PW test_id, keep latest attempt
    const testMap = new Map<string, PwTestItem>();
    for (const item of allPwTests) {
      const testId = getPwTestId(item);
      if (!testId) continue;
      const existing = testMap.get(testId);
      if (!existing) {
        testMap.set(testId, item);
      } else {
        // Keep the one with the latest attempt
        const existingAttempt = getAttemptInfo(existing);
        const newAttempt = getAttemptInfo(item);
        if (newAttempt.attemptTimestamp && (!existingAttempt.attemptTimestamp || newAttempt.attemptTimestamp > existingAttempt.attemptTimestamp)) {
          testMap.set(testId, item);
        }
      }
    }

    // Step 3: Sort chronologically by date
    const sortedTests = Array.from(testMap.values()).sort((a, b) => {
      const dateA = getTestDate(a) || '';
      const dateB = getTestDate(b) || '';
      return dateA.localeCompare(dateB);
    });

    // Step 4: Fetch existing tests from DB to compare (scoped to this user)
    const { data: existingTests } = await supabase
      .from('tests')
      .select('id, pw_test_id, source_hash, is_attempted')
      .eq('user_id', userId);

    const existingMap = new Map<string, { id: string; source_hash: string; is_attempted: boolean }>();
    (existingTests || []).forEach((t: { id: string; pw_test_id: string; source_hash: string; is_attempted: boolean }) => {
      existingMap.set(t.pw_test_id, { id: t.id, source_hash: t.source_hash, is_attempted: t.is_attempted });
    });

    let newCount = 0;
    let updatedCount = 0;
    let failedCount = 0;
    const testsToAnalyze: string[] = [];

    // Step 5: Process each test
    for (let i = 0; i < sortedTests.length; i++) {
      const item = sortedTests[i];
      const pwTestId = getPwTestId(item);
      const testName = getTestName(item);
      const testDate = getTestDate(item);
      const maxMarks = getMaxMarks(item);
      const totalQs = getTotalQuestions(item);
      const mappingId = getMappingId(item);
      const attempted = isAttempted(item);
      const attemptInfo = getAttemptInfo(item);
      let sourceHash = computeSourceHash(item);

      const testNumber = i + 1;
      const existing = existingMap.get(pwTestId);

      try {
        // Fetch result data if attempted
        let resultData: PwResultData | null = null;
        if (attempted) {
          try {
            const mapQuery = mappingId ? `&testMappingId=${mappingId}` : '';
            const resultUrl = `${PW_API_HOST}/v3/test-service/tests/${pwTestId}/my-result?testId=${pwTestId}${mapQuery}`;
            let resultResponse = await fetch(resultUrl, {
              headers: {
                'Authorization': `Bearer ${pwAuthToken}`,
                'Client-id': 'WEB',
                'Content-Type': 'application/json',
              },
            });
            if (!resultResponse.ok) {
              // Fallback to the older result URL shape
              resultResponse = await fetch(`${PW_API_HOST}/tests/${pwTestId}/my-result`, {
                headers: {
                  'Authorization': `Bearer ${pwAuthToken}`,
                  'Client-id': 'WEB',
                  'Content-Type': 'application/json',
                },
              });
            }
            if (resultResponse.ok) {
              const resultJson = await resultResponse.json();
              resultData = (resultJson.data || resultJson) as PwResultData;
              await supabase.from('raw_responses').insert({
                endpoint: '/tests/my-result',
                test_id: pwTestId,
                response_data: resultJson,
                user_id: userId,
              });
            }
          } catch (err) {
            console.error(`Failed to fetch result for test ${pwTestId}:`, err);
          }
        }

        // Fetch preview/question data
        let previewData: Record<string, unknown> | null = null;
        let previewHttpStatus: number | null = null;
        let previewFailure: string | null = null;
        if (mappingId) {
          try {
            // The current PW API route is versioned under test-service. The
            // legacy /tests/mapping route returns 404 MONGOOSE_UPGRADE_ERROR.
            const previewUrl = `${PW_API_HOST}/v3/test-service/tests/mapping/${mappingId}/preview-test`;
            const previewResponse = await fetch(previewUrl, {
              headers: {
                'Authorization': `Bearer ${pwAuthToken}`,
                'Client-id': 'WEB',
                'Content-Type': 'application/json',
              },
            });
            previewHttpStatus = previewResponse.status;
            if (previewResponse.ok) {
              previewData = await previewResponse.json();
              await supabase.from('raw_responses').insert({
                endpoint: '/tests/mapping/preview-test',
                test_id: pwTestId,
                response_data: previewData,
                user_id: userId,
              });
            } else {
              previewFailure = (await previewResponse.text()).slice(0, 800);
              console.warn(`PW preview request failed for ${pwTestId}: HTTP ${previewHttpStatus} ${previewFailure}`);
            }
          } catch (err) {
            previewFailure = err instanceof Error ? err.message : String(err);
            console.error(`Failed to fetch preview for test ${pwTestId}:`, previewFailure);
          }
        } else {
          previewFailure = 'No mappingId found on the PW test item';
        }

        // Calculate performance metrics
        let performance: Record<string, unknown> | null = null;
        let subjectStats: Array<Record<string, unknown>> = [];
        let questions: Array<Record<string, unknown>> = [];

        if (resultData) {
          // The test result includes aggregate/average scores alongside the
          // student's own result. Prefer yourPerformance to avoid storing the
          // class average as this student's score.
          const yourPerformance = deepFind(resultData, ['yourPerformance']) as Record<string, unknown> | undefined;
          const personalResult = yourPerformance || resultData;
          const score = getResultNumber(personalResult, ['userScore', 'marks', 'score', 'obtainedMarks', 'totalMarksObtained']);
          const rank = getResultNumber(resultData, ['rank', 'allIndiaRank', 'air']);
          const percentile = getResultNumber(resultData, ['percentile']);
          const correct = getResultNumber(personalResult, ['correctQuestions', 'totalCorrect', 'correct', 'correctCount']);
          const wrong = getResultNumber(personalResult, ['inCorrectQuestions', 'incorrectQuestions', 'totalWrong', 'wrong', 'wrongCount']);
          const skipped = getResultNumber(personalResult, ['unAttemptedQuestions', 'totalUnanswered', 'unanswered', 'skipped', 'totalSkipped']);
          const totalAttempted = getResultNumber(personalResult, ['attemptedQuestions', 'totalAttempted']) || correct + wrong;
          const totalQ = getResultNumber(personalResult, ['totalQuestions']) || correct + wrong + skipped;
          const maxM = getResultNumber(resultData, ['totalMarks', 'maxMarks', 'maximumMarks']) || maxMarks;
          const timeSeconds = parseDurationToSeconds(
            personalResult.timeTaken ?? personalResult.totalTime ?? personalResult.duration ??
            deepFind(personalResult, ['timeTaken', 'totalTime', 'duration', 'timeSpent']),
          );
          const percentage = maxM > 0 ? (score / maxM) * 100 : 0;
          const attemptPct = totalQ > 0 ? (totalAttempted / totalQ) * 100 : 0;
          const accuracyPct = totalAttempted > 0 ? (correct / totalAttempted) * 100 : 0;

          performance = {
            score: Math.round(score * 100) / 100,
            max_marks: Math.round(maxM * 100) / 100,
            percentage: Math.round(percentage * 100) / 100,
            rank,
            percentile: Math.round(percentile * 100) / 100,
            correct,
            wrong,
            skipped,
            attempt_percentage: Math.round(attemptPct * 100) / 100,
            accuracy_percentage: Math.round(accuracyPct * 100) / 100,
            total_time_seconds: timeSeconds,
            raw_data: resultData,
          };

          subjectStats = parseSubjectStats(resultData);

          // Parse questions from result data and preview data
          questions = parseQuestions(resultData, pwTestId);
          if (questions.length === 0 && previewData) {
            questions = parseQuestions(previewData as PwResultData, pwTestId);
          }
        } else if (previewData) {
          questions = parseQuestions(previewData as PwResultData, pwTestId);
        }

        // Include persisted result and question details in the analysis cache
        // key so changed answer/topic/question data triggers a fresh analysis.
        const performanceForHash = performance
          ? Object.fromEntries(Object.entries(performance).filter(([key]) => key !== 'raw_data'))
          : null;
        const subjectsForHash = subjectStats.map(({ raw_data: _rawData, ...subject }) => subject);
        const questionsForHash = questions.map(({ raw_data: _rawData, ...question }) => question);
        sourceHash = computeSourceHash({ item, attemptInfo, performance: performanceForHash, subjects: subjectsForHash, questions: questionsForHash });

        // Insert or update test
        let testDbId: string;

        if (existing) {
          testDbId = existing.id;
          const needsUpdate = existing.source_hash !== sourceHash || existing.is_attempted !== attempted;

          await supabase.from('tests').update({
            test_number: testNumber,
            name: testName,
            test_date: testDate,
            max_marks: maxMarks,
            total_questions: totalQs,
            is_attempted: attempted,
            mapping_id: mappingId,
            latest_attempt_id: attemptInfo.attemptId,
            latest_attempt_timestamp: attemptInfo.attemptTimestamp,
            source_hash: sourceHash,
            raw_data: item,
            updated_at: new Date().toISOString(),
          }).eq('id', testDbId);

          if (needsUpdate) {
            updatedCount++;
            testsToAnalyze.push(testDbId);
          }
        } else {
          const { data: newTest, error: insertError } = await supabase.from('tests').insert({
            pw_test_id: pwTestId,
            batch_id: batchId,
            mapping_id: mappingId,
            test_number: testNumber,
            name: testName,
            test_date: testDate,
            max_marks: maxMarks,
            total_questions: totalQs,
            is_attempted: attempted,
            latest_attempt_id: attemptInfo.attemptId,
            latest_attempt_timestamp: attemptInfo.attemptTimestamp,
            source_hash: sourceHash,
            raw_data: item,
            user_id: userId,
          }).select('id').single();

          if (insertError) throw insertError;
          testDbId = newTest.id;
          newCount++;
          testsToAnalyze.push(testDbId);
        }

        // Update performance
        if (performance) {
          // Delete old and insert new (upsert)
          await supabase.from('test_performance').delete().eq('test_id', testDbId);
          await supabase.from('test_performance').insert({ ...performance, test_id: testDbId });
        } else if (!attempted) {
          // Unattempted — insert zero performance
          await supabase.from('test_performance').delete().eq('test_id', testDbId);
          await supabase.from('test_performance').insert({
            test_id: testDbId,
            score: 0, max_marks: maxMarks, percentage: 0, rank: 0, percentile: 0,
            correct: 0, wrong: 0, skipped: 0, attempt_percentage: 0, accuracy_percentage: 0,
            total_time_seconds: 0,
          });
        }

        // Update subject performance
        await supabase.from('subject_performance').delete().eq('test_id', testDbId);
        if (subjectStats.length > 0) {
          const subjInserts = subjectStats.map(s => ({ ...s, test_id: testDbId }));
          await supabase.from('subject_performance').insert(subjInserts);
        }

        // Replace question rows only when PW returned parseable details. A
        // transient preview/API shape failure must not erase previously saved
        // question data.
        let savedQuestionCount = 0;
        if (questions.length > 0) {
          const { error: deleteQuestionsError } = await supabase.from('questions').delete().eq('test_id', testDbId);
          if (deleteQuestionsError) throw new Error(`Could not clear old question rows for ${pwTestId}: ${deleteQuestionsError.message}`);
          const qInserts = questions.map(q => ({ ...q, test_id: testDbId }));
          // Insert in batches of 50
          for (let j = 0; j < qInserts.length; j += 50) {
            const { error: insertQuestionsError } = await supabase.from('questions').insert(qInserts.slice(j, j + 50));
            if (insertQuestionsError) throw new Error(`Could not save question rows for ${pwTestId}: ${insertQuestionsError.message}`);
            savedQuestionCount += Math.min(50, qInserts.length - j);
          }
        }
        console.info('PW question sync result', JSON.stringify({
          pwTestId,
          testDbId,
          testNumber,
          mappingId,
          attempted,
          resultFetched: !!resultData,
          resultQuestionCandidates: resultData ? deepFindAll(resultData, 'questions').length : 0,
          previewFetched: !!previewData,
          previewHttpStatus,
          previewFailure,
          parsedQuestionCount: questions.length,
          savedQuestionCount,
        }));

        // Invalidate AI analysis if source changed
        if (existing && existing.source_hash !== sourceHash) {
          await supabase.from('ai_analysis')
            .update({ status: 'stale' })
            .eq('test_id', testDbId);
        }

      } catch (err) {
        console.error(`Failed to process test ${pwTestId}:`, err);
        failedCount++;
      }
    }

    // Renumber all tests to ensure chronological order (scoped to this user)
    const { data: allDbTests } = await supabase
      .from('tests')
      .select('id, pw_test_id, test_date')
      .eq('user_id', userId)
      .order('test_date', { ascending: true, nullsFirst: true });

    if (allDbTests) {
      for (let i = 0; i < allDbTests.length; i++) {
        const t = allDbTests[i];
        const num = i + 1;
        await supabase.from('tests').update({ test_number: num }).eq('id', t.id);
      }
    }

    // Update sync state
    const syncStatus = failedCount > 0 ? 'partial' : 'success';
    await supabase.from('sync_state').insert({
      status: syncStatus,
      last_successful_sync: new Date().toISOString(),
      last_attempted_sync: new Date().toISOString(),
      tests_discovered: sortedTests.length,
      tests_new: newCount,
      tests_updated: updatedCount,
      tests_failed: failedCount,
      error_message: failedCount > 0 ? `${failedCount} tests failed to sync` : null,
      user_id: userId,
    });

    return new Response(
      JSON.stringify({
        status: syncStatus,
        message: `Synced ${sortedTests.length} tests (${newCount} new, ${updatedCount} updated, ${failedCount} failed)`,
        details: {
          total: sortedTests.length,
          new: newCount,
          updated: updatedCount,
          failed: failedCount,
          testsToAnalyze,
          sources: sourceCounts,
        },
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );

  } catch (err) {
    console.error('Sync error:', err);
    await supabase.from('sync_state').insert({
      status: 'failed',
      last_attempted_sync: new Date().toISOString(),
      error_message: err instanceof Error ? err.message : 'Sync failed',
      user_id: userId,
    });
    return new Response(
      JSON.stringify({ error: err.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
