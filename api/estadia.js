/**
 * Vercel Serverless Function: /api/estadia
 * Obtiene en vivo los alojamientos habilitados de Junín de los Andes
 * desde el directorio WordPress (categoría padre 79: ALOJAMIENTOS).
 */

const WP_BASE = 'https://junindelosandes.tur.ar/wp-json/wp/v2';
const ALOJAMIENTOS_PARENT_ID = 79;

const CATEGORY_LABELS = {
  80: 'Vivienda Turística',
  82: 'Apart Hotel',
  83: 'Hotel',
  84: 'Albergue / Hostel',
  85: 'Cabañas',
  86: 'Hostería o Posada',
  87: 'Estancia Turística',
  88: 'Casa Turística',
  89: 'Cama y Desayuno',
  90: 'Camping',
  92: 'Residencial',
  105: 'Complejos'
};

const SERVICE_MAP = [
  { match: /mascota/i, label: 'Mascotas', icon: '🐾' },
  { match: /d[eé]bito|cr[eé]dito|tarjeta/i, label: 'Tarjetas', icon: '💳' },
  { match: /mucama/i, label: 'Mucama', icon: '🧹' },
  { match: /desayuno/i, label: 'Desayuno', icon: '☕' },
  { match: /almuerzo/i, label: 'Almuerzo', icon: '🍽️' },
  { match: /cena/i, label: 'Cena', icon: '🌙' }
];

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

