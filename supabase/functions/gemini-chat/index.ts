// Illuminator — AI Chat Edge Function (multi-user, v2)
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

// Chat needs quick replies: Flash-Lite first, the larger Flash as backup.
// Override the first choice with the GEMINI_CHAT_MODEL secret.
const GEMINI_MODELS = [...new Set([Deno.env.get('GEMINI_CHAT_MODEL') || 'gemini-3.5-flash-lite', 'gemini-3.8-flash'])];
const GROQ_MODEL = 'openai/gpt-oss-20b';
const GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';
const OPENROUTER_MODEL = 'openrouter/free';
const CHAT_PROVIDER_TIMEOUT_MS = 35_000;

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const geminiApiKey = Deno.env.get('GEMINI_API_KEY')!;
const groqApiKey = Deno.env.get('GROQ_API_KEY') || '';
const openRouterApiKey = Deno.env.get('OPENROUTER_API_KEY') || '';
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

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

type CompatibleContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type CompatibleMessage = {
  role: string;
  content: string | CompatibleContentPart[];
};

async function generateWithCompatibleProvider(
  providerName: 'Groq' | 'OpenRouter',
  apiKey: string,
  model: string,
  messages: CompatibleMessage[],
  requestSignal?: AbortSignal,
): Promise<string> {
  const endpoint = providerName === 'Groq'
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : 'https://openrouter.ai/api/v1/chat/completions';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: requestSignal ? AbortSignal.any([requestSignal, AbortSignal.timeout(CHAT_PROVIDER_TIMEOUT_MS)]) : AbortSignal.timeout(CHAT_PROVIDER_TIMEOUT_MS),
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.4,
      ...(providerName === 'Groq'
        // Prompt + limit must fit Groq's free-tier tokens-per-minute budget.
        ? { max_completion_tokens: 2000, ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}) }
        : { max_tokens: 4096 }),
    }),
  });
  if (!response.ok) {
    const body = await response.text();
    let detail = body;
    try {
      const parsed = JSON.parse(body);
      const providerError = parsed?.error && typeof parsed.error === 'object' ? parsed.error as Record<string, unknown> : null;
      if (typeof providerError?.message === 'string') detail = providerError.message;
    } catch { /* use short plain-text response */ }
    throw new Error(`${providerName} API error ${response.status}: ${detail.replace(/\s+/g, ' ').slice(0, 320)}`);
  }
  const result = await response.json();
  const choices = Array.isArray(result.choices) ? result.choices : [];
  const choice = (choices[0] && typeof choices[0] === 'object' ? choices[0] : {}) as Record<string, unknown>;
  const providerMessage = choice.message && typeof choice.message === 'object' ? choice.message as Record<string, unknown> : {};
  const content = providerMessage.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map(part => part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string'
        ? (part as Record<string, unknown>).text as string
        : '').join('\n')
      : '';
  const answer = text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
  if (!answer) {
    const finish = typeof choice.finish_reason === 'string' ? ` (finish reason: ${choice.finish_reason})` : '';
    const providerError = result.error && typeof result.error === 'object' ? result.error as Record<string, unknown> : null;
    const detail = typeof providerError?.message === 'string' ? `: ${providerError.message.slice(0, 220)}` : '';
    throw new Error(`${providerName} returned no text${finish}${detail}`);
  }
  return answer;
}

