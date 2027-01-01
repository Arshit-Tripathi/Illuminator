// Illuminator — AI Analyze Edge Function (multi-user, v2)
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

// Newest stable Flash first; Flash-Lite has its own quota and covers outages or
// retired model names. Override with the GEMINI_MODEL secret without editing code.
const GEMINI_MODELS = [...new Set([Deno.env.get('GEMINI_MODEL') || 'gemini-3.8-flash', 'gemini-3.5-flash-lite'])];
// Value stored in ai_analysis.model_id; not the model that answered.
const ANALYSIS_KEY = 'illuminator';
// GPT OSS 20B is currently listed as a production chat model by Groq.
const GROQ_MODEL = 'openai/gpt-oss-20b';
const OPENROUTER_MODEL = 'openrouter/free';
const ANALYSIS_VERSION = 6;
// Keep all three sequential provider attempts comfortably inside the Edge
// Function execution window so the row is less likely to be stranded as "analyzing".
const GEMINI_TIMEOUT_MS = 45_000;
const PROVIDER_TIMEOUT_MS = 25_000;
const OPENROUTER_TIMEOUT_MS = 50_000;

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const geminiApiKey = Deno.env.get('GEMINI_API_KEY')!;
const groqApiKey = Deno.env.get('GROQ_API_KEY') || '';
const openRouterApiKey = Deno.env.get('OPENROUTER_API_KEY') || '';
let geminiQuotaCooldownUntil = 0;
const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Verify the token's signature with Supabase Auth; never trust a decoded payload.
async function getUserIdFromRequest(req: Request): Promise<string | null> {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  return error ? null : data.user?.id ?? null;
}

interface SubjectPerf {
  subject: string;
  score: number;
  correct: number;
  wrong: number;
  skipped: number;
  accuracy: number;
  attempt_percentage: number;
  time_seconds: number;
  marks_per_hour: number | null;
  rank: number | null;
  percentile: number | null;
}

interface QuestionRow {
  question_id: string;
  question_number: number | null;
  question_content: string | null;
  options: unknown;
  correct_answer: string | null;
  user_answer: string | null;
  solution: string | null;
  question_media: unknown;
  solution_media: unknown;
  difficulty_code: number | null;
  chapter: string | null;
  topic: string | null;
  subtopic: string | null;
  status: string | null;
  subject: string | null;
  marks: number | null;
  time_seconds: number | null;
  raw_data: unknown;
}

function questionOutcome(question: QuestionRow): 'correct' | 'wrong' | 'skipped' | 'under review' | 'unknown' {
  const raw = question.raw_data && typeof question.raw_data === 'object' ? question.raw_data as Record<string, unknown> : {};
  const result = raw.yourResult && typeof raw.yourResult === 'object' ? raw.yourResult as Record<string, unknown> : {};
  const isCorrect = result.isCorrect ?? raw.isCorrect;
  if (isCorrect === false || isCorrect === 0 || isCorrect === 'false') return 'wrong';
  if (result.isUnderReview === true) return 'under review';
  const status = String(question.status || result.status || '').toLowerCase();
  if (status.includes('incorrect') || status.includes('wrong')) return 'wrong';
  if (status.includes('correct') || status === 'right') return 'correct';
  if (status.includes('unattempt') || status.includes('unanswered') || status.includes('skipped') || status === 'not_attempted') return 'skipped';
  return 'unknown';
}

