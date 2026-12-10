import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_TURNO_ACTUAL_KEY = 'farmacia_turno_actual';
const CACHE_TODAS_KEY = 'farmacias_todas';

export const farmaciasService = {
  /**
   * Ejecuta la función RPC en Supabase para obtener la farmacia de turno exacta de este momento.
   * Con fallback a la última farmacia de turno conocida en caché si no hay señal.
   */
  async getTurnoActual() {
    try {
      const { data, error } = await supabase.rpc('get_farmacia_de_turno_actual');

      if (error) throw error;

      const farmaciaTurno = data && data.length > 0 ? data[0] : null;

      if (farmaciaTurno) {
        storageService.setCache(CACHE_TURNO_ACTUAL_KEY, farmaciaTurno);
      }

      return {
        data: farmaciaTurno,
        fromCache: false
      };
    } catch (err) {
      console.warn('[FarmaciasService] Fallo al consultar turno actual. Recuperando caché:', err.message);
      const cached = storageService.getCache(CACHE_TURNO_ACTUAL_KEY);
      return {
        data: cached,
        fromCache: true
      };
    }
  },

  /**
   * Obtiene la guía de todas las farmacias registradas en Junín de los Andes.
   */
  async getTodasLasFarmacias() {
    try {
      const { data, error } = await supabase
        .from('farmacias')
        .select('*')
        .eq('activa', true)
        .order('nombre', { ascending: true });

      if (error) throw error;

      storageService.setCache(CACHE_TODAS_KEY, data);
      return { data, fromCache: false };
    } catch (err) {
      console.warn('[FarmaciasService] Fallo al listar farmacias. Usando caché:', err.message);
      const cached = storageService.getCache(CACHE_TODAS_KEY) || [];
      return { data: cached, fromCache: true };
    }
  }
};
