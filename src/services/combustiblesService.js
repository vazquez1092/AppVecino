/**
 * combustiblesService.js
 * Consulta los precios vigentes de combustible en las estaciones de servicio
 * de Junín de los Andes mediante /api/combustibles (Secretaría de Energía Res. 314/2016)
 * con caché local en localStorage (TTL 30 minutos) y soporte offline.
 */
import { storageService } from './storageService.js';

const CACHE_KEY = 'combustibles_junin';
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutos

export const combustiblesService = {
  /**
   * Obtiene precios vigentes por estación en Junín de los Andes.
   * @param {boolean} forceRefresh - Si es true ignora caché fresca y consulta la API.
   */
  async getCombustibles(forceRefresh = false) {
    if (!forceRefresh) {
      const cachedEnvelope = storageService.get(`cache_${CACHE_KEY}`, null);
      if (
        cachedEnvelope &&
        cachedEnvelope.data &&
        Array.isArray(cachedEnvelope.data.estaciones) &&
        cachedEnvelope.data.estaciones.length > 0 &&
        Date.now() - cachedEnvelope.timestamp < CACHE_TTL_MS
      ) {
        return { data: cachedEnvelope.data, fromCache: true };
      }
    }

    try {
      const response = await fetch('/api/combustibles', {
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload || !payload.ok) {
        throw new Error(payload?.error || 'Respuesta inválida de /api/combustibles');
      }

      if (payload.estaciones && payload.estaciones.length > 0) {
        storageService.setCache(CACHE_KEY, payload);
      }
      return { data: payload, fromCache: false };
    } catch (err) {
      console.warn('[CombustiblesService] Error consultando /api/combustibles. Usando caché:', err.message);
      const fallback = storageService.getCache(CACHE_KEY);
      return { data: fallback, fromCache: true, error: err.message };
    }
  }
};
