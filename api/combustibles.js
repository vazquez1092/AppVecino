/**
 * Vercel Serverless Function: /api/combustibles
 * Consulta en tiempo real los precios vigentes en surtidor de las estaciones
 * de servicio de Junín de los Andes (Neuquén) desde el portal oficial de
 * Datos Abiertos de la Secretaría de Energía de la Nación (Res. 314/2016).
 */

const RESOURCE_ID = '80ac25de-a44a-4445-9215-090cf55cfda5';
const CKAN_ENDPOINTS = [
  'https://datos.energia.gob.ar/api/3/action/datastore_search',
  'http://datos.energia.gob.ar/api/3/action/datastore_search'
];

function normalizeText(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function classifyProduct(rawName = '') {
  const n = normalizeText(rawName);
  if (n.includes('SUPER') || n.includes('92 Y 95')) {
    return { key: 'super', nombre: 'Nafta Súper', orden: 1 };
  }
  if (n.includes('PREMIUM') || n.includes('MAS DE 95') || n.includes('INFINIA') || n.includes('V-POWER') || n.includes('QUANTIUM')) {
    return { key: 'premium', nombre: 'Nafta Premium', orden: 2 };
  }
  if (n.includes('GRADO 2') || (n.includes('GAS OIL') && !n.includes('GRADO 3') && !n.includes('EURO'))) {
    return { key: 'gasoil2', nombre: 'Gasoil Común', orden: 3 };
  }
  if (n.includes('GRADO 3') || n.includes('EURO') || n.includes('DIESEL PREMIUM')) {
    return { key: 'gasoil3', nombre: 'Gasoil Premium', orden: 4 };
  }
  if (n.includes('GNC')) {
    return { key: 'gnc', nombre: 'GNC', orden: 5 };
  }
  return { key: n.toLowerCase().replace(/[^a-z0-9]+/g, '_'), nombre: String(rawName).trim() || 'Combustible', orden: 6 };
}

function getCurrentArgentinaSlot() {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: 'numeric',
    hour12: false
  }).format(new Date());
  const hour = Number(hourStr);
  return hour >= 6 && hour < 22 ? 'DIURNO' : 'NOCTURNO';
}

