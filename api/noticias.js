/**
 * Vercel Serverless Function: /api/noticias
 * Recolecta y unifica automáticamente las últimas noticias de Junín de los Andes
 * desde medios regionales, prensa local y Google News RSS, devolviendo siempre
 * las 10 publicaciones más recientes sin duplicados.
 */

const MAX_NOTICIAS = 10;

const RIONEGRO_TAG_URL = 'https://www.rionegro.com.ar/wp-json/wp/v2/posts?tags=147&per_page=10&_embed';
const JUNIN_GOB_URL = 'https://junindelosandes.gob.ar/noticias';
const MEJOR_INFORMADO_RSS = 'https://www.mejorinformado.com/rss/feed.html?r=1';
const GOOGLE_NEWS_RSS = 'https://news.google.com/rss/search?q=%22Jun%C3%ADn+de+los+Andes%22+when:14d&hl=es-419&gl=AR&ceid=AR:es-419';

function decodeEntities(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»');
}

function stripTags(html = '') {
  return decodeEntities(
    String(html)
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateText(text = '', maxLen = 175) {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).replace(/\s+\S*$/, '')}…`;
}

function normalizeTitleKey(title = '') {
  return String(title)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'junin', 'andes', 'neuquen', 'para', 'sobre', 'desde', 'hasta', 'como', 'entre',
  'este', 'esta', 'estos', 'estas', 'tendra', 'nuevo', 'nueva', 'nuevos', 'nuevas',
  'ciudad', 'local', 'provincia', 'tras', 'ante', 'bajo', 'hacia', 'todos', 'todas',
  'barrio', 'nehuen', 'centro', 'obra', 'obras'
]);

function areTitlesSimilar(a = '', b = '') {
  const ka = normalizeTitleKey(a);
  const kb = normalizeTitleKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const wordsA = new Set(ka.split(' ').filter(w => w.length > 3 && !STOPWORDS.has(w)));
  const wordsB = new Set(kb.split(' ').filter(w => w.length > 3 && !STOPWORDS.has(w)));
  if (wordsA.size < 2 || wordsB.size < 2) return false;
  let common = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) common += 1;
  }
  const minSize = Math.min(wordsA.size, wordsB.size);
  return (common >= 3 && common / minSize >= 0.5) || (common >= 2 && common / minSize >= 0.65);
}

async function fetchText(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; InfoJunin/1.0; +https://app-vecina-junin.vercel.app)',
        Accept: 'application/json, application/xml, text/xml, text/html, */*'
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRioNegro() {
  const raw = await fetchText(RIONEGRO_TAG_URL, 8000);
  const posts = JSON.parse(raw);
  if (!Array.isArray(posts)) return [];

  return posts.map(p => {
    const media = p?._embedded?.['wp:featuredmedia'];
    const imgObj = Array.isArray(media) ? media[0] : null;
    const imagen =
      imgObj?.media_details?.sizes?.medium_large?.source_url ||
      imgObj?.media_details?.sizes?.large?.source_url ||
      imgObj?.source_url ||
      null;

    const fechaIso = p.date_gmt ? `${p.date_gmt}Z` : (p.date || new Date().toISOString());
    return {
      id: `rn-${p.id}`,
      titulo: stripTags(p?.title?.rendered || ''),
      resumen: truncateText(stripTags(p?.excerpt?.rendered || ''), 175),
      fuente: 'Diario Río Negro',
      fecha: new Date(fechaIso).toISOString(),
      imagen,
      url: p.link || null,
      origen: 'auto'
    };
  }).filter(item => item.titulo && item.url);
}

async function fetchJuninGob() {
  const html = await fetchText(JUNIN_GOB_URL, 8000);
  const items = [];
  const seenHrefs = new Set();
  const regex = /<a[^>]+href="(\/noticias\/[0-9a-f-]{20,})"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;

  while ((m = regex.exec(html)) !== null && items.length < 6) {
    const href = m[1];
    if (seenHrefs.has(href)) continue;
    seenHrefs.add(href);

    const inner = m[2];
    const titleMatch = inner.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i);
    const pMatch = inner.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const imgMatch = inner.match(/src="([^"]+)"/i);

    const titulo = stripTags(titleMatch ? titleMatch[1] : '');
    if (!titulo || titulo.length < 10) continue;

    const resumen = truncateText(stripTags(pMatch ? pMatch[1] : ''), 170);
    let imagen = null;
    if (imgMatch) {
      const rawSrc = decodeEntities(imgMatch[1]);
      imagen = rawSrc.startsWith('http') ? rawSrc : `https://junindelosandes.gob.ar${rawSrc}`;
    }

    // Intentar extraer fecha YYYY-MM-DD si aparece en el nombre de la foto (ej. whatsapp-image-2026-12-22)
    let fecha = new Date(Date.now() - (items.length + 1) * 36 * 3600 * 1000).toISOString();
    if (imagen) {
      const dateMatch = imagen.match(/(202\d-\d{2}-\d{2})/);
      if (dateMatch) {
        const parsed = new Date(`${dateMatch[1]}T15:00:00Z`);
        if (!Number.isNaN(parsed.getTime())) {
          fecha = parsed.toISOString();
        }
      }
    }

    items.push({
      id: `muni-${href.split('/').pop()}`,
      titulo,
      resumen,
      fuente: 'Prensa Local',
      fecha,
      imagen,
      url: `https://junindelosandes.gob.ar${href}`,
      origen: 'auto'
    });
  }

  return items;
}

