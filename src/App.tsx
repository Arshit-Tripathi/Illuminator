import { useState } from 'react';
import { useAppStore } from '@/hooks/useAppStore';
import { EmptyState, Dashboard, TestsView, AiView, AuthScreen, Button, Spinner, Badge } from '@/components/exports';
import { useAuth } from '@/components/exports';
import {
  LayoutDashboard, ClipboardList, Brain, RefreshCw, Wifi, WifiOff,
  LogIn, AlertCircle, LogOut,
} from 'lucide-react';
import { BatchMenu, cachedSources } from '@/components/BatchMenu';
import { cn } from '@/lib/utils';
import blackholeLogo from '@/assets/blackhole.png';
import type { TestCategory, View } from '@/types';
import type { SyncSource } from '@/lib/api';

function App() {
  const { userId, email, loading: authLoading, signOut } = useAuth();
  const store = useAppStore(userId);
  const [showPwPrompt, setShowPwPrompt] = useState(false);
  const [testCategory, setTestCategory] = useState<TestCategory>('all');

  const {
    tests, loading, syncState, isOnline, isSyncing, syncError,
    currentView, selectedTestPwId, pwLoggedIn,
    analysisProgress, syncProgress, syncReport,
    navigateTo, navigateToTest, syncWithPw, listBatches,
    continueWithStoredData, regenerateAnalysis,
  } = store;

  // Nothing is ticked when the app opens.
  const [selected, setSelected] = useState<string[]>([]);
  const attemptedTests = tests.filter(t => t.is_attempted);
  const batchTests = attemptedTests.filter(t => selected.some(id => id in (t.batches ?? {})));

  const navItems: { view: View; label: string; icon: typeof LayoutDashboard }[] = [
    { view: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { view: 'tests', label: 'Tests', icon: ClipboardList },
    { view: 'ai', label: 'AI', icon: Brain },
  ];

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <Spinner size={32} />
      </div>
    );
  }

  if (!userId) {
    return <AuthScreen onAuthSuccess={() => {}} />;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Spinner size={32} />
          <span className="text-sm text-slate-400">Loading your test data...</span>
        </div>
      </div>
    );
  }

  // Sync refreshes the ticked batches only.
  const handleSync = () => syncWithPw(cachedSources().filter(source => selected.includes(source.id)));

  // Showing a batch is instant; only a batch never loaded before is fetched.
  const handleSelectBatches = (sources: SyncSource[]) => {
    const ids = sources.map(source => source.id);
    setSelected(ids);
    navigateTo('tests');
    const loaded = new Set<string>(JSON.parse(localStorage.getItem('illuminatorSynced') || '[]'));
    tests.forEach(t => Object.keys(t.batches ?? {}).forEach(id => loaded.add(id)));
    const missing = sources.filter(source => !loaded.has(source.id));
    if (missing.length > 0) syncWithPw(missing);
  };

  const handleSignOut = async () => {
    try { await signOut(); } catch { /* ignore */ }
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex">
      {/* Left Sidebar */}
      <aside className="w-56 shrink-0 border-r border-slate-800 bg-slate-950/50 flex flex-col h-screen sticky top-0">
        {/* Logo */}
        <div className="flex items-center gap-2.5 px-4 h-14 border-b border-slate-800">
          <img src={blackholeLogo} alt="" className="w-8 h-8 rounded-lg object-contain" />
          <span className="text-sm font-bold text-slate-100">Illuminator</span>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-2 py-3 space-y-1">
          {navItems.map(item => {
            const Icon = item.icon;
            const active = currentView === item.view;
            return (
              <button
                key={item.view}
                onClick={() => navigateTo(item.view)}
                className={cn(
                  'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-all',
                  active
                    ? 'bg-blue-600/20 text-blue-400 border border-blue-500/30'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent'
                )}
              >
                <Icon size={16} />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Status + Sync */}
        <div className="px-3 py-3 border-t border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className={cn('flex items-center gap-1 text-xs', isOnline ? 'text-green-400' : 'text-amber-400')}>
              {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
              {isOnline ? 'Online' : 'Offline'}
            </span>
            {isOnline && pwLoggedIn !== false && (
              <Button size="sm" variant="secondary" onClick={handleSync} disabled={isSyncing || selected.length === 0}>
                {isSyncing ? <Spinner size={12} /> : <RefreshCw size={12} />}
                Sync
              </Button>
            )}
          </div>
          {email && (
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-600 truncate max-w-[100px]">{email}</span>
              <button onClick={handleSignOut} className="text-xs text-slate-500 hover:text-slate-300 flex items-center gap-1">
                <LogOut size={12} /> Exit
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="px-4 sm:px-6 pt-4">
          <BatchMenu load={listBatches} selected={selected} onApply={handleSelectBatches} disabled={isSyncing} />
        </div>

        {/* Sync progress and summary */}
        {syncProgress && (
          <div className="px-4 sm:px-6 pt-3">
            <div className="flex items-center gap-2 text-xs text-slate-300 bg-blue-500/5 border border-blue-500/20 rounded-lg px-3 py-2">
              <Spinner size={14} />
              {syncProgress}
            </div>
          </div>
        )}
        {!syncProgress && syncReport.length > 0 && (
          <div className="px-4 sm:px-6 pt-3">
            <details className="text-xs text-slate-400 bg-slate-800/40 border border-slate-700/50 rounded-lg px-3 py-2">
              <summary className="cursor-pointer">{syncReport[0]}{syncReport.length > 1 ? ` (${syncReport.length - 1} warning(s))` : ''}</summary>
              <ul className="mt-2 space-y-1 text-amber-300">
                {syncReport.slice(1).map(line => <li key={line}>{line}</li>)}
              </ul>
            </details>
          </div>
        )}

        {/* Sync error banner */}
        {syncError && (
          <div className="px-4 sm:px-6 pt-3">
            <div className="flex items-center gap-2 text-xs text-red-400 bg-red-500/5 border border-red-500/10 rounded-lg px-3 py-2">
              <AlertCircle size={14} />
              {syncError}
            </div>
          </div>
        )}

        {/* Sync status */}
        {syncState && (
          <div className="px-4 sm:px-6 pt-3">
            <div className="flex items-center gap-3 text-xs text-slate-500">
              {syncState.last_successful_sync && (
                <span>Last sync: {new Date(syncState.last_successful_sync).toLocaleString()}</span>
              )}
              {attemptedTests.length > 0 && <span>{attemptedTests.length} attempted tests</span>}
              {syncState.status === 'partial' && (
                <Badge variant="warning">{syncState.tests_failed} tests failed</Badge>
              )}
            </div>
          </div>
        )}

        {/* PW Login prompt */}
        {pwLoggedIn === false && tests.length === 0 && (
          <div className="px-4 sm:px-6 py-20">
            <div className="max-w-lg mx-auto text-center">
              <div className="w-16 h-16 rounded-2xl bg-blue-600/10 border border-blue-500/20 flex items-center justify-center mx-auto mb-6">
                <Brain size={32} className="text-blue-400" />
              </div>
              <h2 className="text-2xl font-bold text-slate-100 mb-3">Welcome to Illuminator</h2>
              <p className="text-sm text-slate-400 mb-8">
                Connect your Physics Wallah account to synchronize your test data, or continue with previously stored data if available.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Button onClick={() => setShowPwPrompt(true)} size="md">
                  <LogIn size={18} /> Connect to PW
                </Button>
                <Button onClick={continueWithStoredData} variant="secondary" size="md">
                  Continue with Stored Data
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* PW connection prompt modal */}
        {showPwPrompt && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm">
            <div className="w-full max-w-md mx-4 rounded-xl border border-slate-700 bg-slate-800 p-6 shadow-2xl">
              <h3 className="text-lg font-semibold text-slate-100 mb-2">Connect to Physics Wallah</h3>
              <p className="text-sm text-slate-400 mb-4">
                To sync your test data, you need to be logged into Physics Wallah in your browser. The Chrome extension will automatically detect your PW session and sync your tests.
              </p>
              <div className="rounded-lg border border-slate-700/50 bg-slate-900/50 p-3 mb-4">
                <p className="text-xs text-slate-500 mb-2">Steps:</p>
                <ol className="text-xs text-slate-400 space-y-1 list-decimal list-inside">
                  <li>Log into pw.live in your Chrome browser</li>
                  <li>Install the Illuminator Chrome extension</li>
                  <li>Click "Sync" in the sidebar — the extension captures your PW session automatically</li>
                </ol>
              </div>
              <div className="flex gap-2 justify-end">
                <Button variant="ghost" size="sm" onClick={() => setShowPwPrompt(false)}>Close</Button>
                <Button size="sm" onClick={() => { window.open('https://www.pw.live', '_blank'); }}>Open PW</Button>
              </div>
            </div>
          </div>
        )}

        {/* Main views */}
        {(pwLoggedIn !== false || tests.length > 0) && (
          <main className="flex-1 px-4 sm:px-6 py-6 overflow-auto">
            {analysisProgress && (
              <div className="mb-5 flex items-center gap-3 rounded-lg border border-blue-500/20 bg-blue-500/5 px-4 py-3">
                <Spinner size={16} />
                <p className="text-sm text-slate-300">
                  AI analysis is running for {analysisProgress.testName}
                  {analysisProgress.total > 1 ? ` (${analysisProgress.current} of ${analysisProgress.total})` : ''}.
                  {' '}It may take a few minutes while free AI providers are busy. You can switch sections; it will keep running.
                </p>
              </div>
            )}
            {selected.length === 0 && currentView !== 'ai' && (
              <EmptyState
                title="Pick a batch"
                description="Open the Batches menu above and tick one or more batches to see your attempted tests."
                icon={<ClipboardList size={48} />}
              />
            )}
            <div className={currentView === 'dashboard' && selected.length > 0 ? '' : 'hidden'}>
              <Dashboard tests={batchTests} category={testCategory} onCategoryChange={setTestCategory} onPointClick={navigateToTest} isOnline={isOnline} />
            </div>
            <div className={currentView === 'tests' && selected.length > 0 ? '' : 'hidden'}>
              <TestsView tests={batchTests} category={testCategory} onCategoryChange={setTestCategory} selectedTestPwId={selectedTestPwId} onBack={() => navigateTo('tests')} onRegenerateAnalysis={regenerateAnalysis} isOnline={isOnline} analysisRunning={analysisProgress !== null} />
            </div>
            <div className={currentView === 'ai' ? '' : 'hidden'}>
              <AiView tests={attemptedTests} isOnline={isOnline} onAnalyze={regenerateAnalysis} />
            </div>
          </main>
        )}
      </div>
    </div>
  );
}

export default App;
