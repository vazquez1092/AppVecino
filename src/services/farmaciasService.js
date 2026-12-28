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
  },

  /**
   * Obtiene el próximo turno programado (farmacia de turno de mañana).
   */
  async getTurnoManana(fechaFinActual = null) {
    try {
      const refIso = fechaFinActual || new Date(Date.now() + 12 * 3600 * 1000).toISOString();
      const { data, error } = await supabase
        .from('farmacias_turnos')
        .select('fecha_inicio, fecha_fin, notas, farmacias(nombre, direccion, telefono, whatsapp, google_maps_url)')
        .gte('fecha_inicio', refIso)
        .order('fecha_inicio', { ascending: true })
        .limit(1);

      if (error) throw error;
      const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
      if (!row || !row.farmacias) return { data: null };

      return {
        data: {
          nombre: row.farmacias.nombre,
          direccion: row.farmacias.direccion,
          telefono: row.farmacias.telefono,
          whatsapp: row.farmacias.whatsapp,
          google_maps_url: row.farmacias.google_maps_url,
          fecha_inicio: row.fecha_inicio,
          fecha_fin: row.fecha_fin,
          notas: row.notas || null
        }
      };
    } catch (_) {
      return { data: null };
    }
  }
};
