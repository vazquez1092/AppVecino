import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_KEY = 'radios_list';

/**
 * Las 4 radios más populares a nivel nacional en Argentina
 * con señales oficiales HTTPS MP3 verificadas para reproducción nativa HTML5.
 */
const RADIOS_NACIONALES = [
  {
    id: 'nac-radio-mitre',
    nombre: 'Radio Mitre',
    frecuencia: 'AM 790 · Nacional',
    stream_url: 'https://playerservices.streamtheworld.com/api/livestream-redirect/AM790_56.mp3',
    logo_url: 'icons/radios/mitre.svg',
    activa: true,
    orden: 101,
    ambito: 'nacional'
  },
  {
    id: 'nac-la-100',
    nombre: 'La 100',
    frecuencia: 'FM 99.9 · Nacional',
    stream_url: 'https://playerservices.streamtheworld.com/api/livestream-redirect/FM999_56.mp3',
    logo_url: 'icons/radios/la100.svg',
    activa: true,
    orden: 102,
    ambito: 'nacional'
  },
  {
    id: 'nac-aspen-1023',
    nombre: 'Aspen 102.3',
    frecuencia: 'FM 102.3 · Nacional',
    stream_url: 'https://playerservices.streamtheworld.com/api/livestream-redirect/ASPEN.mp3',
    logo_url: 'icons/radios/aspen.svg',
    activa: true,
    orden: 103,
    ambito: 'nacional'
  },
  {
    id: 'nac-cadena-3',
    nombre: 'Cadena 3 Argentina',
    frecuencia: 'AM 700 / FM 100.5 · Nacional',
    stream_url: 'https://playerservices.streamtheworld.com/api/livestream-redirect/radio3.mp3',
    logo_url: 'icons/radios/cadena3.svg',
    activa: true,
    orden: 104,
    ambito: 'nacional'
  }
];

function mergeLocalAndNational(localRadios = []) {
  const locals = (Array.isArray(localRadios) ? localRadios : []).map(r => ({
    ...r,
    ambito: r.ambito || 'local'
  }));
  const existingNames = new Set(locals.map(r => String(r.nombre || '').toLowerCase().trim()));
  const extras = RADIOS_NACIONALES.filter(n => !existingNames.has(n.nombre.toLowerCase()));
  return [...locals, ...extras];
}

export const radiosService = {
  /**
   * Obtiene las radios locales activas desde Supabase y las combina con
   * las 4 radios nacionales más populares de Argentina.
   * Si no hay conexión o falla Supabase, utiliza caché local + nacionales.
   */
  async getRadios() {
    try {
      const { data, error } = await supabase
        .from('radios')
        .select('*')
        .eq('activa', true)
        .order('orden', { ascending: true });

      if (error) throw error;

      // Actualizar caché de respaldo solo con locales y combinar con nacionales
      storageService.setCache(CACHE_KEY, data);

      return this._decorateWithFavorites(mergeLocalAndNational(data));
    } catch (err) {
      console.warn('[RadiosService] Error de red o Supabase. Usando caché offline:', err.message);
      const cachedData = storageService.getCache(CACHE_KEY) || [];
      return this._decorateWithFavorites(mergeLocalAndNational(cachedData));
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