const SYSTEM_INSTRUCTION = `You are a JEE test performance analyst AI assistant. You help students understand their test performance data from Physics Wallah (PW) tests.

CRITICAL RULES:
1. Use ONLY the data provided in the context. Never invent numbers, scores, ranks, or any data.
2. Clearly distinguish between factual data (from PW) and your interpretive observations.
3. If the user asks about something you don't have data for, say so honestly.
4. For unattempted tests, NEVER claim the user made mistakes, had any accuracy, or demonstrated performance. Only discuss test structure.
5. When comparing tests, identify them by Test #, Test Name, and Date.
6. When discussing subjects, clearly label Physics, Chemistry, or Maths.
7. Use actual stored metrics from the provided context.
8. Sound like a thoughtful tutor chatting naturally. Answer the question directly in a few clear sentences; use a short list only when it makes practical next steps easier to follow.
9. Never use report titles, markdown headings, tables, horizontal separators, bold/italic markup, or dashboard-style summaries.
10. Never include score, marks, percentages, rank, percentile, correct/wrong/skipped counts, accuracy, attempt rate, time, marks-per-hour, sample sizes, or other statistical figures in an answer. Use the stored numeric data privately to guide qualitative advice. Question numbers may be included only to identify a specific question.
11. Never expose raw JSON to the user. Present information in a human-readable way.
12. If asked about specific questions, use the question data provided in context.
13. Do not pretend to know information that PW did not provide.
14. Use calculations from the application internally rather than recomputing them for display.
15. For best/worst test questions, use the provided comparison context to guide a qualitative answer; do not state metric values.
16. JEE is a competitive exam. Treat supplied rank and percentile as useful internal context; do not infer either from marks or disclose numerical values.
17. Never make college, cutoff, or category outcome claims from generic score bands.
18. For a specific-question request, use the cached PW question metadata, student's marked answer, correctness, options, topic and solution provided in context. Explain likely causes only when supported by those details. If an attached question image is present, inspect it; if only a URL is provided, do not claim to have viewed its contents.
19. Reuse persisted summary, patterns, focus_areas, next_steps, and legacy topic/question findings from the stored per-test analysis when present. Do not claim a background analysis was completed if its findings are absent or still analyzing.
20. If the user asks you to show or write out a question, reproduce the question text and options when available. When the question is image-based, inspect the attached image if one is present; the chat will show that image below your answer. Do not say you cannot view images when an image part was attached.
21. If the question text is only in an attached image and the user asks to write it out, read and transcribe the visible question and options as accurately as possible. Do not claim a question image or solution resource is unavailable if its URL appears in the supplied question data; the chat will display the image and add clickable solution links automatically. Do not paste raw image or video URLs into your answer.
22. A chat turn must answer from the selected test's saved analysis and any specifically loaded cached question rows; it must not ask the user to regenerate analysis when the relevant saved findings are already in context.
23. For global recurring-topic questions, use CROSS-TEST TOPIC DATA when present. Do not say you lack cross-test topic access when that data is included.
24. Classify standard JEE Mains papers by a 300-mark maximum and JEE Advanced papers by a 180-mark maximum. Tests with other maxima, including 96-mark short tests, are other tests and must not be mixed into either exam comparison.
25. When the user compares Mains with Advanced, explicitly explain that JEE Advanced is generally harder, while difficulty varies by paper. Compare PW percentile/rank within each exam when available; otherwise use normalized performance and explain the limitation. Never compare raw marks across the different maximums as if they were equivalent.`;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function getQuestionNumber(question: Record<string, unknown>): number | null {
  const raw = asRecord(question.raw_data);
  const nested = asRecord(raw.question);
  const n = Number(nested.questionNumber ?? raw.questionNumber ?? question.question_number);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function getQuestionImageUrls(question: Record<string, unknown>): string[] {
  const media = asRecord(question.question_media);
  const stored = Array.isArray(media.image_urls) ? media.image_urls : [];
  const raw = asRecord(question.raw_data);
  const nested = asRecord(raw.question);
  const imageIds = asRecord(nested.imageIds);
  const extracted = Object.values(imageIds).flatMap(item => {
    const image = asRecord(item);
    const base = typeof image.baseUrl === 'string' ? image.baseUrl.replace(/\/$/, '') : '';
    const key = typeof image.key === 'string' ? image.key.replace(/^\//, '') : '';
    return base && key ? [`${base}/${key}`] : [];
  });
  return [...new Set([...stored, ...extracted].filter((url): url is string => typeof url === 'string' && url.startsWith('https://')))];
}

function selectQuestionsForMessage(questions: Record<string, unknown>[], message: string): Record<string, unknown>[] {
  const requestedSubject = /\bphysics\b/i.test(message)
    ? 'physics'
    : /\bchem(?:istry)?\b/i.test(message)
      ? 'chemistry'
      : /\bmaths?\b|\bmathematics\b/i.test(message)
        ? 'math'
        : null;
  const scopedQuestions = requestedSubject
    ? questions.filter(q => {
        const subject = String(q.subject || '').toLowerCase();
        return requestedSubject === 'math' ? subject.includes('math') : subject.includes(requestedSubject);
      })
      : questions;
  const orderedQuestions = [...scopedQuestions].sort((a, b) => (getQuestionNumber(a) ?? Number.MAX_SAFE_INTEGER) - (getQuestionNumber(b) ?? Number.MAX_SAFE_INTEGER));
  const requested = new Set<number>();
  const numberPattern = /\b(?:question|q)\s*(?:(?:number|no\.?)\s*)?#?\s*(\d+)\b/gi;
  for (const match of message.matchAll(numberPattern)) requested.add(Number(match[1]));
  if (requested.size > 0) {
    return orderedQuestions.filter(q => {
      const number = getQuestionNumber(q);
      return number !== null && requested.has(number);
    }).slice(0, 6);
  }
  const asksWrong = /wrong|incorrect|mistake/i.test(message);
  const asksSkipped = /skip|missed|unattempted|not attempted/i.test(message);
  const ordinal = message.match(/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th)\b/i)?.[1]?.toLowerCase();
  const ordinalIndex = ordinal ? ({ first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, fifth: 4, '5th': 4 } as Record<string, number>)[ordinal] : null;
  const outcomes = orderedQuestions.filter(q =>
    (asksWrong && isIncorrectQuestion(q)) || (asksSkipped && isSkippedQuestion(q)),
  );
  if (outcomes.length > 0) return ordinalIndex !== null ? outcomes.slice(ordinalIndex, ordinalIndex + 1) : outcomes.slice(0, 3);
  const incorrect = orderedQuestions.filter(isIncorrectQuestion);
  return (incorrect.length > 0 ? incorrect : orderedQuestions).slice(0, ordinalIndex !== null ? ordinalIndex + 1 : 3);
}

function isIncorrectQuestion(question: Record<string, unknown>): boolean {
  const status = String(question.status || '').toLowerCase();
  if (/wrong|incorrect/.test(status) || status === 'false' || status === '0') return true;
  const raw = asRecord(question.raw_data);
  const result = asRecord(raw.yourResult);
  const isCorrect = result.isCorrect ?? raw.isCorrect;
  return isCorrect === false || isCorrect === 0 || isCorrect === 'false';
}

function isSkippedQuestion(question: Record<string, unknown>): boolean {
  const status = String(question.status || '').toLowerCase();
  if (/skip|unattempt|not.?attempt|unanswered/.test(status)) return true;
  const raw = asRecord(question.raw_data);
  const result = asRecord(raw.yourResult);
  const attempted = result.isAttempted ?? result.attempted ?? raw.isAttempted ?? raw.attempted;
  return attempted === false || attempted === 0 || attempted === 'false';
}

function buildCrossTestTopicContext(
  questionRows: Record<string, unknown>[],
  tests: Record<string, unknown>[],
): string {
  const testById = new Map(tests.map(test => [String(test.id), test]));
  const groups = new Map<string, {
    subject: string; chapter: string; topic: string; subtopic: string;
    wrong: number; correct: number; skipped: number; testIds: Set<string>; wrongTestIds: Set<string>;
  }>();
  let wrongRows = 0;
  for (const question of questionRows) {
    const testId = String(question.test_id || '');
    const test = testById.get(testId);
    if (!test || !test.is_attempted) continue;
    const subject = String(question.subject || 'Subject not provided');
    const chapter = String(question.chapter || 'Chapter not provided');
    const topic = String(question.topic || '').trim();
    const subtopic = String(question.subtopic || '').trim();
    if (!topic) continue;
    const key = [subject, chapter, topic, subtopic].join('|').toLowerCase();
    const group = groups.get(key) || {
      subject, chapter, topic, subtopic, wrong: 0, correct: 0, skipped: 0,
      testIds: new Set<string>(), wrongTestIds: new Set<string>(),
    };
    group.testIds.add(testId);
    if (isIncorrectQuestion(question)) {
      group.wrong++;
      wrongRows++;
      group.wrongTestIds.add(testId);
    } else if (/correct|right/.test(String(question.status || '').toLowerCase()) || ['true', '1'].includes(String(question.status || '').toLowerCase())) {
      group.correct++;
    } else if (isSkippedQuestion(question)) {
      group.skipped++;
    }
    groups.set(key, group);
  }

  const ranked = [...groups.values()].filter(group => group.wrong > 0)
    .sort((a, b) => b.wrongTestIds.size - a.wrongTestIds.size || b.wrong - a.wrong)
    .slice(0, 12);
  if (wrongRows === 0 || ranked.length === 0) {
    return `\nCROSS-TEST TOPIC DATA: No topic-labeled incorrect question rows were found across the attempted tests. Do not guess recurring topics; say the synced question rows do not currently identify any.\n`;
  }
  const testNumbers = (ids: Set<string>) => [...ids]
    .map(id => testById.get(id))
    .filter(Boolean)
    .map(test => `#${test!.test_number}`)
    .join(', ');
  return `\nCROSS-TEST TOPIC DATA (computed directly from saved PW question rows; use this for global recurring-topic questions):\n${ranked.map(group =>
    `- ${group.subject} | ${group.chapter} | ${group.topic}${group.subtopic ? ` / ${group.subtopic}` : ''}: wrong=${group.wrong}, correct=${group.correct}, skipped=${group.skipped}, tests=${testNumbers(group.wrongTestIds)}`,
  ).join('\n')}\n`;
}

function buildQuestionMediaLinks(questions: Record<string, unknown>[], message: string): string {
  if (!/image|photo|picture|show|see|display|write.*question|question.*text|solution|solve|missed|skipped/i.test(message)) return '';
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const question of questions.slice(0, 3)) {
    const number = getQuestionNumber(question);
    const label = number ? `Question ${number}` : 'Question';
    for (const url of getQuestionImageUrls(question)) {
      if (!seen.has(url)) {
        seen.add(url);
        lines.push(`![${label}](${url})`);
      }
    }
    const solutionMedia = asRecord(question.solution_media);
    const solutionImages = Array.isArray(solutionMedia.image_urls) ? solutionMedia.image_urls : [];
    for (const url of solutionImages) {
      if (typeof url === 'string' && url.startsWith('https://') && !seen.has(url)) {
        seen.add(url);
        lines.push(`![${label} solution](${url})`);
      }
    }
    const solutionVideos = Array.isArray(solutionMedia.video_urls) ? solutionMedia.video_urls : [];
    for (const url of solutionVideos) {
      if (typeof url === 'string' && url.startsWith('https://') && !seen.has(url)) {
        seen.add(url);
        lines.push(`[Open ${label.toLowerCase()} solution video](${url})`);
      }
    }
  }
  return lines.length > 0 ? `\n\n${lines.join('\n\n')}` : '';
}

