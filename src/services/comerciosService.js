import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_COMERCIOS_KEY = 'comercios_guia';

export const comerciosService = {
  /**
   * Obtiene la guía comercial con los destacados primero.
   */
  async getComercios() {
    try {
      const { data, error } = await supabase
        .from('comercios_guia')
        .select('*')
        .eq('activo', true)
        .order('destacado', { ascending: false })
        .order('nombre', { ascending: true });

      if (error) throw error;

      storageService.setCache(CACHE_COMERCIOS_KEY, data);
      return { data, fromCache: false };
    } catch (err) {
      console.warn('[ComerciosService] Error consultando comercios. Usando caché:', err.message);
      const cached = storageService.getCache(CACHE_COMERCIOS_KEY) || [];
      return { data: cached, fromCache: true };
    }
  }
};