function getQuestionNumber(question: QuestionRow): number | null {
  const raw = question.raw_data && typeof question.raw_data === 'object' ? question.raw_data as Record<string, unknown> : {};
  const nested = raw.question && typeof raw.question === 'object' ? raw.question as Record<string, unknown> : {};
  const n = Number(nested.questionNumber ?? raw.questionNumber);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function buildTopicMetrics(questions: QuestionRow[], useSubtopic: boolean) {
  const grouped = new Map<string, { subject: string; chapter: string; topic: string; subtopic: string; total: number; correct: number; wrong: number; skipped: number; under_review: number; marks_available: number; marks_earned: number; time_seconds_total: number }>();
  questions.forEach(question => {
    const subject = question.subject || 'Subject not provided';
    const chapter = question.chapter || 'Chapter not provided';
    const topic = question.topic || 'Topic not provided';
    const subtopic = useSubtopic ? question.subtopic || 'Subtopic not provided' : '';
    const key = [subject, chapter, topic, useSubtopic ? subtopic : ''].join(' | ');
    const entry = grouped.get(key) || { subject, chapter, topic, subtopic, total: 0, correct: 0, wrong: 0, skipped: 0, under_review: 0, marks_available: 0, marks_earned: 0, time_seconds_total: 0 };
    entry.total++;
    entry.marks_available += Number(question.marks) || 0;
    entry.time_seconds_total += Number(question.time_seconds) || 0;
    const raw = question.raw_data && typeof question.raw_data === 'object' ? question.raw_data as Record<string, unknown> : {};
    const result = raw.yourResult && typeof raw.yourResult === 'object' ? raw.yourResult as Record<string, unknown> : {};
    entry.marks_earned += Number(result.score) || 0;
    const outcome = questionOutcome(question);
    if (outcome === 'correct') entry.correct++;
    else if (outcome === 'wrong') entry.wrong++;
    else if (outcome === 'skipped') entry.skipped++;
    else if (outcome === 'under review') entry.under_review++;
    grouped.set(key, entry);
  });
  return [...grouped.values()]
    .map(entry => ({
      ...entry,
      attempted: entry.correct + entry.wrong,
      accuracy_percent: entry.correct + entry.wrong > 0
        ? Math.round(entry.correct / (entry.correct + entry.wrong) * 10000) / 100
        : null,
      marks_percent: entry.marks_available > 0
        ? Math.round(entry.marks_earned / entry.marks_available * 10000) / 100
        : null,
    }))
    .sort((a, b) => b.wrong - a.wrong || b.total - a.total);
}

function buildDeterministicAnalysis(test: Record<string, unknown>, perf: Record<string, unknown> | null, subjects: SubjectPerf[], questions: QuestionRow[]) {
  const isAttempted = test.is_attempted as boolean;
  const difficultyDist: Record<string, number> = { Easy: 0, Medium: 0, Hard: 0 };
  questions.forEach(q => {
    if (q.difficulty_code === 1) difficultyDist.Easy++;
    else if (q.difficulty_code === 2) difficultyDist.Medium++;
    else if (q.difficulty_code === 3) difficultyDist.Hard++;
  });

  return {
    overall: {
      score: perf?.score ?? 0,
      max_marks: perf?.max_marks ?? test.max_marks ?? 0,
      percentage: perf?.percentage ?? 0,
      rank: perf?.rank ?? 0,
      percentile: perf?.percentile ?? 0,
      correct: perf?.correct ?? 0,
      wrong: perf?.wrong ?? 0,
      skipped: perf?.skipped ?? 0,
      attempt_percentage: perf?.attempt_percentage ?? 0,
      accuracy_percentage: perf?.accuracy_percentage ?? 0,
      total_time_seconds: perf?.total_time_seconds ?? 0,
    },
    subjects: subjects.map(s => ({
      subject: s.subject,
      score: s.score,
      correct: s.correct,
      wrong: s.wrong,
      skipped: s.skipped,
      accuracy: s.accuracy,
      attempt_percentage: s.attempt_percentage,
      time_seconds: s.time_seconds,
      marks_per_hour: s.marks_per_hour,
      rank: s.rank,
      percentile: s.percentile,
    })),
    difficulty_distribution: difficultyDist,
    question_count: questions.length,
    topic_performance: buildTopicMetrics(questions, false),
    subtopic_performance: buildTopicMetrics(questions, true),
    is_attempted: isAttempted,
  };
}

function buildAiPrompt(
  testName: string,
  isAttempted: boolean,
  deterministic: ReturnType<typeof buildDeterministicAnalysis>,
  questions: QuestionRow[],
): string {
  const subjectInfo = deterministic.subjects.map(s => [
    s.subject, s.score, s.rank, s.percentile, s.correct, s.wrong, s.skipped, s.accuracy,
  ]);

  // Keep every question in the one-time analysis, while bounding the prompt
  // independently of unusually long PW stems/options or large test sizes.
  const questionCount = Math.max(questions.length, 1);
  const stemLimit = Math.max(90, Math.min(320, Math.floor(11_000 / questionCount)));
  const reviewDetailLimit = Math.max(100, Math.min(500, Math.floor(7_000 / questionCount)));
  const detailedQuestions = questions.map(q => {
    const raw = q.raw_data && typeof q.raw_data === 'object' ? q.raw_data as Record<string, unknown> : {};
    const result = raw.yourResult && typeof raw.yourResult === 'object' ? raw.yourResult as Record<string, unknown> : {};
    const outcome = questionOutcome(q);
    const needsReview = outcome !== 'correct';
    const base = [
      q.question_number ?? getQuestionNumber(q), q.subject, q.chapter,
      q.topic, q.subtopic, q.difficulty_code, outcome,
    ];
    const excerpt = typeof q.question_content === 'string' ? q.question_content.slice(0, stemLimit) : null;
    // Serialize before truncating so object-shaped answer choices cannot
    // accidentally send raw PW payloads and exceed a provider's TPM limit.
    let compactOptions: string | null = null;
    if (needsReview && q.options != null) {
      try {
        compactOptions = JSON.stringify(q.options).slice(0, Math.floor(reviewDetailLimit * 0.45));
      } catch {
        compactOptions = null;
      }
    }
    // Every question contributes its topic/outcome and a stem excerpt. Wrong,
    // skipped, and under-review questions also carry bounded answer context.
    return needsReview
      ? [
        ...base,
        excerpt,
        compactOptions,
        typeof q.user_answer === 'string' ? q.user_answer.slice(0, 50) : null,
        typeof q.correct_answer === 'string' ? q.correct_answer.slice(0, 50) : null,
        outcome === 'wrong' && typeof q.solution === 'string'
          ? q.solution.slice(0, Math.floor(reviewDetailLimit * 0.35))
          : null,
        result.isUnderReview === true,
      ]
      : [...base, excerpt];
  });

  const prompt = `You are a JEE tutor analyzing one PW test. Use ONLY supplied data. Never invent missing facts.
TEST=${testName}; attempted=${isAttempted}
${isAttempted ? `OVERALL=${JSON.stringify(deterministic.overall)}\nSUBJECTS=${JSON.stringify(subjectInfo)}` : 'This test is unattempted; discuss structure only, never user performance.'}
ALL_QUESTIONS=${JSON.stringify(detailedQuestions)}
Each question row starts with number, subject, chapter, topic, subtopic, difficulty, and result. Every question is included and must inform the analysis. Rows needing review also contain a short stem, bounded answer choices, recorded answers, and (when wrong) a short solution excerpt.

Return ONLY valid JSON with exactly these four string fields:
{"summary":"","patterns":"","focus_areas":"","next_steps":""}
Write like a supportive tutor speaking naturally to the student, not like a report. Keep each field to one short paragraph. Use every question row collectively to identify the most meaningful subject, difficulty, chapter, and topic patterns, but NEVER produce a question-by-question list, question numbers, or a correct/wrong/skipped recap. Do not repeat the same observation across fields. Explain the most useful topic-level insight and give a few practical next steps in plain language. Never include scores, marks, ranks, percentiles, percentages, counts, accuracy, attempt rates, time, sample sizes, or statistical comparisons. Avoid statistical-sounding phrases such as “moderate attempt” or “high accuracy.” Do not infer why the student answered a question incorrectly unless the recorded answer and solution support it. Do not make college/cutoff claims. For an unattempted test, discuss test structure only and do not describe user performance.`;

  return prompt;
}

function buildFallbackAiPrompt(
  testName: string,
  isAttempted: boolean,
  deterministic: ReturnType<typeof buildDeterministicAnalysis>,
  questions: QuestionRow[],
): string {
  const dictionaries = {
    subjects: new Map<string, number>(),
    chapters: new Map<string, number>(),
    topics: new Map<string, number>(),
    subtopics: new Map<string, number>(),
  };
  const register = (dictionary: Map<string, number>, label: string) => {
    const normalized = label.slice(0, 100);
    if (!dictionary.has(normalized)) dictionary.set(normalized, dictionary.size);
    return dictionary.get(normalized)!;
  };
  const groupedQuestions = new Map<string, { classification: unknown[]; numbers: Array<number | null> }>();
  for (const question of questions) {
    const classification = [
      register(dictionaries.subjects, question.subject || '?'),
      register(dictionaries.chapters, question.chapter || '?'),
      register(dictionaries.topics, question.topic || '?'),
      register(dictionaries.subtopics, question.subtopic || '?'),
      question.difficulty_code ?? '',
      questionOutcome(question),
    ];
    const key = JSON.stringify(classification);
    const group = groupedQuestions.get(key) || { classification, numbers: [] };
    group.numbers.push(question.question_number ?? getQuestionNumber(question));
    groupedQuestions.set(key, group);
  }
  const allQuestionTopics = [...groupedQuestions.values()].map(group => [...group.classification, group.numbers]);

  // Preserve every question's topic and outcome, but omit long stems/options
  // from fallback providers so the prompt stays below their free-tier TPM caps.
  const focusedQuestionDetails = questions
    .filter(question => questionOutcome(question) === 'wrong')
    .slice(0, 4)
    .map(question => ({
      number: question.question_number ?? getQuestionNumber(question),
      topic: question.topic || question.chapter || 'Topic unavailable',
      question: question.question_content?.slice(0, 100) || null,
      your_answer: question.user_answer?.slice(0, 40) || null,
      correct_answer: question.correct_answer?.slice(0, 40) || null,
      solution: question.solution?.slice(0, 100) || null,
    }));

  return `You are a supportive JEE tutor. Analyze this test using only the supplied data; never invent facts.
TEST=${testName}; attempted=${isAttempted}
${isAttempted ? `OVERALL=${JSON.stringify(deterministic.overall)}\nSUBJECTS=${JSON.stringify(deterministic.subjects.map(subject => [subject.subject, subject.score, subject.correct, subject.wrong, subject.skipped, subject.accuracy]))}` : 'This test is unattempted; discuss test structure only.'}
LABELS=${JSON.stringify(Object.fromEntries(Object.entries(dictionaries).map(([name, dictionary]) => [name, [...dictionary.keys()]])))} (IDs are zero-based indexes into each label list)
QUESTION_GROUPS=[subjectId,chapterId,topicId,subtopicId,difficulty,outcome,questionNumbers][] ${JSON.stringify(allQuestionTopics)}
WRONG_QUESTION_CONTEXT=${JSON.stringify(focusedQuestionDetails)}

Return only valid JSON with exactly four non-empty string fields: summary, patterns, focus_areas, next_steps. Keep each field to at most two short sentences and 50 words. Every question is represented in QUESTION_GROUPS and must inform the topic and subject patterns; use WRONG_QUESTION_CONTEXT only for supported explanations. Write naturally to the student, never list question-by-question outcomes, and do not include scores, marks, ranks, percentiles, percentages, counts, accuracy, attempt rates, time, or statistical comparisons. For unattempted tests, do not describe student performance.`;
}

function parseJsonResponse(text: string): Record<string, unknown> {
  let cleaned = text.trim();
  // Remove markdown code blocks if present
  cleaned = cleaned.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '');
  // Find the first { and last }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1) {
    cleaned = cleaned.substring(firstBrace, lastBrace + 1);
  }
  const parsed: unknown = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('AI provider returned JSON in an unexpected format');
  }
  const result = parsed as Record<string, unknown>;
  for (const key of ['summary', 'patterns', 'focus_areas', 'next_steps']) {
    if (typeof result[key] !== 'string' || !(result[key] as string).trim()) {
      throw new Error(`AI provider response is missing the ${key} field`);
    }
  }
  return result;
}

