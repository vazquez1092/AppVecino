/**
 * Vercel Serverless Function: /api/donde-comer
 * Obtiene en vivo el directorio oficial "¿Dónde comer?" de la Secretaría de Turismo
 * de Junín de los Andes (https://junindelosandes.tur.ar/informacion/donde-comer/)
 * a través de su API REST de WordPress (categoría padre 67: GASTRONOMÍA).
 */

const WP_BASE = 'https://junindelosandes.tur.ar/wp-json/wp/v2';
const GASTRONOMIA_PARENT_ID = 67;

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

function formatCategoryName(raw = '') {
  const clean = decodeHtmlEntities(raw).trim();
  if (!clean) return 'Gastronomía';
  return clean
    .toLowerCase()
    .split(/\s+/)
    .map((word, idx) => {
      if (idx > 0 && ['de', 'del', 'la', 'las', 'los', 'y'].includes(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function cleanPhone(raw = '') {
  const digits = String(raw).replace(/[^\d+]/g, '');
  if (!digits || digits.length < 6) return null;
  return digits;
}

function extractPlaceFromPost(post, catMap) {
  const html = post?.content?.rendered || '';
  const nombre = decodeHtmlEntities(post?.title?.rendered || '').trim();
  if (!nombre) return null;

  // Categorías específicas (excluyendo la padre 67 GASTRONOMÍA)
  const rubros = (Array.isArray(post.categories) ? post.categories : [])
    .filter(id => id !== GASTRONOMIA_PARENT_ID && catMap.has(id))
    .map(id => catMap.get(id));

  if (rubros.length === 0) {
    rubros.push('Gastronomía');
  }

  // Extraer bloques de texto de los widgets text-editor
  const textEditorChunks = [];
  const textEditorRegex = /elementor-widget-text-editor[\s\S]*?<div class="elementor-widget-container">([\s\S]*?)<\/div>\s*<\/div>/gi;
  let mText;
  while ((mText = textEditorRegex.exec(html)) !== null) {
    textEditorChunks.push(stripTags(mText[1]));
  }
  const plainText = textEditorChunks.length > 0 ? textEditorChunks.join('\n') : stripTags(html);

  // Nota de reserva previa
  const reservaPrevia = /reserva\s+previa/i.test(plainText);

  // Teléfono / Contacto
  let telefono = null;
  const mTel = plainText.match(/Contacto\s*:\s*([^\n]+)/i);
  if (mTel) {
    const rawVal = mTel[1].replace(/Dirección\s*:.*$/i, '').replace(/Correo.*$/i, '').trim();
    if (rawVal && rawVal !== '-' && rawVal !== '–') {
      telefono = cleanPhone(rawVal);
    }
  }

  // Dirección desde texto
  let direccion = null;
  const mDir = plainText.match(/Direcci[oó]n\s*:\s*([^\n]+)/i);
  if (mDir) {
    const rawDir = mDir[1]
      .replace(/Contacto\s*:.*$/i, '')
      .replace(/Correo.*$/i, '')
      .trim();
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
    } else if (/^https?:\/\//i.test(href) && !/junindelosandes\.tur\.ar|google\.com\/maps/i.test(href)) {
      if (!webUrl) webUrl = href;
    }
  }

  // Si no había teléfono en texto pero sí en el link de WhatsApp, extraerlo
  if (!telefono && whatsappUrl) {
    const mWaPhone = whatsappUrl.match(/phone=(\d{8,15})/i) || whatsappUrl.match(/wa\.me\/(\d{8,15})/i);
    if (mWaPhone) telefono = mWaPhone[1];
  }

  // Google Maps desde iframe de Elementor
  let googleMapsUrl = null;
  const mMapSrc = html.match(/<iframe[^>]*src=["'](https?:\/\/maps\.google\.com\/maps\?[^"']+)["'][^>]*>/i);
  if (mMapSrc) {
    const iframeUrl = decodeHtmlEntities(mMapSrc[1]);
    const mQuery = iframeUrl.match(/[?&]q=([^&]+)/i);
    if (mQuery) {
      const decodedQuery = decodeURIComponent(mQuery[1].replace(/\+/g, ' ')).trim();
      if (decodedQuery) {
        googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(decodedQuery)}`;
        // Fallback de dirección si el bloque de texto no tenía "Dirección:" (ej. Antu)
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
  if (/^-?\d{1,3}\.\d+\s*[,;\s]\s*-?\d{1,3}\.\d+/.test(cleaned)) return 'Junín de los Andes';
  if (/\d{1,3}°\s*\d{1,2}['′]/.test(cleaned)) return 'Junín de los Andes';
  if (/\b[A-Z0-9]{4,8}\+[A-Z0-9]{2,4}\b/i.test(cleaned)) return 'Junín de los Andes';
  if (/^(?:Q?8371\s*)?(?:Jun[ií]n\s+de\s+los\s+Andes)?(?:\s*,?\s*Neuqu[eé]n)?(?:\s*,?\s*Argentina)?$/i.test(cleaned)) {
    return 'Junín de los Andes';
  }
  return cleaned;
}

  if (!googleMapsUrl && direccion) {
    googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${direccion}, Junín de los Andes, Neuquén, Argentina`)}`;
  }

  return {
    id: String(post.id),
    nombre,
    rubros,
    rubroPrincipal: rubros[0],
    direccion: sanitizeAddressDisplay(direccion),
    telefono,
    whatsappUrl,
    instagramUrl,
    facebookUrl,
    webUrl,
    googleMapsUrl,
    reservaPrevia,
    fichaUrl: post.link || null
  };
}

async function fetchJson(url) {
  const resp = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'InfoJuninApp/1.0 (+https://app-vecina-junin.vercel.app)'
    },
    signal: AbortSignal.timeout(9000)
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
      fetchJson(`${WP_BASE}/categories?parent=${GASTRONOMIA_PARENT_ID}&per_page=50&_fields=id,name,slug,count`),
      fetchJson(`${WP_BASE}/posts?categories=${GASTRONOMIA_PARENT_ID}&per_page=100&_fields=id,title,link,categories,content`)
    ]);

    const catMap = new Map();
    for (const c of Array.isArray(categoriesRaw) ? categoriesRaw : []) {
      if (c && c.id && c.name) {
        catMap.set(c.id, formatCategoryName(c.name));
      }
    }

    const locales = (Array.isArray(postsRaw) ? postsRaw : [])
      .map(post => extractPlaceFromPost(post, catMap))
      .filter(Boolean)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-AR'));

    // Armar lista de rubros con locales reales (ordenados por cantidad desc)
    const rubroCounts = new Map();
    for (const loc of locales) {
      for (const r of loc.rubros) {
        rubroCounts.set(r, (rubroCounts.get(r) || 0) + 1);
      }
    }

    const rubros = Array.from(rubroCounts.entries())
      .map(([nombre, cantidad]) => ({ nombre, cantidad }))
      .sort((a, b) => b.cantidad - a.cantidad || a.nombre.localeCompare(b.nombre, 'es-AR'));

    res.statusCode = 200;
    res.end(JSON.stringify({
      ok: true,
      fuente: 'Turismo de Junín de los Andes (junindelosandes.tur.ar)',
      actualizado_en: new Date().toISOString(),
      total: locales.length,
      rubros,
      locales
    }));
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 502;
    res.end(JSON.stringify({
      ok: false,
      error: 'No se pudo cargar la guía gastronómica oficial de Turismo de Junín de los Andes.',
      detalle: err?.cause?.code || err?.message || 'Error desconocido'
    }));
  }
};
