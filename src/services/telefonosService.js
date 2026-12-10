import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_TELEFONOS_KEY = 'telefonos_utiles';

export const telefonosService = {
  /**
   * Obtiene todos los teléfonos útiles agrupados u ordenados por categoría y prioridad.
   */
  async getTelefonos() {
    try {
      const { data, error } = await supabase
        .from('telefonos_utiles')
        .select('*')
        .order('categoria', { ascending: true })
        .order('orden', { ascending: true });

      if (error) throw error;

      storageService.setCache(CACHE_TELEFONOS_KEY, data);
      return { data, fromCache: false };
    } catch (err) {
      console.warn('[TelefonosService] Error consultando teléfonos. Usando caché:', err.message);
      const cached = storageService.getCache(CACHE_TELEFONOS_KEY) || [];
      return { data: cached, fromCache: true };
    }
  }
};