function describeProviderFailure(provider: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/timed?\s*out|signal timed out|timeout/i.test(message)) {
    return `${provider} request timed out; trying the next provider.`;
  }
  return message;
}

async function summarizeProviderError(provider: string, response: Response): Promise<string> {
  const raw = await response.text();
  let message = raw;
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(raw);
    const errorObject = parsed?.error && typeof parsed.error === 'object'
      ? parsed.error as Record<string, unknown>
      : null;
    const candidate = errorObject?.message ?? parsed?.message;
    message = typeof candidate === 'string' ? candidate : raw;
    if (typeof errorObject?.failed_generation === 'string') {
      message += ` Failed generation: ${errorObject.failed_generation.slice(0, 180)}`;
    }
  } catch {
    // Keep a short plain-text provider error when it is not JSON.
  }
  if (provider === 'Gemini' && response.status === 429 && response.url.includes(GEMINI_MODELS[GEMINI_MODELS.length - 1])) {
    const retryMatch = raw.match(/"retryDelay"\s*:\s*"([\d.]+)(s|m|h)"/i)
      || String(message).match(/retry in ([\d.]+)(s|m|h)/i);
    const value = retryMatch ? Number(retryMatch[1]) : 3600;
    const unit = retryMatch?.[2]?.toLowerCase() || 's';
    const multiplier = unit === 'h' ? 3_600_000 : unit === 'm' ? 60_000 : 1_000;
    geminiQuotaCooldownUntil = Date.now() + Math.min(24 * 60 * 60_000, Math.max(60_000, value * multiplier));
  }
  return `${provider} API error ${response.status}: ${String(message).replace(/\s+/g, ' ').slice(0, 320)}`;
}

