/**
 * noticiasService.js
 * Combina en modo híbrido las noticias automáticas (/api/noticias)
 * con las publicaciones manuales/redes cargadas en Supabase (`noticias_locales`),
 * manteniendo SIEMPRE únicamente las últimas 10 noticias (borrando las más viejas).
 */
import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_KEY = 'noticias_junin_latest10_v2';
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos
const MAX_STORED_NOTICIAS = 10;

function normalizeKey(str = '') {
  return String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchManualNoticias() {
  try {
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('noticias_locales')
      .select('id, titulo, resumen, imagen_url, enlace_url, created_at')
      .order('created_at', { ascending: false })
      .limit(MAX_STORED_NOTICIAS);

    if (error || !Array.isArray(data)) return [];

    return data.map(row => {
      const resumen = String(row.resumen || '').trim();
      return {
        id: `manual-${row.id}`,
        titulo: String(row.titulo || '').trim(),
        resumen,
        cuerpo: resumen ? [resumen] : [],
        categoria: 'Actualidad Local',
        fecha: row.created_at || new Date().toISOString(),
        imagen: row.imagen_url || null,
        url: row.enlace_url || null,
        origen: 'manual'
      };
    }).filter(n => n.titulo);
  } catch (_) {
    return [];
  }
}

async function fetchAutoNoticias() {
  try {
    const res = await fetch('/api/noticias', {
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    if (!payload || !payload.ok || !Array.isArray(payload.noticias)) return [];
    return payload.noticias;
  } catch (err) {
    console.warn('[NoticiasService] Error consultando /api/noticias:', err.message);
    return [];
  }
}

function mergeAndKeepLatest10(manualList = [], autoList = []) {
  const merged = [...manualList, ...autoList];

  // Más nuevas primero
  merged.sort((a, b) => {
    const ta = new Date(a.fecha).getTime() || 0;
    const tb = new Date(b.fecha).getTime() || 0;
    return tb - ta;
  });

  // Deduplicar conservando prioridad de orden (más reciente / manual primero)
  const unique = [];
  const seenKeys = new Set();
  for (const item of merged) {
    const key = normalizeKey(item.titulo).slice(0, 48);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    unique.push(item);
    if (unique.length >= MAX_STORED_NOTICIAS) break;
  }

  return unique.slice(0, MAX_STORED_NOTICIAS);
}

export const noticiasService = {
  async getNoticias(forceRefresh = false) {
    if (!forceRefresh) {
      const cachedEnv = storageService.get(`cache_${CACHE_KEY}`, null);
      if (
        cachedEnv &&
        Array.isArray(cachedEnv.data) &&
        cachedEnv.data.length > 0 &&
        Date.now() - cachedEnv.timestamp < CACHE_TTL_MS
      ) {
        return { data: cachedEnv.data.slice(0, MAX_STORED_NOTICIAS), fromCache: true };
      }
    }

    const [manualList, autoList] = await Promise.all([
      fetchManualNoticias(),
      fetchAutoNoticias()
    ]);

    const latest10 = mergeAndKeepLatest10(manualList, autoList);

    if (latest10.length > 0) {
      // Sobrescribe siempre con exactamente las últimas 10 noticias (descarta las más viejas)
      storageService.setCache(CACHE_KEY, latest10);
      return { data: latest10, fromCache: false };
    }

    const fallback = storageService.getCache(CACHE_KEY) || [];
    return {
      data: Array.isArray(fallback) ? fallback.slice(0, MAX_STORED_NOTICIAS) : [],
      fromCache: true
    };
  }
};
