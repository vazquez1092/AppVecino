// Adaptable a Vite (import.meta.env), CDN directo o archivo .env
const SUPABASE_URL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) 
  || (typeof process !== 'undefined' && process.env?.REACT_APP_SUPABASE_URL) 
  || 'https://wxszzlaxiuipbkacrbyk.supabase.co';

const SUPABASE_ANON_KEY = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY) 
  || (typeof process !== 'undefined' && process.env?.REACT_APP_SUPABASE_ANON_KEY) 
  || 'sb_publishable_-YzmrNhqeMxuk3mQ-TSxlA_7j46Onwz';

// Detección: soporte para el script CDN global de Supabase
const createClientFn = (typeof window !== 'undefined' && window.supabase?.createClient) 
  ? window.supabase.createClient 
  : null;

/**
 * Cliente singleton de Supabase para InfoJunín.
 * Conexión optimizada para vecinos (pública, sin sesión persistente).
 */
export const supabase = createClientFn ? createClientFn(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false
  }
}) : null;
