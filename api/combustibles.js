/**
 * Vercel Serverless Function: /api/combustibles
 * Consulta los precios vigentes de combustible en las estaciones de servicio
 * de Junín de los Andes (Neuquén) mediante la API pública de naftas.com.ar
 * (alimentada con datos abiertos del Ministerio de Energía de la Nación).
 */

const NAFTAS_URLS = [
  'https://naftas.com.ar/api/fuel?city=JUNIN+DE+LOS+ANDES',
  'https://www.naftas.com.ar/api/fuel?city=JUNIN+DE+LOS+ANDES'
];

function normalizeText(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function normalizeBrand(rawBrand = '') {
  const b = String(rawBrand).trim();
  const n = normalizeText(b);
  if (n.includes('SHELL')) return 'SHELL';
  if (n.includes('AXION')) return 'AXION';
  if (n.includes('YPF')) return 'YPF';
  if (n.includes('PUMA')) return 'PUMA';
  return b || 'Estación';
}

function classifyProduct(rawName = '') {
  const n = normalizeText(rawName);
  if (n.includes('GNC')) {
    return { key: 'gnc', nombre: 'GNC', orden: 5 };
  }
  if (n.includes('DIESEL') || n.includes('GAS OIL') || n.includes('GASOIL')) {
    if (
      n.includes('INFINIA') ||
      n.includes('QUANTIUM') ||
      n.includes('V-POWER') ||
      /\bION\b/.test(n) ||
      n.includes('GRADO 3') ||
      n.includes('EURO') ||
      n.includes('PREMIUM')
    ) {
      return { key: 'gasoil3', nombre: 'Gasoil Premium', orden: 4 };
    }
    return { key: 'gasoil2', nombre: 'Gasoil Común', orden: 3 };
  }
  if (n.includes('SUPER') || n.includes('92 Y 95')) {
    return { key: 'super', nombre: 'Nafta Súper', orden: 1 };
  }
  if (
    n.includes('INFINIA') ||
    n.includes('QUANTIUM') ||
    n.includes('V-POWER') ||
    n.includes('PREMIUM') ||
    n.includes('MAX') ||
    n.includes('MAS DE 95')
  ) {
    return { key: 'premium', nombre: 'Nafta Premium', orden: 2 };
  }
  return {
    key: n.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    nombre: String(rawName).trim() || 'Combustible',
    orden: 6
  };
}

function parseFechaMs(fechaStr) {
  if (!fechaStr) return 0;
  const parsed = Date.parse(fechaStr);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function extractEmpresas(json) {
  if (!json || typeof json !== 'object') return null;

  if (json.empresas && typeof json.empresas === 'object') {
    return json.empresas;
  }

  // Formato estándar documentado: { "JUNIN DE LOS ANDES": { "empresas": { ... } } }
  for (const key of Object.keys(json)) {
    const val = json[key];
    if (val && typeof val === 'object' && val.empresas && typeof val.empresas === 'object') {
      return val.empresas;
    }
  }

  return null;
}

function buildStationsFromNaftas(json) {
  const empresas = extractEmpresas(json);
  if (!empresas) {
    return {
      ok: true,
      localidad: 'Junín de los Andes',
      provincia: 'Neuquén',
      fuente: 'Naftas.com.ar · Secretaría de Energía',
      actualizado_en: new Date().toISOString(),
      destacado: null,
      resumen: [],
      estaciones: []
    };
  }

  const estaciones = [];

  for (const [empresaRaw, productosObj] of Object.entries(empresas)) {
    if (!productosObj || typeof productosObj !== 'object') continue;

    const bandera = normalizeBrand(empresaRaw);
    const preciosMap = new Map();
    let latestVigenciaMs = 0;
    let latestVigenciaStr = null;

    for (const [productoNombre, info] of Object.entries(productosObj)) {
      const precioNum = Number(
        typeof info === 'object' && info !== null ? info.precio : info
      );
      if (!Number.isFinite(precioNum) || precioNum <= 0) continue;

      const fechaVigencia =
        typeof info === 'object' && info !== null ? info.fecha_vigencia || null : null;
      const vigenciaMs = parseFechaMs(fechaVigencia);

      if (vigenciaMs > latestVigenciaMs) {
        latestVigenciaMs = vigenciaMs;
        latestVigenciaStr = fechaVigencia;
      }

      const prod = classifyProduct(productoNombre);
      const existing = preciosMap.get(prod.key);
      if (!existing || vigenciaMs >= existing.vigenciaMs) {
        preciosMap.set(prod.key, {
          key: prod.key,
          nombre: prod.nombre,
          productoOriginal: String(productoNombre).trim(),
          orden: prod.orden,
          precio: Math.round(precioNum),
          fechaVigencia,
          vigenciaMs
        });
      }
    }

    const precios = Array.from(preciosMap.values())
      .sort((a, b) => a.orden - b.orden)
      .map(({ vigenciaMs, ...rest }) => rest);

    if (precios.length > 0) {
      estaciones.push({
        id: normalizeText(empresaRaw).toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        bandera,
        nombre: `${bandera} · Junín de los Andes`,
        direccion: 'Junín de los Andes, Neuquén',
        fechaVigencia: latestVigenciaStr,
        precios
      });
    }
  }

  estaciones.sort((a, b) => a.bandera.localeCompare(b.bandera, 'es-AR'));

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
    fuente: 'Naftas.com.ar · Secretaría de Energía',
    actualizado_en: new Date().toISOString(),
    destacado,
    resumen: resumenLista,
    estaciones
  };
}

async function fetchNaftas() {
  let lastErr = null;
  for (const url of NAFTAS_URLS) {
    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'InfoJuninApp/1.0 (+https://app-vecina-junin.vercel.app)'
        },
        signal: AbortSignal.timeout(8000)
      });
      if (!resp.ok) {
        lastErr = new Error(`HTTP ${resp.status} desde ${url}`);
        continue;
      }
      return await resp.json();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('No se pudo consultar naftas.com.ar');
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
    const rawJson = await fetchNaftas();
    const payload = buildStationsFromNaftas(rawJson);
    if (payload.estaciones.length === 0) {
      throw new Error('Sin estaciones devueltas para Junín de los Andes');
    }
    res.statusCode = 200;
    res.end(JSON.stringify(payload));
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 502;
    res.end(JSON.stringify({
      ok: false,
      error: 'No se pudieron obtener los precios de combustible desde naftas.com.ar.',
      detalle: err?.cause?.code || err?.message || 'Error desconocido'
    }));
  }
};