function extractCompatibleText(provider: string, result: Record<string, unknown>): string {
  const choices = Array.isArray(result.choices) ? result.choices : [];
  const choice = (choices[0] && typeof choices[0] === 'object' ? choices[0] : {}) as Record<string, unknown>;
  const message = choice.message && typeof choice.message === 'object'
    ? choice.message as Record<string, unknown>
    : {};
  const content = message.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map(part => part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string'
        ? (part as Record<string, unknown>).text as string
        : '').join('\n')
      : '';
  if (choice.finish_reason === 'length') {
    throw new Error(`${provider} response was cut off at its output-token limit (finish reason: length)`);
  }
  if (text.trim()) return text;
  const finish = typeof choice.finish_reason === 'string' ? ` (finish reason: ${choice.finish_reason})` : '';
  const errorObject = result.error && typeof result.error === 'object' ? result.error as Record<string, unknown> : null;
  const providerMessage = typeof errorObject?.message === 'string' ? `: ${errorObject.message.slice(0, 220)}` : '';
  throw new Error(`${provider} returned no text${finish}${providerMessage}`);
}

// Thinking models can return several parts; join every non-thought text part.
function geminiText(result: Record<string, any>): string {
  const candidate = result.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((part: Record<string, unknown>) => !part.thought && typeof part.text === 'string')
    .map((part: Record<string, unknown>) => part.text)
    .join('');
  if (candidate?.finishReason === 'MAX_TOKENS') throw new Error('Gemini response was cut off at its output-token limit');
  if (!text.trim()) throw new Error(`Gemini returned no text (${candidate?.finishReason || result.promptFeedback?.blockReason || 'empty response'})`);
  return text;
}

