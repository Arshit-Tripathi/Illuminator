// Illuminator — PW Sync Edge Function (multi-user, every batch)
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const PW_API_HOST = 'https://api.penpencil.co';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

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
  const value = item.mappingId || item.testMappingId || item.testStudentMappingId || asRecord(item.testStudentMapping)._id || deepFind(item, ['mappingId', 'testMappingId', 'testStudentMappingId']);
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
  if (item.isAttempted !== undefined) return [true, 1, 'true'].includes(item.isAttempted as unknown as boolean | number | string);
  if (item.attempted !== undefined) return [true, 1, 'true'].includes(item.attempted as unknown as boolean | number | string);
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

// =====================
// PW API access
// =====================

const PW_ORG_ID = '5eb393ee95fab7468a79d189';

class PwError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function pwGet(token: string, path: string, params: Record<string, string> = {}): Promise<unknown> {
  const url = new URL(`${PW_API_HOST}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

  // Some PW services accept only the web organization id as Client-id.
  let clientId = 'WEB';
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Client-id': clientId,
        'client-type': 'WEB',
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) return await response.json();

    const detail = (await response.text()).replace(/\s+/g, ' ').slice(0, 200);
    if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
      continue;
    }
    if (clientId === 'WEB' && [400, 403, 404].includes(response.status)) {
      clientId = PW_ORG_ID;
      continue;
    }
    throw new PwError(`PW returned ${response.status} for /${path}: ${detail}`, response.status);
  }
}

// The list inside a PW response, whichever wrapper the endpoint uses.
function listFrom(response: unknown): Record<string, unknown>[] {
  const data = asRecord(response).data ?? response;
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  const record = asRecord(data);
  for (const key of ['data', 'tests', 'testList', 'batches', 'testCategories', 'categories', 'results']) {
    if (Array.isArray(record[key])) return record[key] as Record<string, unknown>[];
  }
  return [];
}

// Request successive pages until one adds nothing new.
async function pwPages(
  token: string,
  path: string,
  params: Record<string, string>,
  getId: (item: Record<string, unknown>) => string,
  maxPages = 60,
): Promise<Record<string, unknown>[]> {
  const found = new Map<string, Record<string, unknown>>();
  for (let page = 1; page <= maxPages; page++) {
    let items: Record<string, unknown>[];
    try {
      items = listFrom(await pwGet(token, path, { ...params, page: String(page) }));
    } catch (error) {
      if (page === 1) throw error;
      break;
    }
    let added = 0;
    for (const item of items) {
      const id = getId(item);
      if (id && !found.has(id)) {
        found.set(id, item);
        added++;
      }
    }
    if (added === 0) break;
  }
  return [...found.values()];
}

async function inParallel<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error);
}

// =====================
// Step 1: which batches and test series does this student have?
// =====================

interface Source { type: 'batch' | 'series'; id: string; name: string }

function batchFrom(item: Record<string, unknown>): Source | null {
  const nested = asRecord(item.batch ?? (typeof item.batchId === 'object' ? item.batchId : undefined));
  const batch = Object.keys(nested).length > 0 ? nested : item;
  const id = getString(batch._id || batch.batchId || (typeof item.batchId === 'string' ? item.batchId : ''));
  if (!id) return null;
  return { type: 'batch', id, name: getString(batch.name || batch.batchName || item.batchName) || id };
}

async function listSources(token: string, extraBatchIds: string[]) {
  const sources = new Map<string, Source>();
  const warnings: string[] = [];
  let succeeded = 0;
  let rejected = 0;
  const add = (source: Source | null) => {
    if (source && !sources.has(source.id)) sources.set(source.id, source);
  };

  // PW has several "my batches" endpoints (current, legacy, expired); merge them.
  const endpoints: Array<[string, Record<string, string>]> = [
    ['v3/batches/all-purchased-batches', {}],
    ['batch-service/v1/batches/purchased-batches', { amount: 'paid', type: 'ALL' }],
    ['batch-service/v1/batches/purchased-batches', { amount: 'free', type: 'ALL' }],
    ['batch-service/v4/batches/my-batches', {}],
    ['v3/batch-service/batches/expired', {}],
  ];
  await inParallel(endpoints, 3, async ([path, params]) => {
    try {
      const items = await pwPages(token, path, params, item => batchFrom(item)?.id ?? '', 20);
      succeeded++;
      items.forEach(item => add(batchFrom(item)));
    } catch (error) {
      if (error instanceof PwError && error.status === 401) rejected++;
      warnings.push(messageOf(error));
    }
  });

  // Standalone test series that are not part of a batch.
  try {
    const items = listFrom(await pwGet(token, 'v3/test-service/test-categories/my-test-categories'));
    for (const item of items) {
      const id = getString(item.categoryModeId || item.testModeId || item.categoryId || item._id);
      if (id) add({ type: 'series', id, name: getString(item.name || item.title) || id });
    }
  } catch (error) {
    warnings.push(messageOf(error));
  }

  for (const id of extraBatchIds) add({ type: 'batch', id, name: id });

  if (succeeded === 0 && rejected > 0) {
    throw new PwError('Your PW login has expired. Open pw.live, log in again, then press Sync.', 401);
  }
  return { sources: [...sources.values()], warnings };
}

// =====================
// Step 2: every test of one batch or series
// =====================

async function listTests(token: string, source: Source) {
  const scope: Record<string, string> = source.type === 'batch' ? { batchId: source.id } : { testModeId: source.id };
  const warnings: string[] = [];
  const queries: Record<string, string>[] = [];

  for (const isSubjective of ['false', 'true']) {
    const base = { ...scope, isSubjective, isPurchased: 'true' };
    // Without a category this returns PW's default list; keep it as a safety net.
    queries.push(base);
    try {
      const response = asRecord(await pwGet(token, 'v3/test-service/tests/filters', base));
      const data = asRecord(response.data ?? response);
      const categories = Array.isArray(data.categorySections) ? data.categorySections : [];
      for (const rawCategory of categories) {
        const category = asRecord(rawCategory);
        const categoryId = getString(category.categoryId || category._id || category.id);
        if (!categoryId) continue;
        queries.push({ ...base, categoryId });
        for (const rawSection of Array.isArray(category.sections) ? category.sections : []) {
          const section = asRecord(rawSection);
          const categorySectionId = getString(section.id || section._id || section.categorySectionId);
          if (categorySectionId) queries.push({ ...base, categoryId, categorySectionId });
        }
      }
    } catch (error) {
      warnings.push(`${source.name}: ${messageOf(error)}`);
    }
  }

  const tests = new Map<string, PwTestItem>();
  let failedQueries = 0;
  let lastFailure = '';
  await inParallel(queries, 5, async query => {
    try {
      const items = await pwPages(
        token,
        'v3/test-service/tests',
        { testType: 'All', testStatus: 'All', attemptStatus: 'All', ...query },
        item => getPwTestId(item as PwTestItem),
      );
      for (const item of items as PwTestItem[]) {
        const id = getPwTestId(item);
        const existing = tests.get(id);
        if (!existing || (!isAttempted(existing) && isAttempted(item))) tests.set(id, item);
      }
    } catch (error) {
      failedQueries++;
      lastFailure = messageOf(error);
    }
  });
  if (failedQueries > 0) {
    warnings.push(`${source.name}: ${failedQueries} of ${queries.length} test lists could not be read (${lastFailure})`);
  }
  return { tests, warnings };
}

// Read every row, past PostgREST's 1000-row page limit.
async function selectAllTests(userId: string, columns: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('tests').select(columns).eq('user_id', userId).order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...((data || []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < 1000) return rows;
  }
}

async function discover(userId: string, token: string, source: Source) {
  const { tests, warnings } = await listTests(token, source);
  const ids = [...tests.keys()];

  const existing = new Map<string, Record<string, unknown>>();
  for (const part of chunks(ids, 100)) {
    const { data, error } = await supabase
      .from('tests').select('*').eq('user_id', userId).in('pw_test_id', part);
    if (error) throw error;
    (data || []).forEach(row => existing.set(row.pw_test_id, row));
  }

  // Tests whose real result has already been saved.
  const haveResult = new Set<string>();
  for (const part of chunks([...existing.values()].map(row => row.id as string), 100)) {
    const { data, error } = await supabase
      .from('test_performance').select('test_id').in('test_id', part).not('raw_data', 'is', null);
    if (error) throw error;
    (data || []).forEach(row => haveResult.add(row.test_id));
  }

  const updates: Record<string, unknown>[] = [];
  const inserts: Record<string, unknown>[] = [];
  const changed = new Set<string>();
  for (const [pwTestId, item] of tests) {
    const old = existing.get(pwTestId);
    const oldRaw = asRecord(old?.raw_data);
    const attempted = isAttempted(item) || old?.is_attempted === true;
    const attempt = getAttemptInfo(item);
    const mappingId = getMappingId(item) || (old?.mapping_id as string | null) || null;
    // A test can belong to several batches; remember every one of them.
    const batches: Record<string, string> = {
      ...asRecord(oldRaw._batches) as Record<string, string>,
      ...(oldRaw._batchId ? { [getString(oldRaw._batchId)]: getString(oldRaw._batchName) } : {}),
      [source.id]: source.name,
    };
    const row = {
      user_id: userId,
      pw_test_id: pwTestId,
      batch_id: (old?.batch_id as string) || source.id,
      mapping_id: mappingId,
      name: getTestName(item),
      test_date: getTestDate(item),
      max_marks: getMaxMarks(item) || (old?.max_marks as number) || 0,
      total_questions: getTotalQuestions(item) || (old?.total_questions as number) || 0,
      is_attempted: attempted,
      latest_attempt_id: attempt.attemptId || null,
      latest_attempt_timestamp: attempt.attemptTimestamp || null,
      source_hash: (old?.source_hash as string) || computeSourceHash(item),
      raw_data: { ...item, _batchId: oldRaw._batchId || source.id, _batchName: oldRaw._batchName || source.name, _batches: batches },
      updated_at: new Date().toISOString(),
    };
    if (old) {
      updates.push({ ...row, id: old.id, test_number: old.test_number });
      const newCount = getNumber(item.attempts);
      if (
        (row.latest_attempt_id && row.latest_attempt_id !== old.latest_attempt_id) ||
        (newCount > 0 && newCount !== getNumber(oldRaw.attempts))
      ) changed.add(pwTestId);
    } else {
      inserts.push(row);
    }
  }

  const saved: Array<{ id: string; pw_test_id: string; is_attempted: boolean; max_marks: number }> = [];
  const columns = 'id, pw_test_id, is_attempted, max_marks';
  for (const part of chunks(updates, 100)) {
    const { data, error } = await supabase.from('tests').upsert(part, { onConflict: 'id' }).select(columns);
    if (error) throw new Error(`Could not update tests: ${error.message}`);
    saved.push(...(data || []));
  }
  for (const part of chunks(inserts, 100)) {
    const { data, error } = await supabase.from('tests').insert(part).select(columns);
    if (error) throw new Error(`Could not save new tests: ${error.message}`);
    saved.push(...(data || []));
  }

  const blank = saved.filter(row => !row.is_attempted).map(row => ({
    test_id: row.id, score: 0, max_marks: row.max_marks, percentage: 0, rank: 0, percentile: 0,
    correct: 0, wrong: 0, skipped: 0, attempt_percentage: 0, accuracy_percentage: 0, total_time_seconds: 0,
  }));
  for (const part of chunks(blank, 100)) {
    const { error } = await supabase.from('test_performance').upsert(part, { onConflict: 'test_id', ignoreDuplicates: true });
    if (error) throw new Error(`Could not save test rows: ${error.message}`);
  }

  return {
    found: saved.length,
    added: inserts.length,
    attempted: saved.filter(row => row.is_attempted).map(row => row.id),
    needsDetail: saved
      .filter(row => row.is_attempted && (!haveResult.has(row.id) || changed.has(row.pw_test_id)))
      .map(row => row.id),
    warnings,
  };
}

// =====================
// Step 3: result and questions for attempted tests
// =====================

async function syncDetail(token: string, test: Record<string, unknown>): Promise<boolean> {
  const testDbId = test.id as string;
  const pwTestId = test.pw_test_id as string;
  const mappingId = test.mapping_id as string | null;

  let resultJson: unknown;
  try {
    resultJson = await pwGet(token, `v3/test-service/tests/${pwTestId}/my-result`, {
      testId: pwTestId,
      ...(mappingId ? { testMappingId: mappingId } : {}),
    });
  } catch (error) {
    // Fallback to the older result URL shape
    try {
      resultJson = await pwGet(token, `tests/${pwTestId}/my-result`);
    } catch {
      throw error;
    }
  }
  const resultData = (asRecord(resultJson).data || resultJson) as PwResultData;

  // The result includes class averages too; prefer the student's own block.
  const yourPerformance = deepFind(resultData, ['yourPerformance']) as Record<string, unknown> | undefined;
  const personalResult = (yourPerformance || resultData) as PwResultData;
  const score = getResultNumber(personalResult, ['userScore', 'marks', 'score', 'obtainedMarks', 'totalMarksObtained']);
  const rank = getResultNumber(resultData, ['rank', 'allIndiaRank', 'air']);
  const percentile = getResultNumber(resultData, ['percentile']);
  const correct = getResultNumber(personalResult, ['correctQuestions', 'totalCorrect', 'correct', 'correctCount']);
  const wrong = getResultNumber(personalResult, ['inCorrectQuestions', 'incorrectQuestions', 'totalWrong', 'wrong', 'wrongCount']);
  const skipped = getResultNumber(personalResult, ['unAttemptedQuestions', 'totalUnanswered', 'unanswered', 'skipped', 'totalSkipped']);
  const totalAttempted = getResultNumber(personalResult, ['attemptedQuestions', 'totalAttempted']) || correct + wrong;
  const totalQ = getResultNumber(personalResult, ['totalQuestions']) || correct + wrong + skipped;
  const maxM = getResultNumber(resultData, ['totalMarks', 'maxMarks', 'maximumMarks']) || getNumber(test.max_marks);
  const timeSeconds = parseDurationToSeconds(
    personalResult.timeTaken ?? personalResult.totalTime ?? personalResult.duration ??
    deepFind(personalResult, ['timeTaken', 'totalTime', 'duration', 'timeSpent']),
  );
  const round = (value: number) => Math.round(value * 100) / 100;
  const performance = {
    score: round(score),
    max_marks: round(maxM),
    percentage: round(maxM > 0 ? (score / maxM) * 100 : 0),
    rank: Math.round(rank),
    percentile: round(percentile),
    correct: Math.round(correct),
    wrong: Math.round(wrong),
    skipped: Math.round(skipped),
    attempt_percentage: round(totalQ > 0 ? (totalAttempted / totalQ) * 100 : 0),
    accuracy_percentage: round(totalAttempted > 0 ? (correct / totalAttempted) * 100 : 0),
    total_time_seconds: timeSeconds,
  };
  const subjectStats = parseSubjectStats(resultData);

  let questions = parseQuestions(resultData, pwTestId);
  if (questions.length === 0 && mappingId) {
    try {
      const preview = await pwGet(token, `v3/test-service/tests/mapping/${mappingId}/preview-test`);
      questions = parseQuestions(preview as PwResultData, pwTestId);
    } catch (error) {
      console.warn(`Preview unavailable for ${pwTestId}: ${messageOf(error)}`);
    }
  }

  // Question rows first: the performance row marks this test as done, so it is written last.
  if (questions.length > 0) {
    const { error: deleteError } = await supabase.from('questions').delete().eq('test_id', testDbId);
    if (deleteError) throw new Error(`Could not clear old question rows: ${deleteError.message}`);
    for (const part of chunks(questions.map(q => ({ ...q, test_id: testDbId })), 50)) {
      const { error } = await supabase.from('questions').insert(part);
      if (error) throw new Error(`Could not save question rows: ${error.message}`);
    }
  }

  const { error: clearSubjectsError } = await supabase.from('subject_performance').delete().eq('test_id', testDbId);
  if (clearSubjectsError) throw new Error(`Could not clear subjects: ${clearSubjectsError.message}`);
  if (subjectStats.length > 0) {
    const { error } = await supabase.from('subject_performance').insert(subjectStats.map(s => ({ ...s, test_id: testDbId })));
    if (error) throw new Error(`Could not save subjects: ${error.message}`);
  }

  const { error: perfError } = await supabase.from('test_performance')
    .upsert({ ...performance, raw_data: resultData, test_id: testDbId }, { onConflict: 'test_id' });
  if (perfError) throw new Error(`Could not save the result: ${perfError.message}`);

  const sourceHash = computeSourceHash({
    performance,
    subjects: subjectStats.map(({ raw_data: _raw, ...subject }) => subject),
    questions: questions.map(({ raw_data: _raw, ...question }) => question),
  });
  if (sourceHash !== test.source_hash) {
    await supabase.from('tests').update({ source_hash: sourceHash, updated_at: new Date().toISOString() }).eq('id', testDbId);
    await supabase.from('ai_analysis').update({ status: 'stale' }).eq('test_id', testDbId).eq('status', 'completed');
  }
  return true;
}

async function details(userId: string, token: string, testIds: string[]) {
  const { data: tests, error } = await supabase
    .from('tests').select('id, pw_test_id, mapping_id, max_marks, source_hash, name')
    .eq('user_id', userId).in('id', testIds.slice(0, 6));
  if (error) throw error;

  let done = 0;
  const warnings: string[] = [];
  await inParallel(tests || [], 3, async test => {
    try {
      await syncDetail(token, test);
      done++;
    } catch (err) {
      console.error(`Failed to sync result for ${test.pw_test_id}:`, messageOf(err));
      warnings.push(`${test.name}: ${messageOf(err)}`);
    }
  });
  return { done, failed: warnings.length, warnings };
}

// =====================
// Step 4: chronological numbering and sync status
// =====================

async function finalize(userId: string, stats: Record<string, unknown>) {
  const rows = await selectAllTests(userId, 'id, test_date, test_number');
  rows.sort((a, b) => getString(a.test_date).localeCompare(getString(b.test_date)) || getString(a.id).localeCompare(getString(b.id)));
  const moved = rows.map((row, i) => ({ id: row.id as string, from: row.test_number, to: i + 1 })).filter(r => r.from !== r.to);
  await inParallel(moved, 10, async row => {
    await supabase.from('tests').update({ test_number: row.to }).eq('id', row.id);
  });

  const failed = getNumber(stats.failed);
  const now = new Date().toISOString();
  await supabase.from('sync_state').insert({
    status: failed > 0 ? 'partial' : 'success',
    last_successful_sync: now,
    last_attempted_sync: now,
    tests_discovered: rows.length,
    tests_new: getNumber(stats.added),
    tests_updated: getNumber(stats.updated),
    tests_failed: failed,
    error_message: Array.isArray(stats.warnings) && stats.warnings.length > 0
      ? stats.warnings.join('\n').slice(0, 4000)
      : null,
    user_id: userId,
  });
  return { total: rows.length };
}

// =====================
// Request handling
// =====================

// Verify the token's signature with Supabase Auth; never trust a decoded payload.
async function getUserIdFromRequest(req: Request): Promise<string | null> {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  return error ? null : data.user?.id ?? null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const userId = await getUserIdFromRequest(req);
    if (!userId) return json({ error: 'Authentication required' }, 401);

    const body = await req.json();
    const token = typeof body.pwAuthToken === 'string' ? body.pwAuthToken : '';

    if (body.action === 'finalize') return json(await finalize(userId, asRecord(body.stats)));
    if (!token) return json({ error: 'A PW session is required' }, 400);

    if (body.action === 'sources') {
      const extra = Array.isArray(body.batchIds) ? body.batchIds.filter((id: unknown) => typeof id === 'string' && id) : [];
      // Also revisit batches seen in earlier syncs, even if PW no longer lists them.
      const known = (await selectAllTests(userId, 'batch_id'))
        .map(row => row.batch_id as string)
        .filter(id => /^[a-f0-9]{24}$/i.test(id));
      return json(await listSources(token, [...new Set<string>([...extra, ...known])]));
    }
    if (body.action === 'discover') {
      const source = asRecord(body.source) as unknown as Source;
      if (!source.id) return json({ error: 'source is required' }, 400);
      return json(await discover(userId, token, source));
    }
    if (body.action === 'details') {
      const testIds = Array.isArray(body.testIds) ? body.testIds : [];
      return json(await details(userId, token, testIds));
    }
    return json({ error: 'This app is out of date. Rebuild and reload the Illuminator extension.' }, 400);
  } catch (err) {
    console.error('Sync error:', err);
    return json({ error: messageOf(err) }, err instanceof PwError ? err.status : 500);
  }
});