function buildWrongTopicAnswer(questions: Record<string, unknown>[], message: string): string | null {
  if (!/\btopic\b|\bsubtopics?\b/i.test(message) || !/wrong|incorrect|mistake/i.test(message)) return null;
  const wrongQuestions = questions.filter(isIncorrectQuestion);
  if (wrongQuestions.length === 0) return null;
  const lines = wrongQuestions.map((q, index) => {
    const number = getQuestionNumber(q);
    return `- Question ${number ?? index + 1}: ${q.topic || 'Topic not provided'} / ${q.subtopic || 'Subtopic not provided'}${q.chapter ? ` (Chapter: ${q.chapter})` : ''}`;
  });
  return `From the synced question details, these are the incorrectly answered questions and their topics:\n${lines.join('\n')}`;
}

function formatQuestionContext(questions: Record<string, unknown>[]): string {
  if (questions.length === 0) return 'No matching question rows are stored for this test. Synchronize this test again to refresh its question details.\n';
  let context = `Cached detailed question data (${questions.length} relevant question(s); loaded only for this question-specific request):\n`;
  questions.forEach((q, index) => {
    const number = getQuestionNumber(q);
    const raw = asRecord(q.raw_data);
    const nested = asRecord(raw.question);
    const yourResult = asRecord(raw.yourResult);
    context += `\nQuestion ${number ?? index + 1} (PW question id ${q.question_id}): Subject=${q.subject || 'N/A'}, Chapter=${q.chapter || asRecord(nested.chapterId).name || 'N/A'}, Topic=${q.topic || asRecord(nested.topicId).name || 'N/A'}, Subtopic=${q.subtopic || asRecord(nested.subTopicId).name || 'N/A'}, Difficulty=${q.difficulty_code ?? nested.difficultyLevel ?? 'N/A'}, Status=${q.status || yourResult.status || 'N/A'}, Marks available=${q.marks ?? nested.positiveMarks ?? 'N/A'}, Marks earned=${yourResult.score ?? 'N/A'}, Time=${q.time_seconds ?? yourResult.timeTaken ?? 'N/A'} seconds\n`;
    if (q.question_content) context += `Question text: ${String(q.question_content).slice(0, 1800)}\n`;
    const imageUrls = getQuestionImageUrls(q);
    if (imageUrls.length) context += `Question image URL(s): ${imageUrls.join(', ')}\n`;
    if (q.options) context += `Options: ${JSON.stringify(q.options).slice(0, 1200)}\n`;
    if (q.correct_answer) context += `Correct answer: ${q.correct_answer}\n`;
    if (q.user_answer) context += `Student's answer: ${q.user_answer}\n`;
    if (q.solution) context += `Solution text: ${String(q.solution).slice(0, 1800)}\n`;
    if (q.solution_media) context += `Solution media: ${JSON.stringify(q.solution_media).slice(0, 1200)}\n`;
  });
  return context;
}

