/**
 * estadiaService.js
 * Consulta los alojamientos de Junín de los Andes desde /api/estadia
 * con caché local de 1 hora y soporte offline.
 */
import { storageService } from './storageService.js';

const CACHE_KEY = 'estadia_junin';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hora

export const estadiaService = {
  async getAlojamientos(forceRefresh = false) {
    if (!forceRefresh) {
      const cachedEnvelope = storageService.get(`cache_${CACHE_KEY}`, null);
      if (
        cachedEnvelope &&
        cachedEnvelope.data &&
        Array.isArray(cachedEnvelope.data.alojamientos) &&
        cachedEnvelope.data.alojamientos.length > 0 &&
        Date.now() - cachedEnvelope.timestamp < CACHE_TTL_MS
      ) {
        return { data: cachedEnvelope.data, fromCache: true };
      }
    }

    try {
      const response = await fetch('/api/estadia', {
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload || !payload.ok || !Array.isArray(payload.alojamientos)) {
        throw new Error(payload?.error || 'Respuesta inválida de /api/estadia');
      }

      if (payload.alojamientos.length > 0) {
        storageService.setCache(CACHE_KEY, payload);
      }
      return { data: payload, fromCache: false };
    } catch (err) {
      console.warn('[EstadiaService] Error consultando /api/estadia. Usando caché:', err.message);
      const fallback = storageService.getCache(CACHE_KEY);
      return { data: fallback, fromCache: true, error: err.message };
    }
  }
};
