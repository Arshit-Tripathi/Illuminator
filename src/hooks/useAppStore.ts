import { useEffect, useState, useCallback, useRef } from 'react';
import type { Test, SyncState, View } from '@/types';
import {
  fetchAllTests, fetchSyncState, triggerSync, triggerAnalysis,
} from '@/lib/api';
import { ensureSession } from '@/lib/supabase';
import { isExtensionContext, getPwSessionFlags, getPwAuthToken, getDetectedPwBatch, setSkipPwLogin } from '@/lib/extension-auth';
import {
  getCachedTests, cacheTests, getCachedSyncState, cacheSyncState,
  getMeta, setMeta,
} from '@/lib/offline-cache';

const CURRENT_ANALYSIS_VERSION = 3;

export interface AppState {
  tests: Test[];
  loading: boolean;
  syncState: SyncState | null;
  isOnline: boolean;
  isSyncing: boolean;
  syncError: string | null;
  currentView: View;
  selectedTestPwId: string | null;
  pwLoggedIn: boolean | null;
  analysisProgress: { testName: string; current: number; total: number } | null;
}

export function useAppStore(userId: string | null = null) {
  const [tests, setTests] = useState<Test[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState<View>('dashboard');
  const [selectedTestPwId, setSelectedTestPwId] = useState<string | null>(null);
  const [pwLoggedIn, setPwLoggedIn] = useState<boolean | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState<{ testName: string; current: number; total: number } | null>(null);
  const initialLoadDone = useRef<string | null>(null);
  const analysisInFlight = useRef(new Map<string, Promise<void>>());

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const loadData = useCallback(async () => {
    try {
      const cachedTests = await getCachedTests();
      if (cachedTests.length > 0) {
        setTests(cachedTests);
        setLoading(false);
      }
      const cachedSync = await getCachedSyncState();
      if (cachedSync) setSyncState(cachedSync);
    } catch {
      // IndexedDB might not be available
    }

    if (!navigator.onLine) {
      setLoading(false);
      return;
    }

    try {
      await ensureSession();
      const remoteTests = await fetchAllTests();
      const remoteSync = await fetchSyncState();
      setTests(remoteTests);
      setSyncState(remoteSync);
      await cacheTests(remoteTests);
      if (remoteSync) await cacheSyncState(remoteSync);
    } catch (err) {
      console.error('Failed to load remote data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Load once per signed-in user (data is empty before the session exists)
    if (!userId || initialLoadDone.current === userId) return;
    initialLoadDone.current = userId;
    loadData();
  }, [loadData, userId]);

  // Check PW session status on mount (never stores the token in React state)
  useEffect(() => {
    const checkPwSession = async () => {
      try {
        if (isExtensionContext()) {
          const { sessionActive, skipLogin } = await getPwSessionFlags();
          setPwLoggedIn(sessionActive ? true : skipLogin ? null : false);
        } else {
          const skip = await getMeta<boolean>('skipPwLogin');
          if (skip) {
            setPwLoggedIn(null);
          } else {
            setPwLoggedIn(false);
          }
        }
      } catch {
        setPwLoggedIn(false);
      }
    };
    checkPwSession();
  }, []);

  const navigateTo = useCallback((view: View) => {
    if (view === 'tests') setSelectedTestPwId(null);
    setCurrentView(view);
  }, []);

  const navigateToTest = useCallback((pwTestId: string) => {
    setSelectedTestPwId(pwTestId);
    setCurrentView('tests');
  }, []);

  const runAnalysisOnce = useCallback((testId: string, force: boolean) => {
    const active = analysisInFlight.current.get(testId);
    if (active) return active;
    const job = (async () => {
      try {
        await triggerAnalysis(testId, force);
      } finally {
        if (analysisInFlight.current.get(testId) === job) {
          analysisInFlight.current.delete(testId);
        }
      }
    })();
    analysisInFlight.current.set(testId, job);
    return job;
  }, []);

  // Sync obtains the PW token transiently from the extension — never stored in React state
  const syncWithPw = useCallback(async () => {
    setIsSyncing(true);
    setSyncError(null);
    try {
      // Get PW token from extension storage (transient — not kept in React state)
      const pwToken = await getPwAuthToken();

      if (!pwToken) {
        setSyncError('No PW session detected. Please log into PW in your browser and use the Chrome extension.');
        return;
      }

      const detected = isExtensionContext() ? await getDetectedPwBatch() : undefined;
      const savedBatch = localStorage.getItem('pwBatchId') || '';
      const savedCategory = localStorage.getItem('pwCategoryId') || '';
      const savedSection = localStorage.getItem('pwCategorySectionId') || '';
      const suggestedBatch = detected?.batchId || savedBatch;
      const batchId = window.prompt(detected ? 'PW detected this batch. Use it, or enter another batch ID:' : 'Enter your Physics Wallah batch ID', suggestedBatch)?.trim();
      if (!batchId) return;
      const categoryId = window.prompt('Enter the PW test category ID for your batch', detected?.categoryId || savedCategory)?.trim();
      if (!categoryId) return;
      const categorySectionId = window.prompt('Enter the PW category section ID for your batch', detected?.categorySectionId || savedSection)?.trim();
      if (!categorySectionId) return;
      localStorage.setItem('pwBatchId', batchId);
      localStorage.setItem('pwCategoryId', categoryId);
      localStorage.setItem('pwCategorySectionId', categorySectionId);
      await triggerSync(pwToken, batchId, categoryId, categorySectionId);
      const remoteTests = await fetchAllTests();
      const remoteSync = await fetchSyncState();
      setTests(remoteTests);
      setSyncState(remoteSync);
      await cacheTests(remoteTests);
      if (remoteSync) await cacheSyncState(remoteSync);

      // Generate and persist detailed analysis in the background, one test at a
      // time to avoid bursts against the configured AI providers.
      const analysisQueue = remoteTests
        .filter(test => test.is_attempted && (
          !test.ai_analysis ||
          test.ai_analysis.analysis_version < CURRENT_ANALYSIS_VERSION ||
          test.ai_analysis.status === 'stale'
        ))
        .map(test => test.id);

      if (analysisQueue.length > 0) {
        void (async () => {
          for (const [index, testId] of analysisQueue.entries()) {
            if (index > 0) await new Promise(resolve => setTimeout(resolve, 5_000));
            const queuedTest = remoteTests.find(test => test.id === testId);
            setAnalysisProgress({ testName: queuedTest?.name || 'test', current: index + 1, total: analysisQueue.length });
            try {
              await runAnalysisOnce(testId, false);
            } catch (err) {
              console.error(`Background AI analysis failed for test ${testId}:`, err);
            }
            try {
              const latestTests = await fetchAllTests();
              setTests(latestTests);
              await cacheTests(latestTests);
            } catch (err) {
              console.error('Could not refresh tests after background AI analysis:', err);
            }
          }
          setAnalysisProgress(null);
        })();
      }

      // The sync response is already stored. AI analyses continue separately
      // in the background and cannot delay dashboard data loading.
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setIsSyncing(false);
    }
  }, [runAnalysisOnce]);

  const continueWithStoredData = useCallback(() => {
    setPwLoggedIn(null);
    try {
      if (isExtensionContext()) {
        setSkipPwLogin();
      } else {
        setMeta('skipPwLogin', true);
      }
    } catch {
      // ignore
    }
  }, []);

  const regenerateAnalysis = useCallback(async (testId: string) => {
    const targetTest = tests.find(test => test.id === testId);
    setAnalysisProgress({ testName: targetTest?.name || 'test', current: 1, total: 1 });
    try {
      await runAnalysisOnce(testId, true);
      const updatedTests = await fetchAllTests();
      setTests(updatedTests);
      await cacheTests(updatedTests);
    } catch (err) {
      console.error('Failed to regenerate analysis:', err);
      try {
        const updatedTests = await fetchAllTests();
        setTests(updatedTests);
        await cacheTests(updatedTests);
      } catch (refreshError) {
        console.error('Could not refresh failed analysis status:', refreshError);
      }
      throw err instanceof Error ? err : new Error('Analysis failed');
    } finally {
      setAnalysisProgress(null);
    }
  }, [tests, runAnalysisOnce]);

  return {
    tests,
    loading,
    syncState,
    isOnline,
    isSyncing,
    syncError,
    currentView,
    selectedTestPwId,
    pwLoggedIn,
    analysisProgress,
    navigateTo,
    navigateToTest,
    syncWithPw,
    continueWithStoredData,
    regenerateAnalysis,
    setSelectedTestPwId,
  };
}