function formatTitle(raw = '') {
  const clean = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  // Si viene todo en mayúsculas, pasarlo a Title Case legible conservando siglas cortas
  const isAllCaps = clean === clean.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(clean);
  if (!isAllCaps) return clean;

  const lowerWords = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'o', 'u', 'en', 'con', 'por', 'al']);
  return clean
    .toLowerCase()
    .split(' ')
    .map((word, idx) => {
      if (/^(jm|km\d+|srl|sa)$/i.test(word)) return word.toUpperCase();
      if (idx > 0 && lowerWords.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function formatCategoryName(id, rawName = '') {
  if (CATEGORY_LABELS[id]) return CATEGORY_LABELS[id];
  return formatTitle(rawName) || 'Alojamiento';
}

function cleanPhone(raw = '') {
  const digits = String(raw).replace(/[^\d+]/g, '');
  if (!digits || digits.length < 6) return null;
  return digits;
}

function extractServices(html = '') {
  const tableMatch = html.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) return [];
  const tableHtml = tableMatch[0];

  const headers = [];
  const thRegex = /<th\b[^>]*>([\s\S]*?)<\/th>/gi;
  let mTh;
  while ((mTh = thRegex.exec(tableHtml)) !== null) {
    headers.push(stripTags(mTh[1]));
  }

  const cells = [];
  const tdRegex = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
  let mTd;
  while ((mTd = tdRegex.exec(tableHtml)) !== null) {
    cells.push(mTd[1]);
  }

  const activeServices = [];
  const len = Math.min(headers.length, cells.length);
  for (let i = 0; i < len; i++) {
    const hasCheck = /e-fas-check|fa-check/i.test(cells[i]);
    if (!hasCheck) continue;
    const h = headers[i];
    const mapped = SERVICE_MAP.find(s => s.match.test(h));
    if (mapped) {
      activeServices.push({ label: mapped.label, icon: mapped.icon });
    } else if (h) {
      activeServices.push({ label: formatTitle(h), icon: '✓' });
    }
  }
  return activeServices;
}

function extractLodgingFromPost(post, catMap) {
  const html = post?.content?.rendered || '';
  const nombre = formatTitle(post?.title?.rendered || '');
  if (!nombre) return null;

  const rubros = (Array.isArray(post.categories) ? post.categories : [])
    .filter(id => id !== ALOJAMIENTOS_PARENT_ID && catMap.has(id))
    .map(id => catMap.get(id));

  if (rubros.length === 0) {
    rubros.push('Alojamiento');
  }

  // Extraer bloques de texto de los widgets text-editor
  const textEditorChunks = [];
  const textEditorRegex = /elementor-widget-text-editor[\s\S]*?<div class="elementor-widget-container">([\s\S]*?)<\/div>\s*<\/div>/gi;
  let mText;
  while ((mText = textEditorRegex.exec(html)) !== null) {
    textEditorChunks.push(stripTags(mText[1]));
  }
  const plainText = textEditorChunks.length > 0 ? textEditorChunks.join('\n') : stripTags(html);

  // Nota de cierre temporal / temporada (si existiera)
  let notaEstado = null;
  const mCerrado = plainText.match(/(Cerrado(?:\s+(?:hasta|de|por)[^\n\.]{2,45})?)/i);
  if (mCerrado) {
    notaEstado = mCerrado[1].trim();
  }

  // Teléfono
  let telefono = null;
  const mTel = plainText.match(/Contacto\s*:\s*([^\n]+)/i);
  if (mTel) {
    const rawVal = mTel[1].replace(/Correo.*$/i, '').replace(/Direcci[oó]n.*$/i, '').trim();
    if (rawVal && rawVal !== '-' && rawVal !== '–') {
      telefono = cleanPhone(rawVal);
    }
  }

  // Correo electrónico
  let email = null;
  const mEmail = plainText.match(/Correo(?:\s+electr[oó]nico)?\s*:\s*([^\s\n]+@[^\s\n]+)/i);
  if (mEmail) {
    email = mEmail[1].trim().replace(/[.,;]+$/, '');
  }

  // Dirección desde texto
  let direccion = null;
  const mDir = plainText.match(/Direcci[oó]n\s*:\s*([^\n]+)/i);
  if (mDir) {
    const rawDir = mDir[1].replace(/Contacto.*$/i, '').replace(/Correo.*$/i, '').trim();
    if (rawDir && rawDir !== '-' && rawDir !== '–') {
      direccion = rawDir;
    }
  }

  // Enlaces sociales y web
  let whatsappUrl = null;
  let instagramUrl = null;
  let facebookUrl = null;
  let webUrl = null;

  const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let mLink;
  while ((mLink = anchorRegex.exec(html)) !== null) {
    const href = decodeHtmlEntities(mLink[1]).trim();
    if (!href || href.startsWith('#') || href.includes('/wp-content/uploads/')) continue;

    if (/api\.whatsapp\.com|wa\.me/i.test(href)) {
      if (!whatsappUrl) whatsappUrl = href;
    } else if (/instagram\.com/i.test(href)) {
      if (!instagramUrl) instagramUrl = href;
    } else if (/facebook\.com/i.test(href)) {
      if (!facebookUrl) facebookUrl = href;
    } else if (/^mailto:/i.test(href)) {
      if (!email) email = href.replace(/^mailto:/i, '').trim();
    } else if (/^https?:\/\//i.test(href) && !/junindelosandes\.tur\.ar|google\.com\/maps/i.test(href)) {
      if (!webUrl) webUrl = href;
    }
  }

  if (!telefono && whatsappUrl) {
    const mWaPhone = whatsappUrl.match(/phone=(\d{8,15})/i) || whatsappUrl.match(/wa\.me\/(\d{8,15})/i);
    if (mWaPhone) telefono = mWaPhone[1];
  }

  // Google Maps desde iframe
  let googleMapsUrl = null;
  const mMapSrc = html.match(/<iframe[^>]*src=["'](https?:\/\/maps\.google\.com\/maps\?[^"']+)["'][^>]*>/i);
  if (mMapSrc) {
    const iframeUrl = decodeHtmlEntities(mMapSrc[1]);
    const mQuery = iframeUrl.match(/[?&]q=([^&]+)/i);
    if (mQuery) {
      const decodedQuery = decodeURIComponent(mQuery[1].replace(/\+/g, ' ')).trim();
      if (decodedQuery) {
        googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(decodedQuery)}`;
        if (!direccion) {
          direccion = decodedQuery
            .replace(/,\s*Q?8371.*$/i, '')
            .replace(/,\s*Jun[ií]n de los Andes.*$/i, '')
            .trim();
        }
      }
    }
  }

function sanitizeAddressDisplay(raw = '') {
  const cleaned = String(raw || '')
    .replace(/,\s*Q?8371.*$/i, '')
    .replace(/,\s*Jun[ií]n de los Andes.*$/i, '')
    .replace(/,\s*Neuqu[eé]n.*$/i, '')
    .trim();

  if (!cleaned) return 'Junín de los Andes';

  // Coordenadas decimales (ej. -39.7943031,-71.202826)
  if (/^-?\d{1,3}\.\d+\s*[,;\s]\s*-?\d{1,3}\.\d+/.test(cleaned)) {
    return 'Junín de los Andes';
  }
  // Coordenadas DMS (ej. 39°57'12"S 71°04'10"W)
  if (/\d{1,3}°\s*\d{1,2}['′]/.test(cleaned)) {
    return 'Junín de los Andes';
  }
  // Google Maps Plus Codes (ej. 6Q4R+XX, 2WXM+43G Junín de los Andes)
  if (/\b[A-Z0-9]{4,8}\+[A-Z0-9]{2,4}\b/i.test(cleaned)) {
    return 'Junín de los Andes';
  }
  // Solo código postal o nombre de la ciudad/provincia
  if (/^(?:Q?8371\s*)?(?:Jun[ií]n\s+de\s+los\s+Andes)?(?:\s*,?\s*Neuqu[eé]n)?(?:\s*,?\s*Argentina)?$/i.test(cleaned)) {
    return 'Junín de los Andes';
  }

  return cleaned;
}

  if (!googleMapsUrl && direccion) {
    googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${direccion}, Junín de los Andes, Neuquén, Argentina`)}`;
  }

  const direccionVisible = sanitizeAddressDisplay(direccion);
  const servicios = extractServices(html);

  return {
    id: String(post.id),
    nombre,
    rubros,
    rubroPrincipal: rubros[0],
    direccion: direccionVisible,
    telefono,
    email,
    whatsappUrl,
    instagramUrl,
    facebookUrl,
    webUrl,
    googleMapsUrl,
    servicios,
    notaEstado
  };
}

async function fetchJson(url) {
  const resp = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'InfoJuninApp/1.0 (+https://app-vecina-junin.vercel.app)'
    },
    signal: AbortSignal.timeout(9500)
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} en ${url}`);
  }
  return resp.json();
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=43200');

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    res.end();
    return;
  }

  try {
    const [categoriesRaw, postsRaw] = await Promise.all([
      fetchJson(`${WP_BASE}/categories?parent=${ALOJAMIENTOS_PARENT_ID}&per_page=50&_fields=id,name,slug,count`),
      fetchJson(`${WP_BASE}/posts?categories=${ALOJAMIENTOS_PARENT_ID}&per_page=100&_fields=id,title,link,categories,content`)
    ]);

    const catMap = new Map();
    for (const c of Array.isArray(categoriesRaw) ? categoriesRaw : []) {
      if (c && c.id && c.name) {
        catMap.set(c.id, formatCategoryName(c.id, c.name));
      }
    }

    const alojamientos = (Array.isArray(postsRaw) ? postsRaw : [])
      .map(post => extractLodgingFromPost(post, catMap))
      .filter(Boolean)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-AR'));

    const rubroCounts = new Map();
    for (const item of alojamientos) {
      for (const r of item.rubros) {
        rubroCounts.set(r, (rubroCounts.get(r) || 0) + 1);
      }
    }

    const rubros = Array.from(rubroCounts.entries())
      .map(([nombre, cantidad]) => ({ nombre, cantidad }))
      .sort((a, b) => b.cantidad - a.cantidad || a.nombre.localeCompare(b.nombre, 'es-AR'));

    res.statusCode = 200;
    res.end(JSON.stringify({
      ok: true,
      actualizado_en: new Date().toISOString(),
      total: alojamientos.length,
      rubros,
      alojamientos
    }));
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 502;
    res.end(JSON.stringify({
      ok: false,
      error: 'No se pudo cargar el listado de alojamientos en este momento.',
      detalle: err?.cause?.code || err?.message || 'Error desconocido'
    }));
  }
};
