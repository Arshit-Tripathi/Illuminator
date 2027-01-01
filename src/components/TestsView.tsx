import { useState, useMemo, useRef, useEffect } from 'react';
import type { Test, Subject, ChatMessage, AiAnalysisContent, TestCategory } from '@/types';
import { formatDate, formatNumber } from '@/types';
import { formatDuration, calculateMarksPerHour, getScopedMetric, filterTestsByCategory, needsAnalysis } from '@/lib/api';
import { Card, Button, Badge, Spinner, EmptyState, ExamCategorySelector } from '@/components/exports';
import { sendChatMessage, saveChat, createChat, updateChatMessages } from '@/lib/api';
import { ChatMessageContent } from '@/components/ChatMessageContent';
import {
  ArrowLeft, Send, Save, RefreshCw, MessageSquare, Brain, Square, ArrowDown, ArrowUp,
  CheckCircle2, XCircle, CircleDot, Clock, ChevronRight, BookOpen, Pencil,
} from 'lucide-react';

interface TestsViewProps {
  tests: Test[];
  category: TestCategory;
  onCategoryChange: (category: TestCategory) => void;
  selectedTestPwId: string | null;
  onBack: () => void;
  onRegenerateAnalysis: (testId: string, force?: boolean) => Promise<void>;
  isOnline: boolean;
  analysisRunning?: boolean;
}

export function TestsView({ tests, category, onCategoryChange, selectedTestPwId, onBack, onRegenerateAnalysis, isOnline, analysisRunning = false }: TestsViewProps) {
  const [openTestPwId, setOpenTestPwId] = useState<string | null>(null);

  useEffect(() => {
    if (selectedTestPwId) setOpenTestPwId(null);
  }, [selectedTestPwId]);

  // If selectedTestPwId is set (from dashboard click), open that test
  const effectiveOpenPwId = selectedTestPwId || openTestPwId;
  const openTest = effectiveOpenPwId ? tests.find(t => t.pw_test_id === effectiveOpenPwId) : null;

  const handleOpen = (pwTestId: string) => {
    setOpenTestPwId(pwTestId);
  };

  const handleBack = () => {
    setOpenTestPwId(null);
    onBack();
  };

  if (tests.length === 0) {
    return (
      <EmptyState
        title="No Tests Available"
        description="Synchronize with Physics Wallah to load your test history. All tests from your batch will appear here in chronological order."
        icon={<BookOpen size={48} />}
      />
    );
  }

  if (openTest) {
    return (
      <TestDetailView
        key={openTest.id}
        test={openTest}
        onBack={handleBack}
        onRegenerateAnalysis={onRegenerateAnalysis}
        isOnline={isOnline}
        analysisRunning={analysisRunning}
      />
    );
  }

  return (
    <TestHistoryTable
      tests={filterTestsByCategory(tests, category)}
      allTests={tests}
      category={category}
      onCategoryChange={onCategoryChange}
      onOpen={handleOpen}
    />
  );
}

