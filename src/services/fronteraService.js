/**
 * fronteraService.js
 * Consulta el estado del Paso Mamuil Malal (Tromen) desde Supabase (`pasos_fronterizos`)
 * con caché local y fallback seguro.
 */
import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_KEY = 'paso_mamuil_malal';

export const fronteraService = {
  /**
   * Obtiene el estado actual del Paso Mamuil Malal (codigo = 'mamuil_malal').
   */
  async getEstadoPaso(codigo = 'mamuil_malal') {
    try {
      if (!supabase) throw new Error('Cliente Supabase no disponible');

      const { data, error } = await supabase
        .from('pasos_fronterizos')
        .select('codigo, nombre, estado, detalle, fuente_url, actualizado_en')
        .eq('codigo', codigo)
        .maybeSingle();

      if (error) throw error;

      if (data) {
        storageService.setCache(CACHE_KEY, data);
        return { data, fromCache: false };
      }

      // Fallback si aún no hay fila en BD
      const fallback = storageService.getCache(CACHE_KEY) || {
        codigo: 'mamuil_malal',
        nombre: 'Paso Mamuil Malal (Tromen)',
        estado: 'Consultar estado oficial',
        detalle: 'Verificar habilitación antes de viajar.',
        fuente_url: 'https://www.argentina.gob.ar/seguridad/pasosinternacionales',
        actualizado_en: null
      };
      return { data: fallback, fromCache: true };
    } catch (err) {
      console.warn('[FronteraService] Error consultando pasos_fronterizos. Usando caché:', err.message);
      const cached = storageService.getCache(CACHE_KEY) || {
        codigo: 'mamuil_malal',
        nombre: 'Paso Mamuil Malal (Tromen)',
        estado: 'Consultar estado oficial',
        detalle: 'Sin conexión para verificar estado en vivo.',
        fuente_url: 'https://www.argentina.gob.ar/seguridad/pasosinternacionales',
        actualizado_en: null
      };
      return { data: cached, fromCache: true };
    }
  },

  /**
   * Genera una alerta automática si el paso está cerrado o con precaución.
   */
  buildAutoAlert(paso) {
    if (!paso || !paso.estado) return null;
    const est = paso.estado.toLowerCase();
    if (est.includes('cerrado') || est.includes('precaución') || est.includes('precaucion') || est.includes('restringido')) {
      return {
        id: 'auto-paso-fronterizo',
        tipo: 'Alerta',
        titulo: `${paso.nombre}: ${paso.estado}`,
        contenido: paso.detalle || 'Consultar estado oficial antes de emprender viaje hacia Chile.',
        fuente_url: paso.fuente_url,
        isAuto: true
      };
    }
    return null;
  }
};
