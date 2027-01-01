import { useEffect, useState, useCallback, useRef } from 'react';
import type { Test, SyncState, View } from '@/types';
import {
  fetchAllTests, fetchSyncState, callSync, triggerAnalysis,
  type SyncSource, type SyncSources, type DiscoverResult, type DetailsResult,
} from '@/lib/api';
import { ensureSession } from '@/lib/supabase';
import { isExtensionContext, getPwSessionFlags, getPwAuthToken, getDetectedPwBatch, setSkipPwLogin } from '@/lib/extension-auth';
import {
  getCachedTests, cacheTests, getCachedSyncState, cacheSyncState,
  getMeta, setMeta,
} from '@/lib/offline-cache';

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
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [syncReport, setSyncReport] = useState<string[]>([]);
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
    const job: Promise<void> = (async () => {
      try {
        await triggerAnalysis(testId, force);
      } finally {
        analysisInFlight.current.delete(testId);
      }
    })();
    analysisInFlight.current.set(testId, job);
    return job;
  }, []);

  const refreshData = useCallback(async () => {
    const remoteTests = await fetchAllTests();
    const remoteSync = await fetchSyncState();
    setTests(remoteTests);
    setSyncState(remoteSync);
    await cacheTests(remoteTests);
    if (remoteSync) await cacheSyncState(remoteSync);
    return remoteTests;
  }, []);

  // Ask PW for every batch and test series on this account.
  const listBatches = useCallback(async (): Promise<SyncSources> => {
    const pwAuthToken = await getPwAuthToken();
    if (!pwAuthToken) {
      throw new Error('No PW session detected. Please log into PW in your browser and use the Chrome extension.');
    }
    const detected = isExtensionContext() ? await getDetectedPwBatch() : undefined;
    const batchIds = [detected?.batchId, localStorage.getItem('pwBatchId')].filter(Boolean) as string[];
    return callSync<SyncSources>({ action: 'sources', pwAuthToken, batchIds });
  }, []);

  // Sync obtains the PW token transiently from the extension — never stored in React state
  const syncWithPw = useCallback(async (only?: SyncSource[]) => {
    setIsSyncing(true);
    setSyncError(null);
    setSyncReport([]);
    try {
      // Get PW token from extension storage (transient — not kept in React state)
      const pwAuthToken = await getPwAuthToken();

      if (!pwAuthToken) {
        setSyncError('No PW session detected. Please log into PW in your browser and use the Chrome extension.');
        return;
      }

      let list: SyncSources;
      if (only?.length) {
        list = { sources: only, warnings: [] };
      } else {
        setSyncProgress('Finding your batches…');
        list = await listBatches();
        if (list.sources.length === 0) {
          const manual = window.prompt('PW did not list any batches for this account. Enter a batch ID to sync:')?.trim();
          if (!manual) {
            setSyncReport(['No batches found.', ...list.warnings]);
            return;
          }
          localStorage.setItem('pwBatchId', manual);
          list = await listBatches();
        }
      }

      const warnings = [...list.warnings];
      const attempted = new Set<string>();
      const needsDetail = new Set<string>();
      let added = 0;
      for (const [index, source] of list.sources.entries()) {
        setSyncProgress(`Reading tests: ${source.name} (${index + 1} of ${list.sources.length})`);
        try {
          const found = await callSync<DiscoverResult>({ action: 'discover', pwAuthToken, source });
          added += found.added;
          found.attempted.forEach(id => attempted.add(id));
          found.needsDetail.forEach(id => needsDetail.add(id));
          warnings.push(...found.warnings);
          // Remember it, so choosing this batch again does not reload it.
          const synced = new Set<string>(JSON.parse(localStorage.getItem('illuminatorSynced') || '[]'));
          localStorage.setItem('illuminatorSynced', JSON.stringify([...synced.add(source.id)]));
        } catch (err) {
          warnings.push(`${source.name}: ${err instanceof Error ? err.message : 'could not be read'}`);
        }
      }
      await refreshData();

      const queue = [...needsDetail];
      let done = 0;
      let failed = 0;
      for (let from = 0; from < queue.length; from += 3) {
        setSyncProgress(`Fetching your results: ${from} of ${queue.length}`);
        const testIds = queue.slice(from, from + 3);
        try {
          const result = await callSync<DetailsResult>({ action: 'details', pwAuthToken, testIds });
          done += result.done;
          failed += result.failed;
          warnings.push(...result.warnings);
        } catch (err) {
          failed += testIds.length;
          warnings.push(err instanceof Error ? err.message : 'Could not fetch some results');
        }
      }

      setSyncProgress('Finishing…');
      await callSync({ action: 'finalize', stats: { added, updated: done, failed, warnings: [...new Set(warnings)].slice(0, 30) } });
      await refreshData();

      setSyncReport([
        `Checked ${only?.length === 1 ? only[0].name : `${list.sources.length} batch(es)`}: ${attempted.size} attempted test(s), ${done} result(s) downloaded${failed ? `, ${failed} failed (press Sync to retry)` : ''}.`,
        ...new Set(warnings),
      ]);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncProgress(null);
      setIsSyncing(false);
    }
  }, [refreshData, listBatches]);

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

  const regenerateAnalysis = useCallback(async (testId: string, force = true) => {
    const targetTest = tests.find(test => test.id === testId);
    setAnalysisProgress({ testName: targetTest?.name || 'test', current: 1, total: 1 });
    try {
      await runAnalysisOnce(testId, force);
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
    syncProgress,
    syncReport,
    navigateTo,
    navigateToTest,
    syncWithPw,
    listBatches,
    continueWithStoredData,
    regenerateAnalysis,
    setSelectedTestPwId,
  };
}