async function queryCkan(payload) {
  let lastError = null;
  for (const endpoint of CKAN_ENDPOINTS) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'User-Agent': 'InfoJuninApp/1.0 (+https://app-vecina-junin.vercel.app)'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000)
      });
      if (!resp.ok) {
        lastError = new Error(`HTTP ${resp.status} desde ${endpoint}`);
        continue;
      }
      const json = await resp.json();
      if (json && json.success && json.result && Array.isArray(json.result.records)) {
        return json.result.records;
      }
      lastError = new Error(`Respuesta CKAN inválida desde ${endpoint}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('No se pudo consultar la Secretaría de Energía');
}

function isJuninDeLosAndes(record) {
  const loc = normalizeText(record.localidad);
  const prov = normalizeText(record.provincia);
  if (loc.includes('JUNIN DE LOS ANDES')) return true;
  if (prov.includes('NEUQUEN') && loc.includes('JUNIN')) return true;
  return false;
}

function parseFechaMs(fechaStr) {
  if (!fechaStr) return 0;
  const parsed = Date.parse(fechaStr);
  if (!Number.isNaN(parsed)) return parsed;
  // Formato DD/MM/YYYY HH:mm:ss
  const m = String(fechaStr).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) {
    const [, d, mo, y, h = '0', mi = '0'] = m;
    return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
  }
  return 0;
}

function buildStationsResponse(records) {
  const preferredSlot = getCurrentArgentinaSlot();
  const stationsMap = new Map();

  for (const r of records) {
    if (!isJuninDeLosAndes(r)) continue;
    const precioNum = Number(String(r.precio ?? '').replace(',', '.'));
    if (!Number.isFinite(precioNum) || precioNum <= 0) continue;

    const stationKey = String(r.idempresa || `${r.empresabandera || ''}_${r.empresa || ''}_${r.direccion || ''}`);
    if (!stationsMap.has(stationKey)) {
      stationsMap.set(stationKey, {
        id: stationKey,
        bandera: String(r.empresabandera || 'Estación').trim(),
        nombre: String(r.empresa || r.empresabandera || 'Estación de Servicio').trim(),
        direccion: String(r.direccion || 'Junín de los Andes').trim(),
        latitud: r.latitud ? Number(r.latitud) : null,
        longitud: r.longitud ? Number(r.longitud) : null,
        preciosMap: new Map(),
        latestVigenciaMs: 0,
        fechaVigencia: null
      });
    }

    const station = stationsMap.get(stationKey);
    const prod = classifyProduct(r.producto);
    const horario = String(r.tipohorario || '').trim();
    const horarioNorm = normalizeText(horario);
    const vigenciaMs = parseFechaMs(r.fecha_vigencia);

    if (vigenciaMs > station.latestVigenciaMs) {
      station.latestVigenciaMs = vigenciaMs;
      station.fechaVigencia = r.fecha_vigencia || null;
    }

    const existing = station.preciosMap.get(prod.key);
    const isPreferred = horarioNorm.includes(preferredSlot);
    const existingPreferred = existing ? normalizeText(existing.horario).includes(preferredSlot) : false;

    const shouldReplace =
      !existing ||
      vigenciaMs > existing.vigenciaMs ||
      (vigenciaMs === existing.vigenciaMs && isPreferred && !existingPreferred);

    if (shouldReplace) {
      station.preciosMap.set(prod.key, {
        key: prod.key,
        nombre: prod.nombre,
        productoOriginal: String(r.producto || '').trim(),
        orden: prod.orden,
        precio: Math.round(precioNum),
        horario: horario || 'Vigente',
        fechaVigencia: r.fecha_vigencia || null,
        vigenciaMs
      });
    }
  }

  const estaciones = Array.from(stationsMap.values())
    .map(st => ({
      id: st.id,
      bandera: st.bandera,
      nombre: st.nombre,
      direccion: st.direccion,
      fechaVigencia: st.fechaVigencia,
      precios: Array.from(st.preciosMap.values())
        .sort((a, b) => a.orden - b.orden)
        .map(({ vigenciaMs, ...rest }) => rest)
    }))
    .filter(st => st.precios.length > 0)
    .sort((a, b) => a.bandera.localeCompare(b.bandera, 'es-AR'));

  // Calcular mejores precios por combustible
  const resumenPorProducto = {};
  for (const st of estaciones) {
    for (const p of st.precios) {
      const current = resumenPorProducto[p.key];
      if (!current || p.precio < current.min) {
        resumenPorProducto[p.key] = {
          key: p.key,
          nombre: p.nombre,
          orden: p.orden,
          min: p.precio,
          max: current ? Math.max(current.max, p.precio) : p.precio,
          estacionMin: st.bandera
        };
      } else if (p.precio > current.max) {
        current.max = p.precio;
      }
    }
  }

  const resumenLista = Object.values(resumenPorProducto).sort((a, b) => a.orden - b.orden);
  const destacado = resumenPorProducto.super || resumenLista[0] || null;

  return {
    ok: true,
    localidad: 'Junín de los Andes',
    provincia: 'Neuquén',
    fuente: 'Secretaría de Energía de la Nación (Res. 314/2016)',
    actualizado_en: new Date().toISOString(),
    destacado,
    resumen: resumenLista,
    estaciones
  };
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    res.end();
    return;
  }

  try {
    let records = await queryCkan({
      resource_id: RESOURCE_ID,
      q: 'JUNIN DE LOS ANDES',
      limit: 200
    });

    let matched = records.filter(isJuninDeLosAndes);

    // Segundo intento filtrando por Neuquén + "JUNIN" por si el índice difiere con tildes
    if (matched.length === 0) {
      records = await queryCkan({
        resource_id: RESOURCE_ID,
        filters: { provincia: 'NEUQUEN' },
        q: 'JUNIN',
        limit: 300
      });
      matched = records.filter(isJuninDeLosAndes);
    }

    const payload = buildStationsResponse(matched);
    res.statusCode = 200;
    res.end(JSON.stringify(payload));
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 502;
    res.end(JSON.stringify({
      ok: false,
      error: 'No se pudieron obtener los precios en tiempo real desde la Secretaría de Energía.',
      detalle: err.message
    }));
  }
};
