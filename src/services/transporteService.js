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

export function getArgentinaNowWithSeconds() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ARG_TIMEZONE,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(now);

  const map = {};
  for (const p of parts) map[p.type] = p.value;

  const weekdayStr = (map.weekday || '').toLowerCase();
  const isWeekend = weekdayStr === 'sat' || weekdayStr === 'sun';
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute) || 0;
  const second = Number(map.second) || 0;

  return {
    weekdayStr,
    isWeekend,
    hour,
    minute,
    second,
    secondsOfDay: hour * 3600 + minute * 60 + second
  };
}

export function formatLiveTickerCountdown(remainingSec, isTomorrow = false) {
  if (isTomorrow) return 'Mañana';
  const sec = Math.max(0, Math.round(remainingSec));
  if (sec < 3600) {
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function resolveLegDirection(fromPunto, toPunto) {
  const kmFrom = PUNTO_KM[fromPunto];
  const kmTo = PUNTO_KM[toPunto];
  if (kmFrom !== undefined && kmTo !== undefined && kmFrom !== kmTo) {
    return kmTo > kmFrom ? 'ida' : 'vuelta';
  }
  if (toPunto === 'san-cabao' || toPunto === 'planta-girsu') return 'ida';
  if (fromPunto === 'san-cabao' || fromPunto === 'planta-girsu') return 'vuelta';
  return null;
}

function filterStopsForLeg(paradas, kmFrom, kmTo, por) {
  const minKm = Math.min(kmFrom, kmTo);
  const maxKm = Math.max(kmFrom, kmTo);

  return (paradas || []).filter(p => {
    if (p.km === null || !Number.isFinite(p.km) || p.extension) return false;
    if (p.km < minKm || p.km > maxKm) return false;
    const isRuta40 = p.sectorClave === 'ruta-40-sur' || p.sectorClave === 'salida-norte';
    const isCentro =
      p.sectorClave === 'centro' ||
      p.sectorClave === 'los-pehuenes-y-sarmiento' ||
      p.sectorClave === 'zona-norte' ||
      p.sectorClave === 'hospital-y-terminal';
    if (por === 'ruta-40' && isCentro && !p.cabecera) return false;
    if (por === 'centro' && isRuta40 && !p.cabecera) return false;
    return true;
  });
}

function computeDirectionTicker(data, direction, serviceKey, nowSec) {
  const vueltas = data?.servicios?.[serviceKey]?.vueltas || [];
  const puntosMap = data?.puntos || {};
  const paradas = data?.paradas || [];

  let bestActive = null;
  let bestUpcoming = null;

  for (const vuelta of vueltas) {
    const timeline = normalizeVueltaTimeline(vuelta);
    const cocheLabel = formatCocheLabel(vuelta.coche);

    for (let i = 0; i < timeline.length - 1; i++) {
      const from = timeline[i];
      const to = timeline[i + 1];
      if (from.depMin === null || to.arrMin === null) continue;

      const legDir = resolveLegDirection(from.punto, to.punto);
      if (legDir !== direction) continue;

      const depSec = from.depMin * 60;
      const arrSec = to.arrMin * 60;
      if (arrSec <= depSec) continue;

      const destinoNombre = puntosMap[to.punto] || to.punto;
      const origenNombre = puntosMap[from.punto] || from.punto;

      // Caso 1: Coche circulando en este momento en ese sentido
      if (nowSec >= depSec && nowSec < arrSec) {
        const kmFrom = PUNTO_KM[from.punto];
        const kmTo = PUNTO_KM[to.punto];
        let nextStopName = destinoNombre;
        let remainingSec = arrSec - nowSec;

        if (kmFrom !== undefined && kmTo !== undefined && kmFrom !== kmTo) {
          const frac = (nowSec - depSec) / (arrSec - depSec);
          const currentKm = kmFrom + frac * (kmTo - kmFrom);
          const legStops = filterStopsForLeg(paradas, kmFrom, kmTo, to.por);

          let nextStop = null;
          if (kmTo > kmFrom) {
            const ahead = legStops
              .filter(s => s.km > currentKm + 0.02)
              .sort((a, b) => a.km - b.km);
            nextStop = ahead[0] || null;
          } else {
            const ahead = legStops
              .filter(s => s.km < currentKm - 0.02)
              .sort((a, b) => b.km - a.km);
            nextStop = ahead[0] || null;
          }

          if (nextStop) {
            const stopFrac = Math.abs(nextStop.km - kmFrom) / Math.abs(kmTo - kmFrom);
            const stopArrSec = depSec + stopFrac * (arrSec - depSec);
            nextStopName = nextStop.nombre;
            remainingSec = Math.max(1, Math.round(stopArrSec - nowSec));
          }
        }

        const cand = {
          status: 'en_curso',
          direction,
          cocheLabel,
          destinoNombre,
          stopName: nextStopName,
          remainingSec,
          countdown: formatLiveTickerCountdown(remainingSec, false),
          isTomorrow: false
        };
        if (!bestActive || cand.remainingSec < bestActive.remainingSec) {
          bestActive = cand;
        }
      } else if (depSec > nowSec) {
        // Caso 2: Próxima salida programada en ese sentido
        const remainingSec = depSec - nowSec;
        const cand = {
          status: 'proximo',
          direction,
          cocheLabel,
          destinoNombre,
          stopName: `${origenNombre} (${from.horaSalida})`,
          remainingSec,
          countdown: formatLiveTickerCountdown(remainingSec, false),
          isTomorrow: false
        };
        if (!bestUpcoming || cand.remainingSec < bestUpcoming.remainingSec) {
          bestUpcoming = cand;
        }
      }
    }
  }

  return bestActive || bestUpcoming;
}

/**
 * Devuelve el estado en vivo para el encabezado superior:
 * - ida: próximo arribo a parada o próxima salida hacia Barrio Militar (norte)
 * - vuelta: próximo arribo a parada o próxima salida hacia Nehuén Che (sur)
 */
export function getLiveBusTickerData(data) {
  if (!data?.servicios) return { ida: null, vuelta: null };
  const argNow = getArgentinaNowWithSeconds();
  const todayKey = argNow.isWeekend ? 'finde' : 'habiles';
  const nextDayKey = getNextDayServiceKey('auto', argNow);

  let ida = computeDirectionTicker(data, 'ida', todayKey, argNow.secondsOfDay);
  let vuelta = computeDirectionTicker(data, 'vuelta', todayKey, argNow.secondsOfDay);

  if (!ida) {
    const tom = computeDirectionTicker(data, 'ida', nextDayKey, 0);
    if (tom) {
      ida = { ...tom, isTomorrow: true, countdown: 'Mañana' };
    }
  }
  if (!vuelta) {
    const tom = computeDirectionTicker(data, 'vuelta', nextDayKey, 0);
    if (tom) {
      vuelta = { ...tom, isTomorrow: true, countdown: 'Mañana' };
    }
  }

  return { ida, vuelta };
}

/**
 * Calcula la posición estimada en tiempo real [lon, lat] del coche (Ida o Vuelta)
 * interpolando entre las paradas reales de Junín de los Andes según el horario vigente.
 */
export function getBus3DTrackingData(data, direction = 'ida') {
  if (!data?.servicios || !Array.isArray(data?.paradas) || data.paradas.length === 0) {
    return null;
  }

  const argNow = getArgentinaNowWithSeconds();
  const todayKey = argNow.isWeekend ? 'finde' : 'habiles';
  const nextDayKey = getNextDayServiceKey('auto', argNow);

  const findBestLeg = (serviceKey, nowSec) => {
    const vueltas = data?.servicios?.[serviceKey]?.vueltas || [];
    const puntosMap = data?.puntos || {};
    const paradas = data.paradas;

    let bestActive = null;
    let bestUpcoming = null;

    for (const vuelta of vueltas) {
      const timeline = normalizeVueltaTimeline(vuelta);
      const cocheLabel = formatCocheLabel(vuelta.coche) || (direction === 'ida' ? 'Coche B' : 'Coche A');

      for (let i = 0; i < timeline.length - 1; i++) {
        const from = timeline[i];
        const to = timeline[i + 1];
        if (from.depMin === null || to.arrMin === null) continue;
        if (resolveLegDirection(from.punto, to.punto) !== direction) continue;

        const depSec = from.depMin * 60;
        const arrSec = to.arrMin * 60;
        if (arrSec <= depSec) continue;

        const kmFrom = PUNTO_KM[from.punto];
        const kmTo = PUNTO_KM[to.punto];
        const legStops = (kmFrom !== undefined && kmTo !== undefined)
          ? filterStopsForLeg(paradas, kmFrom, kmTo, to.por).sort((a, b) =>
              kmTo >= kmFrom ? a.km - b.km : b.km - a.km
            )
          : paradas.slice().sort((a, b) => (direction === 'ida' ? a.km - b.km : b.km - a.km));

        const origenNombre = puntosMap[from.punto] || from.punto;
        const destinoNombre = puntosMap[to.punto] || to.punto;

        if (nowSec >= depSec && nowSec < arrSec && legStops.length >= 2) {
          const frac = Math.min(1, Math.max(0, (nowSec - depSec) / (arrSec - depSec)));
          const currentKm = kmFrom + frac * (kmTo - kmFrom);

          let prevStop = legStops[0];
          let nextStop = legStops[legStops.length - 1];
          for (let s = 0; s < legStops.length - 1; s++) {
            const a = legStops[s];
            const b = legStops[s + 1];
            const inSpan = kmTo >= kmFrom
              ? (currentKm >= a.km && currentKm <= b.km)
              : (currentKm <= a.km && currentKm >= b.km);
            if (inSpan) {
              prevStop = a;
              nextStop = b;
              break;
            }
          }

          const spanKm = Math.abs(nextStop.km - prevStop.km);
          const localFrac = spanKm > 0.001
            ? Math.min(1, Math.max(0, Math.abs(currentKm - prevStop.km) / spanKm))
            : 0;
          const lat = prevStop.lat + localFrac * (nextStop.lat - prevStop.lat);
          const lon = prevStop.lon + localFrac * (nextStop.lon - prevStop.lon);

          const stopFrac = Math.abs(nextStop.km - kmFrom) / Math.max(0.01, Math.abs(kmTo - kmFrom));
          const stopArrSec = depSec + stopFrac * (arrSec - depSec);
          const remainingSec = Math.max(1, Math.round(stopArrSec - nowSec));

          const cand = {
            status: 'en_curso',
            direction,
            cocheLabel,
            origenNombre,
            destinoNombre,
            prevStopName: prevStop.nombre,
            nextStopName: nextStop.nombre,
            horaSalida: from.horaSalida,
            remainingSec,
            countdown: formatLiveTickerCountdown(remainingSec, false),
            progress: Math.round(frac * 100),
            lat,
            lon,
            routeStops: legStops
          };
          if (!bestActive || cand.remainingSec < bestActive.remainingSec) {
            bestActive = cand;
          }
        } else if (depSec > nowSec && legStops.length >= 1) {
          const remainingSec = depSec - nowSec;
          const startStop = legStops[0];
          const cand = {
            status: 'proximo',
            direction,
            cocheLabel,
            origenNombre,
            destinoNombre,
            prevStopName: `${origenNombre} (en cabecera)`,
            nextStopName: legStops[1]?.nombre || destinoNombre,
            horaSalida: from.horaSalida,
            remainingSec,
            countdown: formatLiveTickerCountdown(remainingSec, false),
            progress: 0,
            lat: startStop.lat,
            lon: startStop.lon,
            routeStops: legStops
          };
          if (!bestUpcoming || cand.remainingSec < bestUpcoming.remainingSec) {
            bestUpcoming = cand;
          }
        }
      }
    }
    return bestActive || bestUpcoming;
  };

  let tracked = findBestLeg(todayKey, argNow.secondsOfDay);
  if (!tracked) {
    const tom = findBestLeg(nextDayKey, 0);
    if (tom) {
      tracked = { ...tom, isTomorrow: true, countdown: `Mañana ${tom.horaSalida}` };
    }
  }
  return tracked;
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
