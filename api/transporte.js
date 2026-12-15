/**
 * Vercel Serverless Function: /api/transporte
 * Obtiene y normaliza los horarios, paradas, estado del servicio, tarifas
 * y trazado GeoJSON del transporte urbano de Junín de los Andes.
 */

const DATA_URL = 'https://junindelosandes.gob.ar/pages/transporte-urbano';
const GEOJSON_URL = 'https://junindelosandes.gob.ar/data/transporte-urbano.geojson';

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—');
}

function stripTags(html = '') {
  return decodeHtmlEntities(
    String(html)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim();
}

function parseRecargaPoints(boletoOutroText = '') {
  const match = boletoOutroText.match(/min(?:i)?mercados?\s+([^.\n]+)/i);
  if (!match) {
    return ['Terminal de Ómnibus', 'Tiki-Taka', 'Meraki', 'Frama', 'Las Rosas'];
  }
  const raw = match[1]
    .replace(/\s+y\s+/gi, ', ')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  return ['Terminal de Ómnibus', ...raw];
}

function normalizeEstado(rawEstado) {
  if (!rawEstado || typeof rawEstado !== 'object') {
    return { tipo: 'normal', mensaje: '', desde: null, hasta: null };
  }
  const tipo = String(rawEstado.estado || 'normal').toLowerCase().trim();
  return {
    tipo,
    mensaje: String(rawEstado.mensaje || '').trim(),
    desde: rawEstado.desde || null,
    hasta: rawEstado.hasta || null
  };
}

function normalizeParadas(rawParadas = []) {
  const sectoresMap = new Map();
  const paradas = [];

  for (const p of rawParadas) {
    if (!p || !p.id) continue;
    const sectorClave = p.sector?.clave || 'general';
    const sectorNombre = p.sector?.nombre || 'General';

    if (!sectoresMap.has(sectorClave)) {
      sectoresMap.set(sectorClave, { clave: sectorClave, nombre: sectorNombre, cantidad: 0 });
    }
    sectoresMap.get(sectorClave).cantidad += 1;

    paradas.push({
      id: p.id,
      nombre: String(p.nombre || '').trim(),
      referencia: String(p.referencia || '').trim(),
      sectorClave,
      sectorNombre,
      lat: typeof p.lat === 'number' ? p.lat : Number(p.lat),
      lon: typeof p.lon === 'number' ? p.lon : Number(p.lon),
      km: p.km !== null && p.km !== undefined ? Number(p.km) : null,
      cabecera: Boolean(p.cabecera),
      extension: Boolean(p.extension)
    });
  }

  return {
    paradas,
    sectores: Array.from(sectoresMap.values())
  };
}

function normalizeTarifas(rawTarifas = []) {
  if (!Array.isArray(rawTarifas) || rawTarifas.length === 0) {
    return [
      { concepto: 'General', precio: '$800', nota: null },
      { concepto: 'Jubilados', precio: '$440', nota: 'Presentando carnet' },
      { concepto: 'Estudiantes', precio: '$0', nota: 'Presentando certificado de alumno regular' }
    ];
  }
  return rawTarifas.map(t => ({
    concepto: String(t.concepto || '').trim(),
    precio: String(t.precio || '').trim(),
    nota: t.nota ? String(t.nota).trim() : null
  }));
}

function normalizeFaqs(rawAccordion = []) {
  if (!Array.isArray(rawAccordion)) return [];
  return rawAccordion
    .map(item => ({
      pregunta: stripTags(item?.title || ''),
      respuesta: stripTags(item?.content || '')
    }))
    .filter(item => item.pregunta && item.respuesta);
}

async function fetchJsonWithTimeout(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'InfoJunin/1.0 (+https://app-vecina-junin.vercel.app)'
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} al consultar ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  try {
    const [pageResult, geoResult] = await Promise.allSettled([
      fetchJsonWithTimeout(DATA_URL, 10000),
      fetchJsonWithTimeout(GEOJSON_URL, 10000)
    ]);

    if (pageResult.status !== 'fulfilled' || !pageResult.value?.transporte) {
      throw new Error(
        pageResult.status === 'rejected'
          ? pageResult.reason?.message || 'Error consultando datos de transporte'
          : 'Respuesta inválida del servicio de transporte'
      );
    }

    const raw = pageResult.value;
    const transporte = raw.transporte || {};
    const texts = raw.transporteTexts?.data || {};

    const { paradas, sectores } = normalizeParadas(transporte.paradas || []);
    const boletoOutroText = stripTags(texts.boleto_outro || '');

    const payload = {
      ok: true,
      updatedAt: texts.updated_at || new Date().toISOString(),
      estado: normalizeEstado(transporte.estado),
      puntos: transporte.puntos || {
        terminal: 'Terminal',
        'nehuen-che': 'Nehuén Che',
        'barrio-militar': 'Barrio Militar',
        'san-cabao': 'San Cabao',
        'planta-girsu': 'Planta GIRSU'
      },
      paradas,
      sectores,
      servicios: {
        habiles: {
          etiqueta: transporte.servicios?.habiles?.etiqueta || 'Lunes a viernes',
          vueltas: Array.isArray(transporte.servicios?.habiles?.vueltas)
            ? transporte.servicios.habiles.vueltas
            : []
        },
        finde: {
          etiqueta: transporte.servicios?.finde?.etiqueta || 'Sábados, domingos y feriados',
          vueltas: Array.isArray(transporte.servicios?.finde?.vueltas)
            ? transporte.servicios.finde.vueltas
            : []
        }
      },
      boleto: {
        empresa: 'Expreso Colonia',
        resumen: 'Boleto único sin importar la distancia. Se abona con tarjeta recargable al subir al colectivo.',
        tarifas: normalizeTarifas(texts.tarifas),
        emision: {
          horarios: 'Lunes a viernes de 05:50 a 21:30 hs · Sábados de 06:50 a 13:00 hs',
          notaDescuento: 'El descuento para jubilados y estudiantes se tramita al solicitar la tarjeta presentando la constancia correspondiente.',
          lugares: [
            {
              nombre: 'Terminal de Ómnibus Junín de los Andes',
              direccion: 'Olavarría 146',
              lat: -39.948745,
              lon: -71.073523
            },
            {
              nombre: 'Terminal de Ómnibus San Martín de los Andes',
              direccion: 'Villegas 252',
              lat: -40.160624,
              lon: -71.357534
            }
          ]
        },
        recarga: parseRecargaPoints(boletoOutroText),
        faqs: normalizeFaqs(texts.accordion)
      },
      recorridos: geoResult.status === 'fulfilled' ? geoResult.value : null
    };

    return res.status(200).json(payload);
  } catch (err) {
    console.warn('[API /transporte] Fuente temporalmente no disponible, usando respaldo:', err.message);
    try {
      const fallback = require('./transporte-fallback.json');
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({ ...fallback, fromFallback: true });
    } catch (fallbackErr) {
      console.error('[API /transporte] Error cargando respaldo:', fallbackErr.message);
      return res.status(502).json({
        ok: false,
        error: 'No se pudo obtener la información de transporte urbano en este momento.'
      });
    }
  }
};