async function generateWithGemini(prompt: string): Promise<string> {
  if (!geminiApiKey) throw new Error('GEMINI_API_KEY is not configured');
  let failure = '';
  for (const model of GEMINI_MODELS) {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiApiKey },
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          // Thinking tokens count against this limit.
          generationConfig: { maxOutputTokens: 8192, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } },
        }),
      },
    );
    if (response.ok) return geminiText(await response.json());
    failure = await summarizeProviderError('Gemini', response);
    // A retired, rate-limited or overloaded model: try the next one.
    if (![404, 429, 500, 503].includes(response.status)) break;
  }
  throw new Error(failure);
}

async function generateWithGroq(prompt: string): Promise<string> {
  if (!groqApiKey) throw new Error('GROQ_API_KEY is not configured');
  const body = JSON.stringify({
    model: GROQ_MODEL,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.4,
    // Reasoning tokens count too, and prompt + limit must fit the free-tier TPM.
    max_completion_tokens: 2500,
    reasoning_effort: 'low',
    response_format: { type: 'json_object' },
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${groqApiKey}`,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      body,
    });
    if (response.status === 429 && attempt === 0) {
      const groqRateLimit = await summarizeProviderError('Groq', response);
      const retryMatch = groqRateLimit.match(/try again in ([\d.]+)s/i);
      const retryMs = retryMatch ? Math.ceil(Number(retryMatch[1]) * 1000) + 300 : 0;
      if (retryMs > 0 && retryMs <= 15_000) {
        await new Promise(resolve => setTimeout(resolve, retryMs));
        continue;
      }
      throw new Error(groqRateLimit);
    }
    if (!response.ok) throw new Error(await summarizeProviderError('Groq', response));
    const result = await response.json();
    return extractCompatibleText('Groq', result);
  }
  throw new Error('Groq retry did not return a response');
}

async function generateWithOpenRouter(prompt: string): Promise<string> {
  if (!openRouterApiKey) throw new Error('OPENROUTER_API_KEY is not configured');
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openRouterApiKey}`,
      },
      signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
    body: JSON.stringify({
      model: OPENROUTER_MODEL,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.4,
      max_tokens: 4096,
    }),
  });
  if (!response.ok) throw new Error(await summarizeProviderError('OpenRouter', response));
  const result = await response.json();
  return extractCompatibleText('OpenRouter', result);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  let testId: string | undefined;
  let analysisRowId: string | undefined;
  try {
    const body = await req.json();
    testId = body.testId as string | undefined;
    const force = body.force === true;

    if (!testId) {
      return new Response(
        JSON.stringify({ error: 'testId is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const userId = await getUserIdFromRequest(req);
    if (!userId) {
      return new Response(
        JSON.stringify({ error: 'Authentication required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (!geminiApiKey && !groqApiKey && !openRouterApiKey) {
      return new Response(
        JSON.stringify({ error: 'Configure GEMINI_API_KEY, GROQ_API_KEY, and/or OPENROUTER_API_KEY in the Edge Function secrets' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // Load test data (scoped to this user)
    const { data: test, error: testError } = await supabase
      .from('tests')
      .select('*')
      .eq('id', testId)
      .eq('user_id', userId)
      .maybeSingle();

    if (testError || !test) {
      return new Response(
        JSON.stringify({ error: 'Test not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // Check for existing valid analysis
    const { data: existing } = await supabase
      .from('ai_analysis')
      .select('*')
      .eq('test_id', testId)
      .eq('analysis_version', ANALYSIS_VERSION)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing && !force && existing.source_hash === test.source_hash && existing.status === 'completed') {
      return new Response(
        JSON.stringify({ status: 'cached', message: 'Analysis already exists and is up to date' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const existingUpdatedAt = existing?.updated_at ? Date.parse(existing.updated_at) : 0;
    if (existing?.status === 'analyzing' && Date.now() - existingUpdatedAt < 4 * 60_000) {
      return new Response(
        JSON.stringify({ status: 'analyzing', message: 'This test analysis is already running.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // Mark as analyzing
    if (existing) {
      analysisRowId = existing.id;
      await supabase.from('ai_analysis')
        .update({ status: 'analyzing', updated_at: new Date().toISOString() })
        .eq('id', existing.id);
    } else {
      const { data: inserted, error: insertError } = await supabase.from('ai_analysis').insert({
        test_id: testId,
        analysis_version: ANALYSIS_VERSION,
        model_id: ANALYSIS_KEY,
        source_hash: test.source_hash,
        status: 'analyzing',
      }).select('id').single();
      if (insertError) throw new Error(`Could not create analysis record: ${insertError.message}`);
      analysisRowId = inserted.id;
    }

    // Load performance
    const { data: perf } = await supabase
      .from('test_performance')
      .select('*')
      .eq('test_id', testId)
      .maybeSingle();

    // Load subjects
    const { data: subjects } = await supabase
      .from('subject_performance')
      .select('*')
      .eq('test_id', testId);

    // Load complete cached PW question detail for the persisted analysis.
    const { data: questions } = await supabase
      .from('questions')
      .select('*')
      .eq('test_id', testId);

    const subjectPerfs: SubjectPerf[] = (subjects || []).map((s: Record<string, unknown>) => ({
      ...(() => {
        const raw = (s.raw_data && typeof s.raw_data === 'object' ? s.raw_data : {}) as Record<string, unknown>;
        const rankValue = Number(raw.rank ?? s.rank);
        const percentileValue = Number(raw.percentile ?? s.percentile);
        return {
          rank: Number.isFinite(rankValue) && rankValue > 0 ? rankValue : null,
          percentile: Number.isFinite(percentileValue) && percentileValue > 0 ? percentileValue : null,
        };
      })(),
      subject: s.subject as string,
      score: s.score as number,
      correct: s.correct as number,
      wrong: s.wrong as number,
      skipped: s.skipped as number,
      accuracy: s.accuracy as number,
      attempt_percentage: s.attempt_percentage as number,
      time_seconds: s.time_seconds as number,
      marks_per_hour: s.marks_per_hour as number | null,
    }));

    const questionRows: QuestionRow[] = (questions || []).map((q: Record<string, unknown>) => ({
      question_id: q.question_id as string,
      question_number: null,
      question_content: q.question_content as string | null,
      options: q.options,
      correct_answer: q.correct_answer as string | null,
      user_answer: q.user_answer as string | null,
      solution: q.solution as string | null,
      question_media: q.question_media,
      solution_media: q.solution_media,
      difficulty_code: q.difficulty_code as number | null,
      chapter: q.chapter as string | null,
      topic: q.topic as string | null,
      subtopic: q.subtopic as string | null,
      status: q.status as string | null,
      subject: q.subject as string | null,
      marks: q.marks as number | null,
      time_seconds: q.time_seconds as number | null,
      raw_data: q.raw_data,
    }));

    questionRows.forEach(q => { q.question_number = getQuestionNumber(q); });

    // Build deterministic analysis
    const deterministic = buildDeterministicAnalysis(test, perf, subjectPerfs, questionRows);

    // Generate AI analysis
    const prompt = buildAiPrompt(test.name, test.is_attempted, deterministic, questionRows);
    const fallbackPrompt = buildFallbackAiPrompt(test.name, test.is_attempted, deterministic, questionRows);

    let aiContent: Record<string, unknown> | undefined;
    let provider: 'gemini' | 'groq' | 'openrouter' | undefined;
    const providerErrors: string[] = [];
    if (geminiApiKey && Date.now() < geminiQuotaCooldownUntil) {
      providerErrors.push('Gemini skipped temporarily after a quota-limit response; trying the next provider.');
    } else if (geminiApiKey) {
      try {
        aiContent = parseJsonResponse(await generateWithGemini(prompt));
        provider = 'gemini';
      } catch (error) {
        const geminiFailure = describeProviderFailure('Gemini', error);
        providerErrors.push(geminiFailure);
        console.warn('Gemini analysis failed:', geminiFailure);
      }
    }
    if (!aiContent && groqApiKey) {
      try {
        aiContent = parseJsonResponse(await generateWithGroq(fallbackPrompt));
        provider = 'groq';
      } catch (error) {
        const groqFailure = describeProviderFailure('Groq', error);
        providerErrors.push(groqFailure);
        console.warn('Groq analysis failed:', groqFailure);
      }
    }
    if (!aiContent && openRouterApiKey) {
      try {
        aiContent = parseJsonResponse(await generateWithOpenRouter(fallbackPrompt));
        provider = 'openrouter';
      } catch (error) {
        const openRouterFailure = describeProviderFailure('OpenRouter', error);
        providerErrors.push(openRouterFailure);
        console.warn('OpenRouter analysis failed:', openRouterFailure);
      }
    }
    if (!aiContent || !provider) throw new Error([...new Set(providerErrors)].join(' | ') || 'No configured AI provider returned a valid analysis');

    // Store the analysis
    const analysisData = {
      test_id: testId,
      analysis_version: ANALYSIS_VERSION,
      source_hash: test.source_hash,
      deterministic_analysis: deterministic,
      ai_analysis: aiContent,
      generated_at: new Date().toISOString(),
      status: 'completed' as const,
      error_message: null,
    };

    // The row was created (or reused) as "analyzing" above; update that same row.
    const { error: saveError } = await supabase.from('ai_analysis')
      .update({ ...analysisData, updated_at: new Date().toISOString() })
      .eq('id', analysisRowId);
    if (saveError) throw new Error(`Could not save the analysis: ${saveError.message}`);

    return new Response(
      JSON.stringify({ status: 'completed', provider, fallbackReasons: providerErrors, message: `AI analysis generated successfully using ${provider}` }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );

  } catch (err) {
    console.error('Analysis error:', err);
    // The request body was already consumed above. Use the parsed ID instead of cloning it.
    if (analysisRowId) {
      await supabase.from('ai_analysis')
        .update({ status: 'failed', error_message: (err instanceof Error ? err.message : String(err)).slice(0, 1500), updated_at: new Date().toISOString() })
        .eq('id', analysisRowId);
    }
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err), testId }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