function TestHistoryTable({
  tests, allTests, category, onCategoryChange, onOpen,
}: {
  tests: Test[];
  allTests: Test[];
  category: TestCategory;
  onCategoryChange: (category: TestCategory) => void;
  onOpen: (pwTestId: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-200">Test History</h2>
        <div className="flex flex-wrap items-center gap-3">
          <ExamCategorySelector tests={allTests} value={category} onChange={onCategoryChange} />
          <span className="text-sm text-slate-500">{tests.length} tests</span>
        </div>
      </div>
      {tests.length === 0 ? (
        <EmptyState
          title="No Tests in This Category"
          description="Choose All Tests to see short tests and any papers that are not classified as standard Mains or Advanced."
          icon={<BookOpen size={48} />}
        />
      ) :
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700/50 bg-slate-800/40">
                <th className="text-left px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Test #</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-400 min-w-[160px]">Test Name</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Date</th>
                <th className="min-w-[96px] text-right px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Score</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Rank</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Percentile</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Correct</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Wrong</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Skipped</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Accuracy %</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Total Time</th>
                <th className="text-center px-3 py-2.5 font-medium text-slate-400 whitespace-nowrap">Analysis</th>
              </tr>
            </thead>
            <tbody>
              {tests.map(test => {
                const perf = test.performance;
                const attempted = test.is_attempted;
                return (
                  <tr
                    key={test.id}
                    className="border-b border-slate-800/40 hover:bg-slate-800/30 transition-colors"
                  >
                    <td className="px-3 py-2.5 text-slate-300 font-medium whitespace-nowrap">
                      {test.test_number}
                    </td>
                    <td className="px-3 py-2.5 text-slate-200 max-w-[200px] truncate" title={test.name}>
                      {test.name}
                    </td>
                    <td className="px-3 py-2.5 text-slate-400 whitespace-nowrap">{formatDate(test.test_date)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-200 tabular-nums whitespace-nowrap">
                      {formatNumber(perf?.score ?? 0, 0)}/{formatNumber(test.max_marks ?? perf?.max_marks ?? 0, 0)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-300 tabular-nums">{attempted ? (perf?.rank || 0) : '—'}</td>
                    <td className="px-3 py-2.5 text-right text-slate-300 tabular-nums">{attempted ? formatNumber(perf?.percentile ?? 0, 1) : '—'}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <span className={attempted ? 'text-green-400' : 'text-slate-500'}>{perf?.correct ?? 0}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <span className={(perf?.wrong ?? 0) > 0 ? 'text-red-400' : 'text-slate-400'}>{perf?.wrong ?? 0}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <span className={(perf?.skipped ?? 0) > 0 ? 'text-amber-400' : 'text-slate-400'}>{perf?.skipped ?? 0}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-300 tabular-nums">{formatNumber(perf?.accuracy_percentage ?? 0, 1)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-400 tabular-nums whitespace-nowrap">{formatDuration(perf?.total_time_seconds ?? 0)}</td>
                    <td className="px-3 py-2.5 text-center">
                      <Button size="sm" variant="ghost" onClick={() => onOpen(test.pw_test_id)}>
                        Open <ChevronRight size={14} className="inline" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      }
    </div>
  );
}

function TestDetailView({
  test, onBack, onRegenerateAnalysis, isOnline, analysisRunning,
}: {
  test: Test;
  onBack: () => void;
  onRegenerateAnalysis: (testId: string, force?: boolean) => Promise<void>;
  isOnline: boolean;
  analysisRunning: boolean;
}) {
  const perf = test.performance;
  const attempted = test.is_attempted;
  const aiAnalysis = test.ai_analysis;
  const aiContent = aiAnalysis?.ai_analysis as AiAnalysisContent | null;
  const conversationalAnalysis = aiContent
    ? [aiContent.summary, aiContent.patterns, aiContent.focus_areas, aiContent.next_steps]
        .filter((item): item is string => typeof item === 'string')
        .map(item => item.trim())
        .filter(Boolean)
    : [];
  const analysisParagraphs = aiContent
    ? [
        aiContent.overall_observations,
        aiContent.subject_observations,
        aiContent.question_difficulty_observations,
        aiContent.topic_observations,
        aiContent.subtopic_observations,
        aiContent.notable_patterns,
        aiContent.strengths,
        aiContent.weaknesses,
        aiContent.actionable_suggestions,
        aiContent.study_plan,
      ].flatMap(items => Array.isArray(items) ? items : [])
        .map(item => item.trim())
        .filter((item, index, all) => item.length > 0 && all.indexOf(item) === index)
    : [];
  const [regenerating, setRegenerating] = useState(false);
  const [analysisClock, setAnalysisClock] = useState(Date.now());
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [editingChatMessageIndex, setEditingChatMessageIndex] = useState<number | null>(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const [chatSaved, setChatSaved] = useState(false);
  const [savingChat, setSavingChat] = useState(false);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [showJumpTop, setShowJumpTop] = useState(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);
  // Opening a test is what starts its AI analysis.
  useEffect(() => {
    if (isOnline && needsAnalysis(test)) onRegenerateAnalysis(test.id, false).catch(() => { /* shown on the card */ });
  }, [test.id]);
  useEffect(() => {
    if (aiAnalysis?.status !== 'analyzing') return;
    const timer = window.setInterval(() => setAnalysisClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [aiAnalysis?.status]);
  const analysisUpdatedAt = aiAnalysis?.updated_at ? Date.parse(aiAnalysis.updated_at) : 0;
  const analysisStalled = aiAnalysis?.status === 'analyzing'
    && (!analysisUpdatedAt || analysisClock - analysisUpdatedAt > 4 * 60_000);

  const updateChatScrollButtons = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowJumpBottom(remaining > 100);
    setShowJumpTop(el.scrollTop > 300);
  };

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [chatMessages]);

  const handleSendChat = async () => {
    if (!chatInput.trim() || chatLoading) return;
    const previousMessages = editingChatMessageIndex === null ? chatMessages : chatMessages.slice(0, editingChatMessageIndex);
    const userMsg: ChatMessage = {
      role: 'user',
      content: chatInput.trim(),
      timestamp: new Date().toISOString(),
    };
    const newMessages = [...previousMessages, userMsg];
    setChatMessages(newMessages);
    setChatInput('');
    setEditingChatMessageIndex(null);
    setChatLoading(true);
    setChatError(null);

    try {
      const controller = new AbortController();
      chatAbortRef.current = controller;
      const response = await sendChatMessage(userMsg.content, test.id, previousMessages, controller.signal);
      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: response,
        timestamp: new Date().toISOString(),
      };
      const updatedMessages = [...newMessages, assistantMsg];
      setChatMessages(updatedMessages);

      // Persist chat (as unsaved)
      if (!chatId) {
        const id = await createChat(test.id, updatedMessages);
        setChatId(id);
      } else {
        await updateChatMessages(chatId, updatedMessages);
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setChatError(err instanceof Error ? err.message : 'Failed to send message');
      }
    } finally {
      chatAbortRef.current = null;
      setChatLoading(false);
    }
  };

  const handleSaveChat = async () => {
    if (!chatId || chatMessages.length === 0) return;
    setSavingChat(true);
    try {
      const title = `Test ${test.test_number}: ${test.name}`;
      await saveChat(chatId, title);
      setChatSaved(true);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to save chat');
    } finally {
      setSavingChat(false);
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    try {
      await onRegenerateAnalysis(test.id);
    } catch {
      // error handled by parent
    } finally {
      setRegenerating(false);
    }
  };

  const subjects: Subject[] = ['Physics', 'Chemistry', 'Maths'];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft size={16} /> Back to Test History
          </Button>
          <h2 className="text-xl font-bold text-slate-100 mt-2">
            Test {test.test_number}: {test.name}
          </h2>
          <p className="text-sm text-slate-400 mt-1">{formatDate(test.test_date)}</p>
        </div>
        {!attempted && (
          <Badge variant="warning">Not Attempted</Badge>
        )}
      </div>

      {/* Overall Performance */}
      <Card className="p-5">
        <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wider mb-4">Overall Performance</h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <DetailMetric label="Score" value={formatNumber(perf?.score ?? 0, 0)} />
          <DetailMetric label="Maximum Marks" value={formatNumber(test.max_marks ?? 0, 0)} />
          <DetailMetric label="Percentage" value={`${formatNumber(perf?.percentage ?? 0, 1)}%`} />
          <DetailMetric label="Rank" value={attempted ? (perf?.rank?.toString() ?? '—') : '—'} />
          <DetailMetric label="Percentile" value={attempted ? `${formatNumber(perf?.percentile ?? 0, 1)}%` : '—'} />
          <DetailMetric label="Correct" value={(perf?.correct ?? 0).toString()} icon={<CheckCircle2 size={14} className="text-green-400" />} />
          <DetailMetric label="Wrong" value={(perf?.wrong ?? 0).toString()} icon={<XCircle size={14} className="text-red-400" />} />
          <DetailMetric label="Skipped" value={(perf?.skipped ?? 0).toString()} icon={<CircleDot size={14} className="text-amber-400" />} />
          <DetailMetric label="Attempt %" value={formatNumber(perf?.attempt_percentage ?? 0, 1)} />
          <DetailMetric label="Accuracy %" value={formatNumber(perf?.accuracy_percentage ?? 0, 1)} />
          <DetailMetric label="Total Time" value={formatDuration(perf?.total_time_seconds ?? 0)} icon={<Clock size={14} className="text-slate-400" />} />
        </div>
      </Card>

      {/* Subject-wise Analysis */}
      <Card className="p-5">
        <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wider mb-4">Subject-wise Analysis</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700/50">
                <th className="text-left py-2 px-3 font-medium text-slate-400">Subject</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Score</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Correct</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Wrong</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Skipped</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Percentile</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Accuracy %</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Attempt %</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Time</th>
                <th className="text-right py-2 px-3 font-medium text-slate-400">Marks/Hour</th>
              </tr>
            </thead>
            <tbody>
              {subjects.map(subjName => {
                const subj = test.subjects.find(s => s.subject === subjName);
                return (
                  <tr key={subjName} className="border-b border-slate-800/30 hover:bg-slate-800/20">
                    <td className="py-2.5 px-3 font-medium text-slate-200">{subjName}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-200">{formatNumber(subj?.score ?? 0, 0)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-green-400">{subj?.correct ?? 0}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-red-400">{subj?.wrong ?? 0}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-amber-400">{subj?.skipped ?? 0}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-300">
                      {attempted && subj && getScopedMetric(test, subjName, 'Percentile') > 0
                        ? `${formatNumber(getScopedMetric(test, subjName, 'Percentile'), 1)}%`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-300">{formatNumber(subj?.accuracy ?? 0, 1)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-300">{formatNumber(subj?.attempt_percentage ?? 0, 1)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-400 whitespace-nowrap">{formatDuration(subj?.time_seconds ?? 0)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-300">
                      {subj?.marks_per_hour !== null && subj?.marks_per_hour !== undefined
                        ? formatNumber(subj.marks_per_hour, 2)
                        : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* AI Analysis */}
      <Card className="p-5">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Brain size={18} className="text-blue-400" />
            <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wider">AI Analysis</h3>
          </div>
          <div className="flex items-center gap-2">
            {aiAnalysis && (
              <Badge variant={aiAnalysis.status === 'completed' ? 'success' : aiAnalysis.status === 'failed' || analysisStalled ? 'error' : 'info'}>
                {analysisStalled ? 'stalled' : aiAnalysis.status}
              </Badge>
            )}
            {isOnline && (
              <Button
                size="sm"
                variant="secondary"
                onClick={handleRegenerate}
                disabled={regenerating || (analysisRunning && !regenerating)}
              >
                {regenerating ? <Spinner size={14} /> : <RefreshCw size={14} />}
                Regenerate
              </Button>
            )}
          </div>
        </div>

        {aiAnalysis?.status === 'analyzing' && !analysisStalled && (
          <div className="flex items-center gap-3 py-8 justify-center">
            <Spinner />
            <span className="text-sm text-slate-400">Analyzing test and question data with AI. This may take a couple of minutes...</span>
          </div>
        )}

        {analysisStalled && (
          <div className="py-5 text-center">
            <p className="text-sm text-amber-300 mb-2">This analysis has stopped responding. You can retry it.</p>
            {isOnline && <Button size="sm" variant="secondary" onClick={handleRegenerate} disabled={regenerating || analysisRunning}>
              {regenerating ? <Spinner size={14} /> : <RefreshCw size={14} />} Retry Analysis
            </Button>}
          </div>
        )}

        {aiAnalysis?.status === 'failed' && (
          <div className="py-4 text-center">
            <p className="text-sm text-red-400 mb-2">AI analysis failed: {aiAnalysis.error_message}</p>
            {isOnline && (
              <Button size="sm" variant="secondary" onClick={handleRegenerate} disabled={regenerating || analysisRunning}>
                Retry Analysis
              </Button>
            )}
          </div>
        )}

        {aiAnalysis?.status === 'pending' && !isOnline && (
          <p className="text-sm text-slate-500 py-4 text-center">
            AI analysis is pending. It will be generated when you're online and synced.
          </p>
        )}

        {aiContent && aiAnalysis?.status === 'completed' && (
          <div className="max-w-3xl space-y-3">
            <p className="text-sm leading-6 text-slate-400">Here’s what stands out from this test.</p>
            {(conversationalAnalysis.length > 0 ? conversationalAnalysis : analysisParagraphs).map((item, index) => (
              <p key={`${index}-${item.slice(0, 24)}`} className="text-sm leading-6 text-slate-300">
                {item}
              </p>
            ))}
          </div>
        )}

        {!aiAnalysis && isOnline && (
          <div className="py-4 text-center">
            <p className="text-sm text-slate-400 mb-2">No AI analysis yet.</p>
            <Button size="sm" variant="secondary" onClick={handleRegenerate} disabled={regenerating || analysisRunning}>
              Generate Analysis
            </Button>
          </div>
        )}

        {!aiAnalysis && !isOnline && (
          <p className="text-sm text-slate-500 py-4 text-center">
            No AI analysis available. Connect to the internet and sync to generate.
          </p>
        )}
      </Card>

      {/* Test-specific AI Chat */}
      <Card className="p-5">
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-2">
            <MessageSquare size={18} className="text-blue-400" />
            <h3 className="text-sm font-semibold text-slate-200">Ask AI about this test</h3>
          </div>
          <div className="flex flex-col items-end">
            {chatMessages.length > 0 && !chatSaved && (
              <Button
                size="sm"
                variant="secondary"
                onClick={handleSaveChat}
                disabled={savingChat || !chatId}
              >
                <Save size={14} /> Save Chat
              </Button>
            )}
            {chatSaved && <Badge variant="success">Saved</Badge>}
            {chatMessages.length > 0 && !chatSaved && (
              <p className="mt-1 text-xs text-slate-500">Want to keep this conversation? Select Save Chat.</p>
            )}
          </div>
        </div>

        {/* Chat messages */}
        {chatMessages.length > 0 && (
          <div className="relative">
          <div ref={chatScrollRef} onScroll={updateChatScrollButtons} className="space-y-3 mb-3 max-h-[400px] overflow-y-auto">
            {chatMessages.map((msg, i) => (
              <div key={i} className={msg.role === 'user' ? 'group flex justify-end' : 'flex justify-start'}>
                {msg.role === 'user' ? (
                  <div className="flex max-w-[80%] flex-col items-end">
                    <div className="rounded-lg bg-blue-600/20 border border-blue-500/30 px-3 py-2 text-sm text-slate-100"><ChatMessageContent content={msg.content} /></div>
                    {!chatLoading && <button type="button" onClick={() => { setChatInput(msg.content); setEditingChatMessageIndex(i); chatInputRef.current?.focus(); }} title="Edit prompt" aria-label="Edit prompt" className="mt-1 inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-500 opacity-0 transition-opacity hover:bg-slate-700/50 hover:text-slate-200 focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"><Pencil size={12} /> Edit</button>}
                  </div>
                ) : (
                  <div className="max-w-[80%] rounded-lg bg-slate-700/30 border border-slate-600/30 px-3 py-2 text-sm text-slate-200"><ChatMessageContent content={msg.content} /></div>
                )}
              </div>
            ))}
            {chatLoading && (
              <div className="flex justify-start">
                <div className="rounded-lg bg-slate-700/30 border border-slate-600/30 px-3 py-2">
                  <Spinner size={16} />
                </div>
              </div>
            )}
          </div>
          {showJumpBottom && <button type="button" onClick={() => chatScrollRef.current?.scrollTo({ top: chatScrollRef.current.scrollHeight, behavior: 'smooth' })} className="absolute bottom-2 right-2 rounded-full border border-slate-600 bg-slate-800 p-2 text-slate-200 shadow-lg" aria-label="Go to latest message"><ArrowDown size={16} /></button>}
          {showJumpTop && <button type="button" onClick={() => chatScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })} className="absolute top-2 right-2 rounded-full border border-slate-600 bg-slate-800 p-2 text-slate-200 shadow-lg" aria-label="Go to top of chat"><ArrowUp size={16} /></button>}
          </div>
        )}

        {chatError && (
          <div className="mb-3 text-xs text-red-400 bg-red-500/5 border border-red-500/10 rounded-lg px-3 py-2">
            {chatError}
          </div>
        )}

        {/* Chat input */}
        {editingChatMessageIndex !== null && <div className="mb-2 flex items-center justify-between rounded-lg border border-blue-500/20 bg-blue-500/5 px-3 py-2 text-xs text-blue-200"><span>Editing your message</span><button type="button" onClick={() => { setEditingChatMessageIndex(null); setChatInput(''); }} className="text-slate-400 hover:text-slate-200">Cancel</button></div>}
        <div className="flex gap-2">
          <input
            ref={chatInputRef}
            id="test-ai-question"
            name="test-ai-question"
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSendChat()}
            placeholder="Ask about your performance, specific questions, patterns..."
            disabled={!isOnline || chatLoading}
            className="flex-1 rounded-lg border border-slate-700/60 bg-slate-800/80 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:outline-none disabled:opacity-50"
          />
          {chatLoading ? (
            <Button variant="secondary" onClick={() => chatAbortRef.current?.abort()} aria-label="Stop response"><Square size={15} fill="currentColor" /> Stop</Button>
          ) : (
            <Button onClick={handleSendChat} disabled={!isOnline || !chatInput.trim()}>
              <Send size={16} />
            </Button>
          )}
        </div>
        {!isOnline && (
          <p className="text-xs text-amber-400 mt-2">AI chat is unavailable while offline.</p>
        )}
      </Card>

      {/* Back button */}
      <div>
        <Button variant="secondary" onClick={onBack}>
          <ArrowLeft size={16} /> Back to Test History
        </Button>
      </div>
    </div>
  );
}

function DetailMetric({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-slate-800/40 border border-slate-700/30 p-3">
      <div className="text-xs text-slate-400 uppercase tracking-wider mb-1">{label}</div>
      <div className="flex items-center gap-1.5">
        {icon}
        <span className="text-base font-semibold text-slate-100 tabular-nums">{value}</span>
      </div>
    </div>
  );
}
