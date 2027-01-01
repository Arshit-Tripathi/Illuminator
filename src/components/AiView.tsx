import { useState, useRef, useEffect } from 'react';
import type { Test, ChatMessage } from '@/types';
import { Card, Button, Spinner, Badge } from '@/components/exports';
import { findMentionedTest, needsAnalysis, sendChatMessage, fetchSavedChats, saveChat, createChat, deleteChat } from '@/lib/api';
import { deleteCachedChat, getCachedChats } from '@/lib/offline-cache';
import { ChatMessageContent } from '@/components/ChatMessageContent';
import { Brain, Send, Save, MessageSquare, Sparkles, Trash2, Square, ArrowDown, ArrowUp, Pencil } from 'lucide-react';

interface AiViewProps {
  tests: Test[];
  isOnline: boolean;
  onAnalyze: (testId: string, force?: boolean) => Promise<void>;
}

export function AiView({ tests, isOnline, onAnalyze }: AiViewProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [editingMessageIndex, setEditingMessageIndex] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const [chatSaved, setChatSaved] = useState(false);
  const [savingChat, setSavingChat] = useState(false);
  const [savedChats, setSavedChats] = useState<Array<{ id: string; title: string; messages: ChatMessage[] }>>([]);
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [showJumpTop, setShowJumpTop] = useState(false);

  useEffect(() => {
    // Load saved chats
    (async () => {
      try {
        const remote = await fetchSavedChats();
        setSavedChats(remote.map(c => ({ id: c.id, title: c.title || 'Untitled', messages: c.messages || [] })));
      } catch {
        // Try cached
        const cached = await getCachedChats();
        const saved = cached.filter(c => c.is_saved);
        setSavedChats(saved.map(c => ({ id: c.id, title: c.title || 'Untitled', messages: c.messages || [] })));
      }
    })();
  }, []);

  const updateScrollButtons = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    setShowJumpBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 100);
    setShowJumpTop(el.scrollTop > 300);
  };

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (container) container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const suggestedQuestions = [
    'How is my performance changing over time?',
    'Which subject is my weakest?',
    'Which tests were my best and worst?',
    'Am I improving my speed?',
    'Which topics do I repeatedly get wrong?',
  ];

  const handleSend = async (msgText?: string) => {
    const text = (msgText || input).trim();
    if (!text || loading) return;

    const previousMessages = editingMessageIndex === null ? messages : messages.slice(0, editingMessageIndex);
    const userMsg: ChatMessage = {
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    const newMessages = [...previousMessages, userMsg];
    setMessages(newMessages);
    setInput('');
    setEditingMessageIndex(null);
    setLoading(true);
    setError(null);

    // Asking about a particular test starts its analysis, alongside the answer.
    const mentioned = findMentionedTest(text, tests);
    if (mentioned && needsAnalysis(mentioned)) onAnalyze(mentioned.id, false).catch(() => { /* shown on the test page */ });

    try {
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const response = await sendChatMessage(text, null, previousMessages, controller.signal);
      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: response,
        timestamp: new Date().toISOString(),
      };
      const updatedMessages = [...newMessages, assistantMsg];
      setMessages(updatedMessages);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Failed to send message');
      }
    } finally {
      abortControllerRef.current = null;
      setLoading(false);
    }
  };

  const handleSaveChat = async () => {
    if (messages.length === 0) return;
    setSavingChat(true);
    try {
      // For global chat, create a chat record if we don't have one
      if (!chatId) {
        const id = await createChat(null, messages);
        setChatId(id);
        await saveChat(id, `Global AI Chat - ${new Date().toLocaleDateString()}`);
      } else {
        await saveChat(chatId, `Global AI Chat - ${new Date().toLocaleDateString()}`);
      }
      setChatSaved(true);
      // Reload saved chats
      const remote = await fetchSavedChats();
      setSavedChats(remote.map(c => ({ id: c.id, title: c.title || 'Untitled', messages: c.messages || [] })));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save chat');
    } finally {
      setSavingChat(false);
    }
  };

  const handleDeleteChat = async (id: string) => {
    setDeletingChatId(id);
    setError(null);
    try {
      await deleteChat(id);
      await deleteCachedChat(id);
      setSavedChats(chats => chats.filter(chat => chat.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete chat');
    } finally {
      setDeletingChatId(null);
    }
  };

  const startNewChat = () => {
    setMessages([]);
    setInput('');
    setEditingMessageIndex(null);
    setChatId(null);
    setChatSaved(false);
    setError(null);
  };

  if (tests.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <Brain className="mb-4 text-slate-600" size={48} />
        <h3 className="text-lg font-semibold text-slate-300 mb-2">No Data for AI Analysis</h3>
        <p className="text-sm text-slate-500 max-w-md">
          Synchronize with Physics Wallah first. The AI assistant needs your test data to answer questions about your performance.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="text-blue-400" size={22} />
          <h2 className="text-lg font-semibold text-slate-200">AI Test Analyst</h2>
        </div>
        <div className="flex flex-col items-end">
          <div className="flex gap-2">
            {messages.length > 0 && !chatSaved && (
              <Button size="sm" variant="secondary" onClick={handleSaveChat} disabled={savingChat}>
                <Save size={14} /> Save Chat
              </Button>
            )}
            {chatSaved && <Badge variant="success">Saved</Badge>}
            {messages.length > 0 && (
              <Button size="sm" variant="ghost" onClick={startNewChat}>
                New Chat
              </Button>
            )}
          </div>
          {messages.length > 0 && !chatSaved && (
            <p className="mt-1 text-xs text-slate-500">Want to keep this conversation? Select Save Chat.</p>
          )}
        </div>
      </div>

      {/* Saved Chats */}
      {savedChats.length > 0 && messages.length === 0 && (
        <Card className="p-4">
          <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Saved Conversations</h3>
          <div className="space-y-2">
            {savedChats.map(chat => (
              <SavedChatItem
                key={chat.id}
                chat={chat}
                deleting={deletingChatId === chat.id}
                onDelete={() => handleDeleteChat(chat.id)}
              />
            ))}
          </div>
        </Card>
      )}

      {/* Chat Messages */}
      {messages.length > 0 ? (
        <Card className="p-4">
          <div className="relative">
          <div ref={messagesContainerRef} onScroll={updateScrollButtons} className="space-y-3 max-h-[500px] overflow-y-auto mb-3">
            {messages.map((msg, i) => (
              <div key={i} className={msg.role === 'user' ? 'group flex justify-end' : 'flex justify-start'}>
                {msg.role === 'user' ? (
                  <div className="flex max-w-[80%] flex-col items-end">
                    <div className="rounded-lg bg-blue-600/20 border border-blue-500/30 px-4 py-2.5 text-sm text-slate-100"><ChatMessageContent content={msg.content} /></div>
                    {!loading && <button type="button" onClick={() => { setInput(msg.content); setEditingMessageIndex(i); inputRef.current?.focus(); }} title="Edit prompt" aria-label="Edit prompt" className="mt-1 inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-500 opacity-0 transition-opacity hover:bg-slate-700/50 hover:text-slate-200 focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"><Pencil size={12} /> Edit</button>}
                  </div>
                ) : (
                  <div className="max-w-[85%] rounded-lg bg-slate-700/30 border border-slate-600/30 px-4 py-2.5 text-sm text-slate-200"><ChatMessageContent content={msg.content} /></div>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="rounded-lg bg-slate-700/30 border border-slate-600/30 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <Spinner size={16} />
                    <span className="text-sm text-slate-400">Analyzing your data...</span>
                  </div>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
          {showJumpBottom && <button type="button" onClick={() => messagesContainerRef.current?.scrollTo({ top: messagesContainerRef.current.scrollHeight, behavior: 'smooth' })} className="absolute bottom-2 right-2 rounded-full border border-slate-600 bg-slate-800 p-2 text-slate-200 shadow-lg" aria-label="Go to latest message"><ArrowDown size={16} /></button>}
          {showJumpTop && <button type="button" onClick={() => messagesContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })} className="absolute top-2 right-2 rounded-full border border-slate-600 bg-slate-800 p-2 text-slate-200 shadow-lg" aria-label="Go to top of chat"><ArrowUp size={16} /></button>}
          </div>
        </Card>
      ) : (
        <Card className="p-6">
          <div className="text-center mb-4">
            <MessageSquare className="mx-auto mb-3 text-slate-600" size={32} />
            <p className="text-sm text-slate-400">
              Ask anything about your test performance across all your synchronized tests.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {suggestedQuestions.map(q => (
              <button
                key={q}
                onClick={() => handleSend(q)}
                disabled={!isOnline}
                className="text-left rounded-lg border border-slate-700/50 bg-slate-800/30 px-3 py-2.5 text-sm text-slate-300 hover:border-blue-500/30 hover:bg-slate-800/50 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {q}
              </button>
            ))}
          </div>
        </Card>
      )}

      {error && (
        <div className="text-xs text-red-400 bg-red-500/5 border border-red-500/10 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {/* Chat Input */}
      {editingMessageIndex !== null && <div className="flex items-center justify-between rounded-lg border border-blue-500/20 bg-blue-500/5 px-3 py-2 text-xs text-blue-200"><span>Editing your message</span><button type="button" onClick={() => { setEditingMessageIndex(null); setInput(''); }} className="text-slate-400 hover:text-slate-200">Cancel</button></div>}
      <div className="flex gap-2">
        <input
          ref={inputRef}
          id="global-ai-question"
          name="global-ai-question"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSend()}
          placeholder="Ask about your test performance..."
          disabled={!isOnline || loading}
          className="flex-1 rounded-lg border border-slate-700/60 bg-slate-800/80 px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:outline-none disabled:opacity-50"
        />
        {loading ? (
          <Button variant="secondary" onClick={() => abortControllerRef.current?.abort()} aria-label="Stop response">
            <Square size={15} fill="currentColor" /> Stop
          </Button>
        ) : (
          <Button onClick={() => handleSend()} disabled={!isOnline || !input.trim()}>
            <Send size={16} />
          </Button>
        )}
      </div>
      {!isOnline && (
        <p className="text-xs text-amber-400">AI chat is unavailable while offline. You can still view saved conversations.</p>
      )}
    </div>
  );
}

function SavedChatItem({
  chat, deleting, onDelete,
}: {
  chat: { id: string; title: string; messages: ChatMessage[] };
  deleting: boolean;
  onDelete: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="group rounded-lg border border-slate-700/40 bg-slate-800/20">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full text-left px-3 py-2.5 flex items-center justify-between hover:bg-slate-800/30 rounded-lg transition-colors"
      >
        <span className="text-sm text-slate-200 font-medium">{chat.title}</span>
        <span className="text-xs text-slate-500">{chat.messages.length} messages</span>
      </button>
      {expanded && (
        <div className="px-3 pb-3 space-y-2 max-h-[300px] overflow-y-auto">
          {chat.messages.map((msg, i) => (
            <div key={i} className={msg.role === 'user' ? 'text-right' : 'text-left'}>
              <div
                className={
                  msg.role === 'user'
                    ? 'inline-block max-w-[80%] rounded-lg bg-blue-600/10 border border-blue-500/20 px-2.5 py-1.5 text-xs text-slate-200'
                    : 'inline-block max-w-[80%] rounded-lg bg-slate-700/20 border border-slate-600/20 px-2.5 py-1.5 text-xs text-slate-300'
                }
              >
                <ChatMessageContent content={msg.content} />
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="flex justify-end px-3 pb-2 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
        <button
          type="button"
          onClick={onDelete}
          disabled={deleting}
          aria-label={`Delete ${chat.title}`}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-red-400 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
        >
          <Trash2 size={13} /> {deleting ? 'Deleting…' : 'Delete chat'}
        </button>
      </div>
    </div>
  );
}
