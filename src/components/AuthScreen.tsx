import { useState, useEffect, useCallback } from 'react';
import { supabase, ensureSession, anonymousSignInError } from '@/lib/supabase';
import { Button, Spinner } from '@/components/exports';
import { Brain, LogIn, UserPlus, LogOut } from 'lucide-react';

interface AuthState {
  userId: string | null;
  email: string | null;
  loading: boolean;
}

export function useAuth(): AuthState & {
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
} {
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    ensureSession().then((session) => {
      const data = { session };
      if (data.session) {
        setUserId(data.session.user.id);
        setEmail(data.session.user.email ?? null);
      }
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      (async () => {
        if (session) {
          setUserId(session.user.id);
          setEmail(session.user.email ?? null);
        } else {
          setUserId(null);
          setEmail(null);
        }
        setLoading(false);
      })();
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signUp({ email, password });
    if (error) throw new Error(error.message);
  }, []);

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(error.message);
  }, []);

  return { userId, email, loading, signIn, signUp, signOut };
}

interface AuthScreenProps {
  onAuthSuccess: () => void;
}

export function AuthScreen({ onAuthSuccess: _onAuthSuccess }: AuthScreenProps) {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async () => {
    if (!email.trim() || !password.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signin') {
        await signIn(email.trim(), password);
      } else {
        await signUp(email.trim(), password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <div className="w-14 h-14 rounded-2xl bg-blue-600/15 border border-blue-500/25 flex items-center justify-center mb-4">
            <Brain size={28} className="text-blue-400" />
          </div>
          <h1 className="text-xl font-bold text-slate-100">JEE Test Analyzer</h1>
          <p className="text-sm text-slate-500 mt-1">
            {anonymousSignInError ? `Automatic sign-in failed (${anonymousSignInError}). Enable anonymous sign-ins in Supabase.` : mode === 'signin' ? 'Sign in to access your tests' : 'Create an account to get started'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-800/50 p-5 space-y-4">
          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-400 mb-1.5">Email</label>
            <input
              id="auth-email"
              name="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-lg border border-slate-700/60 bg-slate-900/80 px-3 py-2 text-sm text-slate-100 placeholder-slate-600 focus:border-blue-500 focus:outline-none"
              onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
            />
          </div>
          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-400 mb-1.5">Password</label>
            <input
              id="auth-password"
              name="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-lg border border-slate-700/60 bg-slate-900/80 px-3 py-2 text-sm text-slate-100 placeholder-slate-600 focus:border-blue-500 focus:outline-none"
              onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
            />
          </div>

          {error && (
            <div className="text-xs text-red-400 bg-red-500/5 border border-red-500/10 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <Button onClick={handleSubmit} disabled={busy || !email.trim() || !password.trim()} className="w-full justify-center">
            {busy ? <Spinner size={16} /> : mode === 'signin' ? <LogIn size={16} /> : <UserPlus size={16} />}
            {mode === 'signin' ? 'Sign In' : 'Sign Up'}
          </Button>

          <div className="text-center">
            <button
              onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(null); }}
              className="text-xs text-slate-500 hover:text-slate-300 transition-colors"
            >
              {mode === 'signin' ? "Don't have an account? Sign up" : 'Already have an account? Sign in'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SignOutButton({ email, onSignOut }: { email: string | null; onSignOut: () => void }) {
  return (
    <div className="flex items-center gap-2">
      {email && <span className="text-xs text-slate-500 truncate max-w-[120px]">{email}</span>}
      <button
        onClick={onSignOut}
        className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 transition-colors px-2 py-1 rounded hover:bg-slate-800/50"
      >
        <LogOut size={14} />
        Sign Out
      </button>
    </div>
  );
}