async function loadGeminiImageParts(questions: Record<string, unknown>[]): Promise<Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>> {
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  const seen = new Set<string>();
  const candidates = questions.flatMap(q => {
    const number = getQuestionNumber(q);
    const solutionMedia = asRecord(q.solution_media);
    const solutionImages = Array.isArray(solutionMedia.image_urls) ? solutionMedia.image_urls : [];
    return [
      ...getQuestionImageUrls(q).map(url => ({ number, label: 'Question image', url })),
      ...solutionImages
        .filter((url): url is string => typeof url === 'string' && url.startsWith('https://'))
        .map(url => ({ number, label: 'Official solution image', url })),
    ];
  })
    .filter(candidate => !seen.has(candidate.url) && !!seen.add(candidate.url))
    .slice(0, 1);
  const images = await Promise.all(candidates.map(async ({ number, label, url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || parsed.hostname !== 'static.pw.live') return null;
      const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) return null;
      const length = Number(response.headers.get('content-length') || 0);
      if (length > 800_000) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > 800_000) return null;
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
      return {
        text: `${label} for question ${number ?? 'shown above'}:`,
        inlineData: { mimeType: response.headers.get('content-type')!.split(';')[0], data: btoa(binary) },
      };
    } catch (error) {
      console.warn('Could not load a cached PW question image for Gemini:', error instanceof Error ? error.message : String(error));
      return null;
    }
  }));
  images.forEach(image => {
    if (image) parts.push({ text: image.text }, { inlineData: image.inlineData });
  });
  return parts;
}

