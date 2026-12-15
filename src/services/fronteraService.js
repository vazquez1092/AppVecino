/**
 * fronteraService.js
 * Consulta el estado del Paso Mamuil Malal (Tromen) desde Supabase (`pasos_fronterizos`)
 * con caché local y fallback seguro.
 */
import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const CACHE_KEY = 'paso_mamuil_malal';
const ARG_TIMEZONE = 'America/Argentina/Buenos_Aires';

/**
 * Extrae el rango horario de apertura y cierre desde el texto `detalle`
 * (ej. "08:00 a 20:00", "8:00 - 19:00", "8 a 20 hs").
 * Si no encuentra un rango explícito, usa 08:00 a 20:00 hs como referencia.
 */
export function parsePasoHorarioRange(detalle = '') {
  const texto = String(detalle || '');

  // 1. Formato con minutos: 08:00 a 20:00 / 8:00 hs a 20:00 hs / 09:00 - 19:00
  let m = texto.match(/(\d{1,2}):(\d{2})\s*(?:hs\.?|hrs\.?)?\s*(?:a|-|hasta)\s*(\d{1,2}):(\d{2})/i);
  if (m) {
    const openMin = Number(m[1]) * 60 + Number(m[2]);
    const closeMin = Number(m[3]) * 60 + Number(m[4]);
    if (openMin >= 0 && openMin < 1440 && closeMin > openMin && closeMin <= 1440) {
      return { openMin, closeMin };
    }
  }

  // 2. Formato sin minutos: 8 a 20 hs
  m = texto.match(/\b(\d{1,2})\s*(?:hs\.?|hrs\.?)?\s*(?:a|-|hasta)\s*(\d{1,2})\s*(?:hs\.?|hrs\.?)/i);
  if (m) {
    const openMin = Number(m[1]) * 60;
    const closeMin = Number(m[2]) * 60;
    if (openMin >= 0 && openMin < 1440 && closeMin > openMin && closeMin <= 1440) {
      return { openMin, closeMin };
    }
  }

  return { openMin: 8 * 60, closeMin: 20 * 60 };
}

/**
 * Determina automáticamente "Habilitado" o "Cerrado" comparando la hora actual
 * de Argentina con el horario informado en `paso.detalle`.
 */
export function computeEstadoPorHorario(paso) {
  const { openMin, closeMin } = parsePasoHorarioRange(paso?.detalle || '');
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ARG_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date());

  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute) || 0;
  const nowMin = hour * 60 + minute;

  return nowMin >= openMin && nowMin < closeMin ? 'Habilitado' : 'Cerrado';
}

export const fronteraService = {
  /**
   * Obtiene el estado actual del Paso Mamuil Malal (codigo = 'mamuil_malal').
   */
  async getEstadoPaso(codigo = 'mamuil_malal') {
    try {
      if (!supabase) throw new Error('Cliente Supabase no disponible');

      const { data, error } = await supabase
        .from('pasos_fronterizos')
        .select('codigo, nombre, estado, detalle, actualizado_en')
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
        estado: 'Habilitado',
        detalle: 'Horario habitual: 08:00 a 20:00 hs (sujeto a condiciones climáticas).\nAcceso: Ruta Prov. 60 desde Junín de los Andes (sectores de asfalto y ripio).',
        actualizado_en: null
      };
      return { data: fallback, fromCache: true };
    } catch (err) {
      console.warn('[FronteraService] Error consultando pasos_fronterizos. Usando caché:', err.message);
      const cached = storageService.getCache(CACHE_KEY) || {
        codigo: 'mamuil_malal',
        nombre: 'Paso Mamuil Malal (Tromen)',
        estado: 'Habilitado',
        detalle: 'Horario habitual: 08:00 a 20:00 hs.\nAcceso: Ruta Prov. 60 desde Junín de los Andes.',
        actualizado_en: null
      };
      return { data: cached, fromCache: true };
    }
  },

  /**
   * Genera una alerta automática si el paso está cerrado según su horario.
   */
  buildAutoAlert(paso) {
    if (!paso) return null;
    const est = computeEstadoPorHorario(paso).toLowerCase();
    if (est.includes('cerrado') || est.includes('inhabilitado')) {
      return {
        id: 'auto-paso-fronterizo',
        tipo: 'Alerta',
        titulo: `${paso.nombre}: Cerrado`,
        contenido: paso.detalle || 'Verificar condiciones de transitabilidad antes de emprender viaje hacia Chile.',
        isAuto: true
      };
    }
    return null;
  }
};
