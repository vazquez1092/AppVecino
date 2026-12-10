/**
 * dondeComerService.js
 * Consulta los locales gastronómicos reales de Junín de los Andes desde
 * /api/donde-comer (fuente oficial: junindelosandes.tur.ar/informacion/donde-comer/)
 * con caché local de 1 hora y soporte offline.
 */
import { storageService } from './storageService.js';

const CACHE_KEY = 'donde_comer_junin';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hora

export const dondeComerService = {
  async getLocales(forceRefresh = false) {
    if (!forceRefresh) {
      const cachedEnvelope = storageService.get(`cache_${CACHE_KEY}`, null);
      if (
        cachedEnvelope &&
        cachedEnvelope.data &&
        Array.isArray(cachedEnvelope.data.locales) &&
        cachedEnvelope.data.locales.length > 0 &&
        Date.now() - cachedEnvelope.timestamp < CACHE_TTL_MS
      ) {
        return { data: cachedEnvelope.data, fromCache: true };
      }
    }

    try {
      const response = await fetch('/api/donde-comer', {
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload || !payload.ok || !Array.isArray(payload.locales)) {
        throw new Error(payload?.error || 'Respuesta inválida de /api/donde-comer');
      }

      if (payload.locales.length > 0) {
        storageService.setCache(CACHE_KEY, payload);
      }
      return { data: payload, fromCache: false };
    } catch (err) {
      console.warn('[DondeComerService] Error consultando /api/donde-comer. Usando caché:', err.message);
      const fallback = storageService.getCache(CACHE_KEY);
      return { data: fallback, fromCache: true, error: err.message };
    }
  }
};
