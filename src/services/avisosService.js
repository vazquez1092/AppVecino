import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_AVISOS_KEY = 'avisos_locales';

export const avisosService = {
  /**
   * Obtiene los avisos vigentes (no expirados y activos).
   */
  async getAvisos() {
    try {
      const { data, error } = await supabase
        .from('avisos_locales')
        .select('*')
        .eq('activo', true)
        .order('created_at', { ascending: false });

      if (error) throw error;

      storageService.setCache(CACHE_AVISOS_KEY, data);
      return { data, fromCache: false };
    } catch (err) {
      console.warn('[AvisosService] Error consultando avisos. Usando caché:', err.message);
      const cached = storageService.getCache(CACHE_AVISOS_KEY) || [];
      return { data: cached, fromCache: true };
    }
  }
};
