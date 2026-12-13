import { createClient, type Session } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '@/lib/config';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export const EDGE_FUNCTION_BASE = `${SUPABASE_URL}/functions/v1`;

export const anonymousSignInError: string | null = null;
export async function ensureSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession();
  return data.session;
}
