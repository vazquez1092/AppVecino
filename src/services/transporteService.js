/**
 * transporteService.js
 * Consulta los horarios, paradas, desvíos y recorridos del Colectivo Urbano
 * desde /api/transporte con caché local en localStorage para uso offline,
 * y provee utilidades de cálculo de próximas salidas y parada más cercana.
 */
import { storageService } from './storageService.js';

const CACHE_KEY = 'transporte_urbano_junin';
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos para refrescar desvíos rápidamente
const ARG_TIMEZONE = 'America/Argentina/Buenos_Aires';

// Km aproximados de las cabeceras a lo largo del recorrido principal (0 km Nehuén Che -> 15.46 km Barrio Militar)
const PUNTO_KM = {
  'nehuen-che': 0,
  terminal: 6.4,
  'barrio-militar': 15.46
};

export function getArgentinaNow() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ARG_TIMEZONE,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);

  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const weekdayStr = (map.weekday || '').toLowerCase();
  const isWeekend = weekdayStr === 'sat' || weekdayStr === 'sun';
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute) || 0;
  const minutesOfDay = hour * 60 + minute;
  const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  return {
    weekdayStr,
    isWeekend,
    hour,
    minute,
    minutesOfDay,
    hhmm
  };
}

export function parseHHMM(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatMinutesAsHHMM(totalMin) {
  const norm = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatCountdown(diffMin, isTomorrow = false) {
  if (isTomorrow) return 'Mañana';
  if (diffMin <= 0) return 'Sale ahora';
  if (diffMin === 1) return 'En 1 min';
  if (diffMin < 60) return `En ${diffMin} min`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return m === 0 ? `En ${h} h` : `En ${h} h ${m} min`;
}

export function formatViaLabel(por) {
  if (por === 'ruta-40') return 'por Ruta 40';
  if (por === 'centro') return 'por el centro';
  return '';
}

export function formatCocheLabel(coche) {
  if (!coche) return null;
  const c = String(coche).toLowerCase();
  if (c === 'refuerzo') return 'Refuerzo';
  return `Coche ${String(coche).toUpperCase()}`;
}

/**
 * Normaliza los minutos de cada paso de una vuelta para soportar cruces de medianoche (ej. 23:45 -> 00:40).
 */
export function normalizeVueltaTimeline(vuelta) {
  const pasos = Array.isArray(vuelta?.pasos) ? vuelta.pasos : [];
  let lastMin = -1;
  return pasos.map((p) => {
    let arrMin = parseHHMM(p.hora);
    if (arrMin !== null && lastMin >= 0 && arrMin < lastMin - 60) {
      arrMin += 1440;
    }
    let depMin = p.sale ? parseHHMM(p.sale) : arrMin;
    if (depMin !== null && arrMin !== null && depMin < arrMin) {
      depMin += 1440;
    }
    if (depMin !== null) {
      lastMin = depMin;
    } else if (arrMin !== null) {
      lastMin = arrMin;
    }
    return {
      ...p,
      arrMin,
      depMin,
      horaSalida: p.sale || p.hora
    };
  });
}

function resolveServiceKey(mode, argNow) {
  if (mode === 'habiles' || mode === 'finde') return mode;
  return argNow.isWeekend ? 'finde' : 'habiles';
}

function getNextDayServiceKey(mode, argNow) {
  if (mode === 'habiles' || mode === 'finde') return mode;
  // Si hoy es viernes, mañana es sábado (finde); si es domingo, mañana es lunes (habiles)
  if (argNow.weekdayStr === 'fri' || argNow.weekdayStr === 'sat') return 'finde';
  return 'habiles';
}

function collectDeparturesFromPoint(data, serviceKey, punto) {
  const vueltas = data?.servicios?.[serviceKey]?.vueltas || [];
  const puntosMap = data?.puntos || {};
  const list = [];

  vueltas.forEach((vuelta, vueltaIdx) => {
    const timeline = normalizeVueltaTimeline(vuelta);
    for (let i = 0; i < timeline.length - 1; i++) {
      const step = timeline[i];
      if (step.punto !== punto || step.depMin === null) continue;

      const nextStep = timeline[i + 1];
      const siguientes = timeline.slice(i + 1).map(s => ({
        punto: s.punto,
        nombre: puntosMap[s.punto] || s.punto,
        hora: s.hora,
        por: s.por
      }));

      list.push({
        vueltaIdx,
        serviceKey,
        coche: vuelta.coche || null,
        cocheLabel: formatCocheLabel(vuelta.coche),
        origen: punto,
        origenNombre: puntosMap[punto] || punto,
        destino: nextStep.punto,
        destinoNombre: puntosMap[nextStep.punto] || nextStep.punto,
        via: nextStep.por || null,
        viaLabel: formatViaLabel(nextStep.por),
        horaLlegada: step.hora,
        horaSalida: step.horaSalida,
        esperaEnCabecera: Boolean(step.sale && step.sale !== step.hora),
        depMin: step.depMin,
        siguientes,
        esSanCabao: nextStep.punto === 'san-cabao' || punto === 'san-cabao',
        esGirsu: nextStep.punto === 'planta-girsu' || punto === 'planta-girsu'
      });
    }
  });

  return list.sort((a, b) => a.depMin - b.depMin);
}

/**
 * Obtiene las próximas N salidas desde una cabecera principal.
 */
export function getNextDepartures(data, { punto = 'terminal', mode = 'auto', timeMinutes = null, limit = 3 } = {}) {
  if (!data?.servicios) return { items: [], serviceKey: 'habiles', isTomorrowFallback: false };

  const argNow = getArgentinaNow();
  const refMin = timeMinutes !== null ? timeMinutes : argNow.minutesOfDay;
  const serviceKey = resolveServiceKey(mode, argNow);

  const todayAll = collectDeparturesFromPoint(data, serviceKey, punto);
  const upcoming = todayAll
    .filter(item => item.depMin >= refMin)
    .slice(0, limit)
    .map(item => ({
      ...item,
      diffMin: item.depMin - refMin,
      isTomorrow: false,
      countdown: formatCountdown(item.depMin - refMin, false)
    }));

  if (upcoming.length > 0) {
    return { items: upcoming, serviceKey, isTomorrowFallback: false };
  }

  // Sin más salidas hoy: mostrar las primeras de mañana
  const nextServiceKey = getNextDayServiceKey(mode, argNow);
  const tomorrowAll = collectDeparturesFromPoint(data, nextServiceKey, punto);
  const tomorrowItems = tomorrowAll.slice(0, limit).map(item => ({
    ...item,
    diffMin: (1440 - refMin) + item.depMin,
    isTomorrow: true,
    countdown: formatCountdown(0, true)
  }));

  return { items: tomorrowItems, serviceKey: nextServiceKey, isTomorrowFallback: true };
}

/**
 * Distancia Haversine en metros entre dos coordenadas.
 */
export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestStop(paradas = [], lat, lon) {
  if (!Array.isArray(paradas) || paradas.length === 0) return null;
  let best = null;
  let bestDist = Infinity;

  for (const parada of paradas) {
    if (!Number.isFinite(parada.lat) || !Number.isFinite(parada.lon)) continue;
    const dist = haversineMeters(lat, lon, parada.lat, parada.lon);
    if (dist < bestDist) {
      bestDist = dist;
      best = parada;
    }
  }

  if (!best) return null;
  const distanceMeters = Math.round(bestDist);
  const walkMinutes = Math.max(1, Math.round(distanceMeters / 75));
  return {
    parada: best,
    distanceMeters,
    walkMinutes
  };
}

/**
 * Estima las próximas pasadas por una parada específica (exactas en cabeceras, interpoladas por km en paradas intermedias).
 */
export function estimateStopDepartures(data, parada, { mode = 'auto', timeMinutes = null, limit = 3 } = {}) {
  if (!data?.servicios || !parada) return [];

  // Si es una cabecera conocida, usar salidas exactas
  const nombreLower = (parada.nombre || '').toLowerCase();
  if (parada.sectorClave === 'san-cabao' || parada.id === 'sc00') {
    return getNextDepartures(data, { punto: 'san-cabao', mode, timeMinutes, limit }).items
      .map(d => ({ ...d, aproximado: false }));
  }
  if (parada.cabecera && parada.sectorClave === 'nehuen-che') {
    return getNextDepartures(data, { punto: 'nehuen-che', mode, timeMinutes, limit }).items
      .map(d => ({ ...d, aproximado: false }));
  }
  if (parada.cabecera && parada.sectorClave === 'barrio-militar') {
    return getNextDepartures(data, { punto: 'barrio-militar', mode, timeMinutes, limit }).items
      .map(d => ({ ...d, aproximado: false }));
  }
  if (nombreLower.includes('terminal')) {
    return getNextDepartures(data, { punto: 'terminal', mode, timeMinutes, limit }).items
      .map(d => ({ ...d, aproximado: false }));
  }

  if (parada.km === null || !Number.isFinite(parada.km)) return [];

  const argNow = getArgentinaNow();
  const refMin = timeMinutes !== null ? timeMinutes : argNow.minutesOfDay;
  const serviceKey = resolveServiceKey(mode, argNow);
  const vueltas = data.servicios?.[serviceKey]?.vueltas || [];
  const puntosMap = data.puntos || {};
  const isRuta40Sector = parada.sectorClave === 'ruta-40-sur' || parada.sectorClave === 'salida-norte';
  const isCentroSector =
    parada.sectorClave === 'centro' ||
    parada.sectorClave === 'los-pehuenes-y-sarmiento' ||
    parada.sectorClave === 'zona-norte' ||
    parada.sectorClave === 'hospital-y-terminal';

  const estimates = [];

  for (const vuelta of vueltas) {
    const timeline = normalizeVueltaTimeline(vuelta);
    for (let i = 0; i < timeline.length - 1; i++) {
      const from = timeline[i];
      const to = timeline[i + 1];
      const kmFrom = PUNTO_KM[from.punto];
      const kmTo = PUNTO_KM[to.punto];
      if (kmFrom === undefined || kmTo === undefined) continue;
      if (from.depMin === null || to.arrMin === null) continue;

      const minKm = Math.min(kmFrom, kmTo);
      const maxKm = Math.max(kmFrom, kmTo);
      if (parada.km < minKm || parada.km > maxKm) continue;

      // Respetar tramos por Ruta 40 vs Centro cuando corresponda
      if (to.por === 'ruta-40' && isCentroSector) continue;
      if (to.por === 'centro' && isRuta40Sector) continue;

      const span = Math.abs(kmTo - kmFrom);
      const frac = span > 0 ? Math.abs(parada.km - kmFrom) / span : 0;
      const estMin = Math.round(from.depMin + frac * (to.arrMin - from.depMin));

      estimates.push({
        horaSalida: formatMinutesAsHHMM(estMin),
        depMin: estMin,
        destinoNombre: puntosMap[to.punto] || to.punto,
        viaLabel: formatViaLabel(to.por),
        cocheLabel: formatCocheLabel(vuelta.coche),
        aproximado: true
      });
    }
  }

  estimates.sort((a, b) => a.depMin - b.depMin);

  const upcoming = estimates
    .filter(e => e.depMin >= refMin)
    .slice(0, limit)
    .map(e => ({
      ...e,
      diffMin: e.depMin - refMin,
      isTomorrow: false,
      countdown: formatCountdown(e.depMin - refMin, false)
    }));

  if (upcoming.length > 0) return upcoming;

  return estimates.slice(0, limit).map(e => ({
    ...e,
    diffMin: (1440 - refMin) + e.depMin,
    isTomorrow: true,
    countdown: 'Mañana'
  }));
}

export const transporteService = {
  async getTransporte(forceRefresh = false) {
    if (!forceRefresh) {
      const cachedEnvelope = storageService.get(`cache_${CACHE_KEY}`, null);
      if (
        cachedEnvelope &&
        cachedEnvelope.data &&
        cachedEnvelope.data.ok &&
        Date.now() - cachedEnvelope.timestamp < CACHE_TTL_MS
      ) {
        return { data: cachedEnvelope.data, fromCache: true };
      }
    }

    try {
      const response = await fetch('/api/transporte', {
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload || !payload.ok || !payload.servicios) {
        throw new Error(payload?.error || 'Respuesta inválida de /api/transporte');
      }

      storageService.setCache(CACHE_KEY, payload);
      return { data: payload, fromCache: false };
    } catch (err) {
      console.warn('[TransporteService] Error consultando /api/transporte. Usando caché:', err.message);
      const fallback = storageService.getCache(CACHE_KEY);
      return { data: fallback, fromCache: true, error: err.message };
    }
  },

  buildAutoAlerts(transporte) {
    const estado = transporte?.estado;
    if (!estado || !estado.tipo || estado.tipo === 'normal' || !estado.mensaje) {
      return [];
    }

    const titulos = {
      desvio: '🚌 Colectivo Urbano: Servicio con desvío',
      demoras: '🚌 Colectivo Urbano: Servicio con demoras',
      suspendido: '🚌 Colectivo Urbano: Servicio suspendido'
    };

    const tipo = estado.tipo === 'suspendido' ? 'Alerta' : 'Corte de calle';

    return [
      {
        id: 'auto-transporte-estado',
        tipo,
        titulo: titulos[estado.tipo] || '🚌 Aviso de Colectivo Urbano',
        contenido: estado.mensaje,
        isAuto: true,
        actionTab: 'transporte',
        actionLabel: 'Ver horarios y recorrido →'
      }
    ];
  }
};
