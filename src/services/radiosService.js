import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_KEY = 'radios_list';

export const radiosService = {
  /**
   * Obtiene todas las radios activas ordenadas.
   * Si no hay conexión o falla la API, devuelve los datos cacheados en localStorage.
   * Añade el flag "isFavorite" dinámicamente según las preferencias locales del vecino.
   */
  async getRadios() {
    try {
      const { data, error } = await supabase
        .from('radios')
        .select('*')
        .eq('activa', true)
        .order('orden', { ascending: true });

      if (error) throw error;

      // Actualizar caché de respaldo
      storageService.setCache(CACHE_KEY, data);

      return this._decorateWithFavorites(data);
    } catch (err) {
      console.warn('[RadiosService] Error de red o Supabase. Usando caché offline:', err.message);
      const cachedData = storageService.getCache(CACHE_KEY) || [];
      return this._decorateWithFavorites(cachedData);
    }
  },

  /**
   * Marca o desmarca una radio como favorita del vecino.
   */
  toggleFavorite(radioId) {
    return storageService.toggleFavoriteRadio(radioId);
  },

  /**
   * Helper privado para inyectar `isFavorite` a cada radio
   */
  _decorateWithFavorites(radios) {
    const favs = new Set(storageService.getFavoriteRadios());
    return radios.map(radio => ({
      ...radio,
      isFavorite: favs.has(radio.id)
    }));
  }
};