function parseRssItems(xmlText = '') {
  const results = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRegex.exec(xmlText)) !== null) {
    const block = m[1];
    const getTag = (tag) => {
      const tm = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return tm ? tm[1].trim() : '';
    };

    const titulo = stripTags(getTag('title'));
    const link = stripTags(getTag('link'));
    const pubDate = stripTags(getTag('pubDate'));
    const sourceTag = stripTags(getTag('source'));
    const descRaw = getTag('description');
    const resumen = truncateText(stripTags(descRaw), 175);

    let imagen = null;
    const encMatch = block.match(/<enclosure[^>]+url=["']([^"']+)["']/i);
    const mediaMatch = block.match(/<media:content[^>]+url=["']([^"']+)["']/i);
    const imgInDesc = decodeEntities(descRaw).match(/<img[^>]+src=["']([^"']+)["']/i);
    if (encMatch) imagen = decodeEntities(encMatch[1]);
    else if (mediaMatch) imagen = decodeEntities(mediaMatch[1]);
    else if (imgInDesc) imagen = decodeEntities(imgInDesc[1]);

    results.push({ titulo, link, pubDate, sourceTag, resumen, imagen });
  }
  return results;
}

async function fetchMejorInformado() {
  const xml = await fetchText(MEJOR_INFORMADO_RSS, 8000);
  const parsed = parseRssItems(xml);

  return parsed
    .filter(item => /jun[ií]n de los andes/i.test(`${item.titulo} ${item.resumen}`))
    .slice(0, 8)
    .map((item, idx) => {
      const d = item.pubDate ? new Date(item.pubDate) : new Date();
      return {
        id: `mi-${idx}-${d.getTime()}`,
        titulo: item.titulo,
        resumen: item.resumen,
        fuente: 'Mejor Informado',
        fecha: Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(),
        imagen: item.imagen,
        url: item.link || null,
        origen: 'auto'
      };
    })
    .filter(item => item.titulo && item.url);
}

async function fetchGoogleNews() {
  const xml = await fetchText(GOOGLE_NEWS_RSS, 8000);
  const parsed = parseRssItems(xml);

  return parsed
    .slice(0, 20)
    .map((item, idx) => {
      let titulo = item.titulo;
      let fuente = item.sourceTag || 'Noticias Regionales';
      if (fuente && titulo.endsWith(` - ${fuente}`)) {
        titulo = titulo.slice(0, -(` - ${fuente}`).length).trim();
      } else {
        const dashIdx = titulo.lastIndexOf(' - ');
        if (dashIdx > 25) {
          fuente = titulo.slice(dashIdx + 3).trim();
          titulo = titulo.slice(0, dashIdx).trim();
        }
      }

      const d = item.pubDate ? new Date(item.pubDate) : new Date();
      return {
        id: `gn-${idx}-${d.getTime()}`,
        titulo,
        resumen: '',
        fuente,
        fecha: Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(),
        imagen: null,
        url: item.link || null,
        origen: 'auto'
      };
    })
    .filter(item => item.titulo && item.url);
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=900');

  try {
    const results = await Promise.allSettled([
      fetchRioNegro(),
      fetchJuninGob(),
      fetchMejorInformado(),
      fetchGoogleNews()
    ]);

    const combined = [];
    for (const r of results) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        combined.push(...r.value);
      }
    }

    // Ordenar más recientes primero (priorizando ítems con foto ante empates de fecha)
    combined.sort((a, b) => {
      const ta = new Date(a.fecha).getTime() || 0;
      const tb = new Date(b.fecha).getTime() || 0;
      if (tb !== ta) return tb - ta;
      return (b.imagen ? 1 : 0) - (a.imagen ? 1 : 0);
    });

    // Deduplicar noticias similares conservando la que tenga foto/resumen más completo
    const unique = [];
    for (const item of combined) {
      const dupIdx = unique.findIndex(existing =>
        (item.url && existing.url === item.url) || areTitlesSimilar(existing.titulo, item.titulo)
      );
      if (dupIdx === -1) {
        unique.push(item);
      } else if (!unique[dupIdx].imagen && item.imagen) {
        unique[dupIdx] = {
          ...unique[dupIdx],
          imagen: item.imagen,
          resumen: unique[dupIdx].resumen || item.resumen
        };
      }
    }

    const noticias = unique.slice(0, MAX_NOTICIAS);

    return res.status(200).json({
      ok: true,
      updatedAt: new Date().toISOString(),
      total: noticias.length,
      noticias
    });
  } catch (err) {
    console.error('[API /noticias] Error:', err.message);
    return res.status(502).json({
      ok: false,
      error: 'No se pudieron obtener las noticias en este momento.',
      noticias: []
    });
  }
};