function buildCompatibleMessages(
  contents: Array<{ role: string; parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> }>,
  includeImages: boolean,
): CompatibleMessage[] {
  return [
    { role: 'system', content: SYSTEM_INSTRUCTION },
    ...contents.map(item => {
      const parts: CompatibleContentPart[] = item.parts.flatMap((part): CompatibleContentPart[] => {
        if (part.text) return [{ type: 'text' as const, text: part.text }];
        if (includeImages && part.inlineData) {
          return [{
            type: 'image_url' as const,
            image_url: { url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}` },
          }];
        }
        return [];
      });
      const role = item.role === 'model' ? 'assistant' : 'user';
      const hasImage = parts.some(part => part.type === 'image_url');
      return {
        role,
        content: includeImages && hasImage ? parts : parts.filter(part => part.type === 'text').map(part => part.type === 'text' ? part.text : '').join('\n'),
      };
    }),
  ];
}

function buildTestSpecificContext(
  test: Record<string, unknown>,
  perf: Record<string, unknown> | null,
  subjects: Record<string, unknown>[],
  aiAnalysis: Record<string, unknown> | null,
  questions: Record<string, unknown>[],
): string {
  const isAttempted = test.is_attempted as boolean;
  const testNumber = test.test_number as number;
  const testName = test.name as string;
  const testDate = test.test_date as string | null;

  let context = `=== SELECTED TEST CONTEXT ===\nTest #${testNumber}: ${testName}\nDate: ${testDate || 'N/A'}\nAttempted: ${isAttempted}\n\n`;

  if (isAttempted && perf) {
    const overallRank = Number(perf.rank);
    const overallPercentile = Number(perf.percentile);
    context += `OVERALL PERFORMANCE:\n`;
    context += `- Score: ${perf.score}/${perf.max_marks}\n`;
    context += `- Percentage: ${perf.percentage}%\n`;
    context += `- Rank: ${Number.isFinite(overallRank) && overallRank > 0 ? overallRank : 'Not supplied'}\n`;
    context += `- Percentile: ${Number.isFinite(overallPercentile) && overallPercentile > 0 ? overallPercentile : 'Not supplied'}\n`;
    context += `- Correct: ${perf.correct}\n`;
    context += `- Wrong: ${perf.wrong}\n`;
    context += `- Skipped: ${perf.skipped}\n`;
    context += `- Attempt %: ${perf.attempt_percentage}%\n`;
    context += `- Accuracy %: ${perf.accuracy_percentage}%\n`;
    context += `- Total Time: ${perf.total_time_seconds}s\n\n`;
  } else if (!isAttempted) {
    context += `NOTE: This test has not been attempted. Performance data is not available. Only test structure data is available.\n\n`;
  }

  if (subjects.length > 0) {
    context += `SUBJECT-WISE PERFORMANCE:\n`;
    subjects.forEach(s => {
      const raw = (s.raw_data && typeof s.raw_data === 'object' ? s.raw_data : {}) as Record<string, unknown>;
      const rankValue = Number(raw.rank ?? s.rank);
      const percentileValue = Number(raw.percentile ?? s.percentile);
      const rank = Number.isFinite(rankValue) && rankValue > 0 ? rankValue : 'Not supplied';
      const percentile = Number.isFinite(percentileValue) && percentileValue > 0 ? percentileValue : 'Not supplied';
      context += `- ${s.subject}: Score=${s.score}, Rank=${rank}, Percentile=${percentile}, Correct=${s.correct}, Wrong=${s.wrong}, Skipped=${s.skipped}, Accuracy=${s.accuracy}%, Attempt=${s.attempt_percentage}%, Time=${s.time_seconds}s, Marks/Hour=${s.marks_per_hour ?? 'N/A'}\n`;
    });
    context += '\n';
  }

  if (aiAnalysis && aiAnalysis.ai_analysis) {
    context += `STORED AI ANALYSIS (already generated):\n`;
    const ai = aiAnalysis.ai_analysis as Record<string, unknown>;
    for (const [key, value] of Object.entries(ai)) {
      if (typeof value === 'string' && value.trim()) {
        context += `${key}: ${value.trim()}\n`;
      } else if (Array.isArray(value) && value.length > 0) {
        context += `${key}:\n`;
        (value as string[]).forEach(item => context += `  - ${item}\n`);
      }
    }
    context += '\n';
  }

  if (questions.length > 0) {
    context += formatQuestionContext(questions);
  }

  return context;
}

function buildGlobalContext(
  tests: Record<string, unknown>[],
  performances: Record<string, unknown>[],
  subjects: Record<string, unknown>[],
  aiAnalyses: Record<string, unknown>[],
  userMessage: string,
): string {
  let context = `=== GLOBAL TEST PERFORMANCE CONTEXT ===\n`;
  context += `Attempted tests in dataset: ${tests.length}\n\n`;

  // Build a map of test_id to performance
  const perfMap = new Map<string, Record<string, unknown>>();
  performances.forEach(p => perfMap.set(p.test_id as string, p));

  const subjMap = new Map<string, Record<string, unknown>[]>();
  subjects.forEach(s => {
    const tid = s.test_id as string;
    if (!subjMap.has(tid)) subjMap.set(tid, []);
    subjMap.get(tid)!.push(s);
  });

  const analysisMap = new Map<string, Record<string, unknown>>();
  aiAnalyses.forEach(analysis => {
    const testId = analysis.test_id as string;
    if (!analysisMap.has(testId)) analysisMap.set(testId, analysis);
  });

  context += `TEST SUMMARIES (chronological order):\n`;
  const comparableTests: Array<{ test: Record<string, unknown>; examType: 'mains' | 'advanced' | 'other'; percentage: number; rank: number | null; percentile: number | null }> = [];
  tests.forEach(t => {
    const perf = perfMap.get(t.id as string);
    const storedAnalysis = analysisMap.get(t.id as string);
    const deterministic = storedAnalysis?.deterministic_analysis as Record<string, unknown> | null;
    const deterministicOverall = deterministic?.overall as Record<string, unknown> | null;
    const isAttempted = t.is_attempted as boolean;
    const availableMaxMarks = Number(perf?.max_marks ?? deterministicOverall?.max_marks ?? t.max_marks ?? 0);
    const examType = Math.round(availableMaxMarks) === 300
      ? 'mains'
      : Math.round(availableMaxMarks) === 180
        ? 'advanced'
        : 'other';
    const examLabel = examType === 'mains' ? 'JEE Mains' : examType === 'advanced' ? 'JEE Advanced' : 'Other test';
    context += `\nTest #${t.test_number}: ${t.name} (${t.test_date || 'N/A'}) [${examLabel}, max ${availableMaxMarks || 'not supplied'}]\n`;
    if (isAttempted && (perf || deterministicOverall)) {
      const score = Number(perf?.score ?? deterministicOverall?.score ?? 0);
      const maxMarks = availableMaxMarks;
      const percentage = Number(perf?.percentage ?? deterministicOverall?.percentage ?? (maxMarks > 0 ? score / maxMarks * 100 : 0));
      const rankValue = Number(perf?.rank ?? deterministicOverall?.rank);
      const percentileValue = Number(perf?.percentile ?? deterministicOverall?.percentile);
      const rank = Number.isFinite(rankValue) && rankValue > 0 ? rankValue : null;
      const percentile = Number.isFinite(percentileValue) && percentileValue > 0 ? percentileValue : null;
      context += `  Score: ${score}/${maxMarks}, Percentage: ${percentage}%, Rank: ${rank ?? 'Not supplied'}, Percentile: ${percentile ?? 'Not supplied'}\n`;
      context += `  Correct: ${perf?.correct ?? deterministicOverall?.correct ?? 'N/A'}, Wrong: ${perf?.wrong ?? deterministicOverall?.wrong ?? 'N/A'}, Skipped: ${perf?.skipped ?? deterministicOverall?.skipped ?? 'N/A'}, Accuracy: ${perf?.accuracy_percentage ?? deterministicOverall?.accuracy_percentage ?? 'N/A'}%, Time: ${perf?.total_time_seconds ?? deterministicOverall?.total_time_seconds ?? 'N/A'}s\n`;
      if (maxMarks > 0) comparableTests.push({ test: t, examType, percentage, rank, percentile });
      const storedSubjects = Array.isArray(deterministic?.subjects)
        ? deterministic.subjects as Record<string, unknown>[]
        : [];
      const testSubjs = subjMap.get(t.id as string) || storedSubjects;
      if (testSubjs.length > 0) {
        context += `  Subjects: `;
        testSubjs.forEach(s => {
          const rawSubject = s.raw_data as Record<string, unknown> | null;
          const percentile = rawSubject?.percentile ?? s.percentile ?? 'N/A';
          const rank = rawSubject?.rank ?? s.rank ?? 'N/A';
          context += `${s.subject}=${s.score}(${s.accuracy}% accuracy, rank ${rank}, percentile ${percentile}) `;
        });
        context += '\n';
      }
    } else if (isAttempted) {
      context += `  [Attempted; score and rank are not present in stored performance or analysis data]\n`;
    } else {
      context += `  [Not attempted]\n`;
    }
  });

  context += `\nSTANDARD EXAM COMPARISON (exclude other/short tests):\n`;
  for (const examType of ['mains', 'advanced'] as const) {
    const group = comparableTests.filter(test => test.examType === examType);
    const label = examType === 'mains' ? 'JEE Mains' : 'JEE Advanced';
    if (group.length === 0) {
      context += `- ${label}: no attempted standard tests with performance data.\n`;
      continue;
    }
    const avgPercentage = group.reduce((sum, test) => sum + test.percentage, 0) / group.length;
    const percentiles = group.filter(test => test.percentile !== null);
    const avgPercentile = percentiles.length > 0
      ? percentiles.reduce((sum, test) => sum + test.percentile!, 0) / percentiles.length
      : null;
    context += `- ${label}: ${group.length} attempted test(s), average normalized score ${avgPercentage.toFixed(1)}%`;
    if (avgPercentile !== null) context += `, average PW percentile ${avgPercentile.toFixed(2)}`;
    context += '.\n';
  }
  context += 'For Mains-versus-Advanced questions, note Advanced is generally harder (paper difficulty varies); prefer within-exam PW percentiles/ranks, then normalized percentages. Raw marks have different maxima and are not directly comparable.\n';

  if (comparableTests.length > 0) {
    const percentileTests = comparableTests.filter(t => t.percentile !== null);
    const rankedTests = comparableTests.filter(t => t.rank !== null);
    const metric = percentileTests.length > 0
      ? { label: 'reported percentile (higher is better)', tests: percentileTests, value: (t: typeof comparableTests[number]) => t.percentile!, compare: (a: number, b: number) => b - a, format: (n: number) => `${n}%ile` }
      : rankedTests.length > 0
        ? { label: 'reported rank (lower is better)', tests: rankedTests, value: (t: typeof comparableTests[number]) => t.rank!, compare: (a: number, b: number) => a - b, format: (n: number) => `rank ${n}` }
        : { label: 'score percentage (no rank/percentile supplied)', tests: comparableTests, value: (t: typeof comparableTests[number]) => t.percentage, compare: (a: number, b: number) => b - a, format: (n: number) => `${n.toFixed(2)}%` };
    const sorted = [...metric.tests].sort((a, b) => metric.compare(metric.value(a), metric.value(b)));
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    context += `\nBEST AND WORST TESTS (compared by ${metric.label}; only tests with that metric):\n`;
    context += `- Best: Test #${best.test.test_number} (${best.test.name}, ${best.test.test_date || 'N/A'}) — ${metric.format(metric.value(best))}\n`;
    context += `- Worst: Test #${worst.test.test_number} (${worst.test.name}, ${worst.test.test_date || 'N/A'}) — ${metric.format(metric.value(worst))}\n`;
    if (metric.tests.length < comparableTests.length) context += `- Note: ${comparableTests.length - metric.tests.length} attempted test(s) lack this metric and are excluded from this comparison.\n`;
  } else {
    context += `\nBEST AND WORST TESTS: Not enough attempted test score data is stored to compare tests.\n`;
  }

  // Subject trends
  const subjectAgg: Record<string, { scores: number[]; accuracies: number[] }> = {
    Physics: { scores: [], accuracies: [] },
    Chemistry: { scores: [], accuracies: [] },
    Maths: { scores: [], accuracies: [] },
  };
  subjects.forEach(s => {
    const subj = s.subject as string;
    if (subjectAgg[subj]) {
      subjectAgg[subj].scores.push(s.score as number);
      subjectAgg[subj].accuracies.push(s.accuracy as number);
    }
  });

  context += `\nSUBJECT TRENDS:\n`;
  for (const [subj, data] of Object.entries(subjectAgg)) {
    if (data.scores.length > 0) {
      const avgScore = data.scores.reduce((a, b) => a + b, 0) / data.scores.length;
      const avgAcc = data.accuracies.reduce((a, b) => a + b, 0) / data.accuracies.length;
      context += `- ${subj}: Avg Score=${avgScore.toFixed(2)}, Avg Accuracy=${avgAcc.toFixed(2)}%, Tests=${data.scores.length}\n`;
    }
  }

  // Reuse persisted topic/question findings for relevant chat requests instead
  // of rerunning the full analysis during every chat turn.
  const completedAnalyses = [...analysisMap.values()].filter(a => a.status === 'completed' && a.ai_analysis);
  if (completedAnalyses.length > 0) {
    const asksQuestionOrTopic = /question|\bq\s*#?\s*\d+|topic|subtopic|chapter|strong|weak|mistake|wrong|incorrect/i.test(userMessage);
    if (asksQuestionOrTopic) {
      const testMatch = userMessage.match(/test\s*#?\s*(\d+)/i);
      const questionMatch = userMessage.match(/\b(?:question|q)\s*(?:(?:number|no\.?)\s*)?#?\s*(\d+)\b/i);
      const requestedTestNumber = testMatch ? Number(testMatch[1]) : null;
      const requestedQuestionNumber = questionMatch ? Number(questionMatch[1]) : null;
      context += `\nSTORED AI TOPIC AND QUESTION FINDINGS (previously generated and saved for these tests):\n`;
      completedAnalyses.forEach(analysis => {
        const test = tests.find(t => t.id === analysis.test_id);
        if (!test || (requestedTestNumber !== null && Number(test.test_number) !== requestedTestNumber)) return;
        const ai = asRecord(analysis.ai_analysis);
        const categories = requestedQuestionNumber !== null
          ? ['question_level_findings']
          : ['topic_observations', 'subtopic_observations', 'strengths', 'weaknesses', 'actionable_suggestions', 'study_plan'];
        const selected: Record<string, string[]> = {};
        for (const category of categories) {
          const values = Array.isArray(ai[category]) ? (ai[category] as unknown[]).filter((item): item is string => typeof item === 'string') : [];
          const relevant = requestedQuestionNumber !== null
            ? values.filter(item => new RegExp(`\\b(?:question|q)\\s*(?:(?:number|no\\.?)\\s*)?#?\\s*${requestedQuestionNumber}\\b`, 'i').test(item))
            : values.slice(0, 5);
          if (relevant.length > 0) selected[category] = relevant;
        }
        if (requestedQuestionNumber === null) {
          for (const field of ['summary', 'patterns', 'focus_areas', 'next_steps']) {
            const value = ai[field];
            if (typeof value === 'string' && value.trim()) selected[field] = [value.trim()];
          }
        }
        if (Object.keys(selected).length > 0) context += `\nTest #${test.test_number} (${test.name}) saved findings: ${JSON.stringify(selected)}\n`;
      });
    } else {
      context += `\nSTORED AI ANALYSES:\n`;
      completedAnalyses.forEach(a => {
        const test = tests.find(t => t.id === a.test_id);
        if (test) context += `- Test #${test.test_number} (${test.name}): detailed analysis saved\n`;
      });
    }
  }

  context += `\nIndividual question details are loaded for specific-question help when a test is identified. For global topic questions, use cross-test topic data if provided. Never claim details are available unless they appear in the context.\n`;

  return context;
}

// Read all rows for many tests: short id lists keep URLs valid, and paging
// avoids silently stopping at PostgREST's 1000-row limit.
async function selectForTests(table: string, columns: string, testIds: string[], completedOnly = false): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < testIds.length; i += 100) {
    for (let from = 0; ; from += 1000) {
      let query = supabase.from(table).select(columns).in('test_id', testIds.slice(i, i + 100));
      if (completedOnly) query = query.eq('status', 'completed').order('created_at', { ascending: false });
      const { data, error } = await query.order('id').range(from, from + 999);
      if (error) {
        console.error(`Could not load ${table}:`, error.message);
        break;
      }
      rows.push(...((data || []) as unknown as Record<string, unknown>[]));
      if (!data || data.length < 1000) break;
    }
  }
  return rows;
}

// The app numbers attempted tests 1, 2, 3… by date, counting an attempt listed
// under several batches once. Chat must use the same numbers.
async function loadAttempts(userId: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('tests')
      .select('id, test_number, name, test_date, max_marks, is_attempted, mapping_id')
      .eq('user_id', userId)
      .eq('is_attempted', true)
      .order('test_number', { ascending: true })
      .order('id')
      .range(from, from + 999);
    if (error) throw new Error(`Could not load your tests: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const seen = new Set<unknown>();
  return rows
    .filter(row => !row.mapping_id || (!seen.has(row.mapping_id) && !!seen.add(row.mapping_id)))
    .sort((a, b) => String(a.test_date || '').localeCompare(String(b.test_date || '')) || String(a.id).localeCompare(String(b.id)))
    .map((row, index) => ({ ...row, test_number: index + 1 }));
}

// "AITS - 2" or "Practice Test 03" is a name, not test number 2 or 3.
function nameToNumber(message: string, tests: Record<string, unknown>[]): string {
  const byLength = [...tests].sort((a, b) => String(b.name).length - String(a.name).length);
  for (const test of byLength) {
    const name = String(test.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?<![a-z0-9])${name}(?![a-z0-9])`, 'i');
    if (pattern.test(message)) return message.replace(pattern, `test #${test.test_number}`);
  }
  return message;
}

function parseJsonResponse(text: string): Record<string, unknown> | null {
  try {
    let cleaned = text.trim();
    cleaned = cleaned.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '');
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1) {
      cleaned = cleaned.substring(firstBrace, lastBrace + 1);
    }
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const message = body.message as string;
    const testId = body.testId as string | null;
    const history = (body.history || []) as ChatMessage[];

    if (!message) {
      return new Response(
        JSON.stringify({ error: 'message is required' }),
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

    // Build context
    let context = '';
    let questionRowsForImages: Record<string, unknown>[] = [];

    if (testId) {
      // Test-specific context
      const { data: test } = await supabase
        .from('tests')
        .select('*')
        .eq('id', testId)
        .eq('user_id', userId)
        .maybeSingle();

      if (test) {
        const attempts = await loadAttempts(userId);
        test.test_number = attempts.find(row => row.id === testId || (test.mapping_id && row.mapping_id === test.mapping_id))?.test_number ?? 0;
      }

      if (!test) {
        return new Response(
          JSON.stringify({ error: 'Test not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      const { data: perf } = await supabase
        .from('test_performance')
        .select('*')
        .eq('test_id', testId)
        .maybeSingle();

      const { data: subjects } = await supabase
        .from('subject_performance')
        .select('*')
        .eq('test_id', testId);

      const { data: aiAnalysis } = await supabase
        .from('ai_analysis')
        .select('*')
        .eq('test_id', testId)
        .eq('status', 'completed')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      // Load questions only when the user's message seems to need them
      const needsQuestionData = /question|\bq\s*#?\s*\d+|wrong|correct|mistake|chapter|topic|difficulty|solve|answer|which.*question|what.*question/i.test(message);
      let questions: Record<string, unknown>[] = [];
      if (needsQuestionData) {
        const { data: qs, error: questionsError } = await supabase
          .from('questions')
          .select('*')
          .eq('test_id', testId);
        if (questionsError) console.error('Could not load question rows for chat:', questionsError.message);
        questions = selectQuestionsForMessage(qs || [], message);
        questionRowsForImages = questions;
        const directAnswer = buildWrongTopicAnswer(questions, message);
        if (directAnswer) {
          return new Response(
            JSON.stringify({ response: `${directAnswer}${buildQuestionMediaLinks(questions, message)}` }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
        if ((qs || []).length === 0 && questionsError) {
          return new Response(
            JSON.stringify({ response: `I couldn't load this test's saved question details (database query failed: ${questionsError.message}). The sync may have completed, but the question rows aren't accessible to chat yet.` }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
        if ((qs || []).length === 0) {
          return new Response(
            JSON.stringify({ response: 'This test has no saved question-level rows in the database yet. The sync may have saved the overall score and subject totals without saving each question. Deploy the latest pw-sync function, then sync this test once more; after rows are saved, chat can report the wrong questions’ topics and subtopics.' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
      }

      context = buildTestSpecificContext(test, perf, subjects || [], aiAnalysis, questions);
      if (needsQuestionData && questions.length === 0) context += `\n${formatQuestionContext(questions)}`;
    } else {
      // Only attempted tests carry results, and only they belong in the comparison.
      const tests = await loadAttempts(userId) as any[];
      const question = nameToNumber(message, tests);

      if (tests.length === 0) {
        return new Response(
          JSON.stringify({ response: 'No test data is available yet. Please synchronize with PW first to load your test data.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      const testIds = tests.map(t => t.id);
      const perfs = await selectForTests('test_performance', 'test_id, score, max_marks, percentage, rank, percentile, correct, wrong, skipped, accuracy_percentage, total_time_seconds', testIds);
      const subjects = await selectForTests('subject_performance', 'test_id, subject, score, accuracy, raw_data', testIds);
      const aiAnalyses = await selectForTests('ai_analysis', 'test_id, status, ai_analysis, deterministic_analysis', testIds, true);

      context = buildGlobalContext(tests, perfs, subjects, aiAnalyses, question);

      // If the user's question seems to need question-level data, load it for the relevant test
      const testMatch = question.match(/test\s*#?\s*(\d+)/i);
      const needsQuestionData = /question|\bq\s*#?\s*\d+|wrong|incorrect|mistake|chapter|topic|difficulty|solve|answer/i.test(message);
      const asksCrossTestTopics = !testMatch
        && /topic|subtopic|chapter/i.test(message)
        && /wrong|incorrect|mistake|repeat|weak|strong|best|worst/i.test(message);
      if (asksCrossTestTopics) {
        const allTopicRows = await selectForTests('questions', 'test_id,subject,chapter,topic,subtopic,status', testIds);
        context += buildCrossTestTopicContext(allTopicRows, tests);
      }
      if (testMatch && needsQuestionData) {
        const testNum = parseInt(testMatch[1]);
        const targetTest = tests.find(t => t.test_number === testNum);
        if (targetTest) {
          const { data: qs } = await supabase
            .from('questions')
            .select('*')
            .eq('test_id', targetTest.id);
          context += `\n=== QUESTION DATA FOR TEST #${testNum} ===\n`;
          questionRowsForImages = selectQuestionsForMessage(qs || [], message);
          context += formatQuestionContext(questionRowsForImages);
        }
      } else if (needsQuestionData && !asksCrossTestTopics) {
        context += `\nThe user asked about question-level details but did not identify a test number. Ask which test they mean before discussing a specific question.\n`;
      }
    }

    // Keep prompts within the smaller provider input-token budgets. Question
    // context is placed last so it survives the cap when older summaries exist.
    context = context.slice(-6_500);

    // Build compact conversation history for Gemini.
    const contents: Array<{ role: string; parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> }> = [];

    let historyBudget = 2_400;
    const recentHistory = history.slice(-10);
    const compactHistory: typeof contents = [];
    // Allocate the same small memory budget from newest to oldest so recent
    // exchanges stay intact while up to two more exchanges remain in context.
    for (let index = recentHistory.length - 1; index >= 0 && historyBudget > 0; index--) {
      const msg = recentHistory[index];
      const remainingMessages = index + 1;
      const charLimit = Math.min(700, Math.max(1, Math.floor(historyBudget / remainingMessages)));
      const text = String(msg.content || '').slice(-charLimit);
      if (!text) continue;
      compactHistory.unshift({
        role: msg.role === 'user' ? 'user' : 'model',
        parts: [{ text }],
      });
      historyBudget -= text.length;
    }
    contents.push(...compactHistory);

    // Add context and current message
    const questionImageParts = await loadGeminiImageParts(questionRowsForImages);
    contents.push({
      role: 'user',
      parts: [{ text: `${context}\n\nUSER QUESTION: ${message}` }, ...questionImageParts],
    });

    let responseText = '';
    let geminiFailure = '';
    for (const model of geminiApiKey ? GEMINI_MODELS : []) {
      try {
        const geminiResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiApiKey },
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(CHAT_PROVIDER_TIMEOUT_MS)]),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
            contents,
            // Deep thinking made chat replies exceed the timeout.
            generationConfig: { maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: 'low' } },
          }),
        });

        if (!geminiResponse.ok) {
          geminiFailure = `Gemini API error ${geminiResponse.status}: ${(await geminiResponse.text()).replace(/\s+/g, ' ').slice(0, 200)}`;
          console.warn(`Gemini chat failed with ${model}:`, geminiFailure);
          if ([404, 429, 500, 503].includes(geminiResponse.status)) continue;
          break;
        }

        responseText = geminiText(await geminiResponse.json());
        geminiFailure = '';
        break;
      } catch (error) {
        if (req.signal.aborted) throw error;
        geminiFailure = error instanceof Error ? error.message : String(error);
        console.warn(`Gemini chat failed with ${model}:`, geminiFailure);
        break;
      }
    }

    const providerErrors = geminiFailure ? [geminiFailure] : [];
    const hasImages = contents.some(item => item.parts.some(part => part.inlineData));
    const groqModels = hasImages ? [GROQ_VISION_MODEL, GROQ_MODEL] : [GROQ_MODEL, GROQ_VISION_MODEL];
    for (const model of groqApiKey ? groqModels : []) {
      if (responseText) break;
      try {
        const compatibleMessages = buildCompatibleMessages(contents, model === GROQ_VISION_MODEL);
        responseText = await generateWithCompatibleProvider('Groq', groqApiKey, model, compatibleMessages, req.signal);
      } catch (error) {
        if (req.signal.aborted) throw error;
        const message = error instanceof Error ? error.message : String(error);
        providerErrors.push(message);
        console.warn('Groq chat failed:', message);
      }
    }
    if (!responseText && openRouterApiKey) {
      try {
        // openrouter/free automatically selects a free model that supports
        // image understanding when image_url parts are present.
        const compatibleMessages = buildCompatibleMessages(contents, true);
        responseText = await generateWithCompatibleProvider('OpenRouter', openRouterApiKey, OPENROUTER_MODEL, compatibleMessages, req.signal);
        console.info('Chat response generated with OpenRouter fallback');
      } catch (error) {
        if (req.signal.aborted) throw error;
        const message = error instanceof Error ? error.message : String(error);
        providerErrors.push(message);
        console.warn('OpenRouter chat failed:', message);
      }
    }
    if (!responseText) throw new Error(providerErrors.join(' | ') || 'No configured AI provider returned a response');

    const mediaLinks = buildQuestionMediaLinks(questionRowsForImages, message);
    return new Response(
      JSON.stringify({ response: `${responseText.trim()}${mediaLinks}`, fallbackReasons: providerErrors }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );

  } catch (err) {
    if (req.signal.aborted) return new Response(null, { status: 499, headers: corsHeaders });
    console.error('Chat error:', err);
    const rawError = err instanceof Error ? err.message : String(err);
    const safeError = /413|input tokens per minute|request too large/i.test(rawError)
      ? 'This request still contains too much context for the AI provider. Try asking about one question or one test at a time.'
      : rawError.length > 500 ? `${rawError.slice(0, 500)}…` : rawError;
    return new Response(
      JSON.stringify({ error: safeError }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
