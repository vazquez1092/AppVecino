/**
 * Vercel Serverless Function: /api/noticias
 * Recolecta las últimas noticias reales de Junín de los Andes con foto verificada,
 * elimina toda mención de la fuente original y reescribe titular y texto en redacción
 * propia de InfoJunín (usando Gemini si GEMINI_API_KEY está configurada en Vercel,
 * o el motor editorial integrado en español argentino).
 * Devuelve siempre un máximo estricto de 10 noticias.
 */

const MAX_NOTICIAS = 10;

const RIONEGRO_TAG_URL = 'https://www.rionegro.com.ar/wp-json/wp/v2/posts?tags=147&per_page=12&_embed';
const JUNIN_GOB_URL = 'https://junindelosandes.gob.ar/noticias';
const REALIDAD_SM_URL = 'https://realidadsm.com/wp-json/wp/v2/posts?search=Jun%C3%ADn&orderby=date&order=desc&per_page=12&_embed';
const MEJOR_INFORMADO_RSS = 'https://www.mejorinformado.com/rss/feed.html?r=1';
const LMN_NEUQUEN_RSS = 'https://www.lmneuquen.com/rss/neuquen.xml';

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
  return decodeEntities(String(html).replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateText(text = '', maxLen = 195) {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).replace(/\s+\S*$/, '')}…`;
}

function capitalizeFirst(str = '') {
  const s = String(str || '').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function lowerFirstIfNotProper(str = '') {
  const s = String(str || '').trim();
  if (!s) return '';
  // Preservar siglas o nombres propios frecuentes al inicio
  if (/^(Jun[ií]n|Neuqu[eé]n|San\s+Mart[ií]n|Patagonia|Ruta|Parque|Biergarten|Universidad|Argentina|Navidad|Mamuil|Chimehu[ií]n|Lan[ií]n|Nehu[eé]n|Magistrales|Hospital|EPEN|EPAS|CEJLA|YPF)\b/.test(s)) {
    return s;
  }
  if (/^[A-ZÁÉÍÓÚÑ]{2,}\b/.test(s)) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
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

function detectCategory(text = '') {
  const t = normalizeTitleKey(text);
  if (/\b(vuelco|ruta\s*\d+|siniestro|accidente|choque|transito|colectivo|garita|transporte|asfalto)\b/.test(t)) {
    return 'Tránsito y Rutas';
  }
  if (/\b(laboratorio|hospital|salud|vacun|medicament|farmacia|medico|formulas|jarabe)\b/.test(t)) {
    return 'Salud';
  }
  if (/\b(veredas|entubamiento|infraestructura|obra|construccion|tasa vial|agua|energia|cloacas|pavimento|polideportivo)\b/.test(t)) {
    return 'Obras y Servicios';
  }
  if (/\b(turismo|turistica|verano|temporada|cerveza|biergarten|fiesta|visitantes|feria|festival|navidad|via christi)\b/.test(t)) {
    return 'Turismo y Cultura';
  }
  if (/\b(deport|kenpo|medallas|atletas|futbol|escuelas deportivas|torneo|maraton|carrera)\b/.test(t)) {
    return 'Deportes';
  }
  if (/\b(policia|fiscal|justicia|robo|incendio|bomberos|emergencia|alerta|fuego)\b/.test(t)) {
    return 'Seguridad';
  }
  return 'Actualidad Local';
}

function stripSourceMentions(text = '') {
  return String(text || '')
    .replace(/\b(Exclusivo\s+LMN|LM\s*Neuqu[eé]n|Diario\s+R[ií]o\s+Negro|R[ií]o\s+Negro|Realidad\s+Sanmartinense|Mejor\s+Informado|Minuto\s+Neuqu[eé]n|Noticias\s+de\s+Bariloche)\b[:\s-]*/gi, '')
    .replace(/\b(Mir[aá]\s+los\s+resultados|Enterate\s+ac[aá]|Le[eé]\s+la\s+nota\s+completa|Ver\s+m[aá]s\s+redes|M[aá]s\s+detalles\s+ac[aá])\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Reescritor editorial integrado en español argentino.
 * Transforma la estructura del titular y convierte primera persona / estilo de fuente
 * en redacción propia de InfoJunín en tercera persona, clara y fiel a los hechos.
 */
function rewriteHeadlineDeterministic(rawTitle = '') {
  let t = stripSourceMentions(rawTitle).replace(/\.+$/, '').trim();
  if (!t) return 'Novedades en Junín de los Andes';
  const originalNormalized = normalizeTitleKey(t);

  // 1. Quitar prefijo redundante "Junín de los Andes:"
  t = t.replace(/^Jun[ií]n de los Andes\s*:\s*/i, '');

  // 2. Transformar estilo institucional en primera persona -> redacción periodística en 3ra persona
  const leadTransforms = [
    [/^Trabajos para la instalaci[oó]n de\s+/i, 'Instalan '],
    [/^Seguimos fortaleciendo\s+/i, 'Refuerzan '],
    [/^Seguimos impulsando\s+/i, 'Impulsan '],
    [/^Seguimos trabajando en\s+/i, 'Avanzan tareas en '],
    [/^Seguimos sumando\s+/i, 'Suman '],
    [/^Compartimos la magia de la Navidad en\s+/i, 'Familias disfrutaron jornadas navideñas en '],
    [/^Compartimos\s+/i, 'Se vivió '],
    [/^Celebramos la muestra de fin de a[nñ]o de nuestras\s+/i, 'Se realizó el cierre anual de las '],
    [/^Celebramos\s+/i, 'Se celebró '],
    [/^Avanza la construcci[oó]n de\s+/i, 'Prosiguen las obras de '],
    [/^Avanzan las obras de\s+/i, 'Continúan los trabajos de '],
    [/^Impactante vuelco sobre\s+/i, 'Se registró un vuelco vehicular en '],
    [/^Una mujer herida por un vuelco sobre\s+/i, 'Una conductora resultó lesionada tras un vuelco en '],
    [/^Este s[aá]bado y domingo es\s+/i, 'Este fin de semana se lleva adelante '],
    [/^Habr[aá]\s+(.+?)\s+en\s+(.+)$/i, 'Música y espectáculos en vivo llegan a $2 con $1'],
    [/^La nueva garita del barrio\s+(.+?)\s+ya est[aá] en funcionamiento$/i, 'Quedó habilitada la nueva garita de colectivos en barrio $1']
  ];

  for (const [pattern, replacement] of leadTransforms) {
    if (pattern.test(t)) {
      t = t.replace(pattern, replacement);
      break;
    }
  }

  // 3. Reestructurar titulares con dos puntos ("Tema: detalle" -> "Detalle en Tema" / redacción inversa)
  const colonIdx = t.indexOf(':');
  if (colonIdx > 8 && colonIdx < t.length - 12 && !/^\d{1,2}:\d{2}/.test(t.slice(colonIdx - 2, colonIdx + 3))) {
    const left = t.slice(0, colonIdx).trim();
    const right = t.slice(colonIdx + 1).trim();
    const masDeMatch = left.match(/m[aá]s de\s+\d+\s+\S+/i);
    if (/^De\s+un\s+/i.test(left) && masDeMatch) {
      t = `${capitalizeFirst(right)} tras superar ${masDeMatch[0].replace(/^m[aá]s de\s+/i, 'las ')}`;
    } else if (/^De\s+un\s+/i.test(left)) {
      t = `${capitalizeFirst(right)} luego de pasar ${lowerFirstIfNotProper(left)}`;
    } else if (left.length <= 42) {
      t = `${capitalizeFirst(right)} — ${left}`;
    } else {
      t = `${capitalizeFirst(right)}: ${lowerFirstIfNotProper(left)}`;
    }
  }

  // 4. Ajustes léxicos suaves y naturales en español argentino
  const lexicalPairs = [
    [/\bnuestros barrios\b/gi, 'distintos barrios de la ciudad'],
    [/\bnuestra ciudad\b/gi, 'la localidad'],
    [/\bnuestra localidad\b/gi, 'la localidad'],
    [/\bnuestras\b/gi, 'las'],
    [/\bnuestros\b/gi, 'los'],
    [/\bcamino a una nueva etapa\b/gi, 'inicia una nueva etapa'],
    [/\bde cara a la temporada de verano\b/gi, 'ante la llegada del verano'],
    [/\bsobre la Ruta\b/gi, 'en la Ruta'],
    [/\bentre Jun[ií]n y San Mart[ií]n de los Andes\b/gi, 'en el tramo entre Junín y San Martín'],
    [/\bentre Jun[ií]n de los Andes y Piedra del [ÁA]guila\b/gi, 'en el corredor hacia Piedra del Águila'],
    [/\bpara atletas de Jun[ií]n\b/gi, 'lograron deportistas juninenses'],
    [/\bdel Sur Neuquino en Jun[ií]n de los Andes\b/gi, 'del sur neuquino en la localidad']
  ];

  for (const [rx, rep] of lexicalPairs) {
    t = t.replace(rx, rep);
  }

  t = capitalizeFirst(t.replace(/\s+/g, ' ').trim());

  // 5. Garantizar que nunca quede idéntico al titular original
  if (normalizeTitleKey(t) === originalNormalized) {
    if (!/jun[ií]n/i.test(t)) {
      t = `En Junín: ${lowerFirstIfNotProper(t)}`;
    } else {
      t = `Actualidad local: ${lowerFirstIfNotProper(t)}`;
    }
  }

  return truncateText(t, 125);
}

function rewriteParagraphDeterministic(rawText = '') {
  let p = stripSourceMentions(rawText);
  if (!p) return '';

  const replacements = [
    [/\bestamos realizando trabajos de\b/gi, 'se ejecutan tareas de'],
    [/\bestamos realizando\b/gi, 'se llevan adelante'],
    [/\bSeguimos apostando al\b/gi, 'La iniciativa promueve el'],
    [/\bSeguimos sumando infraestructura para brindar mayor comodidad a los usuarios del transporte urbano\b/gi, 'La incorporación suma mejor resguardo y comodidad para vecinos que utilizan el servicio de transporte urbano'],
    [/\bSeguimos sumando\b/gi, 'Se continúa incorporando'],
    [/\bSeguimos trabajando\b/gi, 'Continúan las tareas'],
    [/\bUn nuevo avance para quienes utilizan\b/gi, 'La obra aporta una mejora concreta para los usuarios de'],
    [/\bNuevas capacitaciones para brindar una mejor atenci[oó]n a quienes nos visitan\b/gi, 'Se dictaron instancias de formación orientadas a optimizar la recepción y orientación de visitantes'],
    [/\bDos jornadas de juegos, creatividad y alegr[ií]a para los m[aá]s peque[nñ]os\b/gi, 'Durante dos días se desarrollaron actividades recreativas y propuestas culturales pensadas para niños y familias'],
    [/\bM[aá]s infraestructura urbana y mayor accesibilidad, con mano de obra local\b/gi, 'Los trabajos amplían la red peatonal y la accesibilidad barrial con participación de trabajadores locales'],
    [/\bNaci[oó] para resolver una necesidad del [aá]rea rural y hoy abastece a toda la provincia\b/gi, 'El proyecto surgió para atender demandas de la zona rural y actualmente distribuye insumos en todo el territorio neuquino'],
    [/\bCon la licitaci[oó]n en marcha, tendr[aá] un edificio propio de\b/gi, 'Con el proceso licitatorio avanzado, contará con instalaciones propias de'],
    [/\by espera sumar nuevos profesionales formados en\b/gi, 'y prevé incorporar especialistas egresados de'],
    [/El siniestro vial se registr[oó]/gi, 'El incidente de tránsito ocurrió'],
    [/\bcerca del sector conocido como\b/gi, 'en inmediaciones del paraje'],
    [/\bFue en cercan[ií]as de\b/gi, 'El episodio tuvo lugar a la altura de'],
    [/\bLa conductora fue trasladada al hospital de\b/gi, 'Quien manejaba el vehículo recibió asistencia y fue derivada al centro de salud de'],
    [/\bYa se palpita la nueva edici[oó]n de\b/gi, 'Todo está preparado para una nueva edición de'],
    [/\bFaltan apenas unos pocos d[ií]as para la realizaci[oó]n de una nueva edici[oó]n de\b/gi, 'Se aproxima la realización de una nueva convocatoria de'],
    [/\bCuatro atletas de Jun[ií]n de los Andes integraron la Selecci[oó]n Argentina y ganaron\b/gi, 'Cuatro deportistas locales representaron al país en la competencia y cosecharon'],
    [/\bnuestra ciudad\b/gi, 'la localidad'],
    [/\bnuestra localidad\b/gi, 'la localidad'],
    [/\bnuestros barrios\b/gi, 'los barrios de la ciudad'],
    [/\ba quienes nos visitan\b/gi, 'a quienes visitan la localidad'],
    [/\bMuy pronto, los vecinos que utilizan el servicio de colectivos en este sector contar[aá]n con\b/gi, 'En breve, quienes utilizan el transporte urbano en la zona dispondrán de'],
    [/\bAl igual que las garitas instaladas recientemente en otros sectores de la localidad\b/gi, 'Al igual que los refugios colocados en otros puntos urbanos']
  ];

  for (const [rx, rep] of replacements) {
    p = p.replace(rx, rep);
  }

  p = p.replace(/\s+/g, ' ').trim();
  if (p && !/[.!?…]$/.test(p)) {
    p = `${p}.`;
  }
  return capitalizeFirst(p);
}

/**
 * Opcional: si el usuario configura GEMINI_API_KEY en Vercel (plan gratuito de Google AI Studio),
 * reescribe los 10 artículos en una sola llamada rápida con redacción periodística original.
 */
async function tryRewriteWithGemini(items) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || items.length === 0) return null;

  const payloadItems = items.map((it, idx) => ({
    idx,
    titulo: it.rawTitulo,
    texto: it.rawParrafos.join(' ').slice(0, 520)
  }));

  const prompt = [
    'Sos editor periodístico de InfoJunín (app vecinal de Junín de los Andes, Neuquén, Argentina).',
    'Reescribí cada noticia con palabras 100% propias en español argentino neutro y en tercera persona.',
    'Reglas estrictas:',
    '- NO menciones diarios, medios, periodistas ni fuentes externas.',
    '- NO copies frases literales del texto original.',
    '- Mantené intactos los datos concretos (lugares, rutas, cifras, fechas).',
    '- Para cada ítem devolvé: idx, titulo (máx 105 caracteres), resumen (1-2 oraciones, máx 185 caracteres), cuerpo (array de 2 párrafos breves informativos).',
    'Respondé SOLO con un JSON array válido sin markdown:',
    JSON.stringify(payloadItems)
  ].join('\n');

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.45,
            responseMimeType: 'application/json'
          }
        })
      }
    );
    clearTimeout(timer);
    if (!res.ok) return null;

    const json = await res.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) return null;

    const byIdx = new Map();
    for (const row of parsed) {
      if (typeof row?.idx === 'number' && row.titulo) {
        byIdx.set(row.idx, row);
      }
    }
    return byIdx;
  } catch (_) {
    return null;
  }
}

async function fetchText(url, timeoutMs = 7000) {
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
  const raw = await fetchText(RIONEGRO_TAG_URL, 7000);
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

    const rawTitulo = stripTags(p?.title?.rendered || '');
    const bajada = stripTags(p?.bajada || p?.excerpt?.rendered || '');
    const fechaIso = p.date_gmt ? `${p.date_gmt}Z` : (p.date || new Date().toISOString());

    return {
      id: `loc-rn-${p.id}`,
      rawTitulo,
      rawParrafos: bajada ? [bajada] : [],
      fecha: new Date(fechaIso).toISOString(),
      imagen,
      dedupeUrl: p.link || null,
      origen: 'auto'
    };
  }).filter(item => item.rawTitulo && item.imagen);
}

async function fetchJuninGobDetail(href) {
  try {
    const html = await fetchText(`https://junindelosandes.gob.ar${href}`, 4500);
    const matches = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)];
    const clean = matches
      .map(m => stripTags(m[1]))
      .filter(txt =>
        txt.length > 42 &&
        !/munijunin|oficina virtual|gesti[oó]n urbana|se abre en una pesta[nñ]a nueva|ver m[aá]s redes|canal de whatsapp/i.test(txt)
      );
    return clean.slice(0, 3);
  } catch (_) {
    return [];
  }
}

async function fetchJuninGob() {
  const html = await fetchText(JUNIN_GOB_URL, 7000);
  const draft = [];
  const seenHrefs = new Set();
  const regex = /<a[^>]+href="(\/noticias\/[0-9a-f-]{20,})"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;

  while ((m = regex.exec(html)) !== null && draft.length < 6) {
    const href = m[1];
    if (seenHrefs.has(href)) continue;
    seenHrefs.add(href);

    const inner = m[2];
    const titleMatch = inner.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i);
    const pMatch = inner.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const imgMatch = inner.match(/src="([^"]+)"/i);

    const rawTitulo = stripTags(titleMatch ? titleMatch[1] : '');
    if (!rawTitulo || rawTitulo.length < 10) continue;

    const lead = stripTags(pMatch ? pMatch[1] : '');
    let imagen = null;
    if (imgMatch) {
      const rawSrc = decodeEntities(imgMatch[1]);
      imagen = rawSrc.startsWith('http') ? rawSrc : `https://junindelosandes.gob.ar${rawSrc}`;
    }
    if (!imagen) continue;

    let fecha = new Date(Date.now() - (draft.length + 1) * 36 * 3600 * 1000).toISOString();
    const dateMatch = imagen.match(/(202\d-\d{2}-\d{2})/);
    if (dateMatch) {
      const parsed = new Date(`${dateMatch[1]}T15:00:00Z`);
      if (!Number.isNaN(parsed.getTime())) {
        fecha = parsed.toISOString();
      }
    }

    draft.push({
      id: `loc-jg-${href.split('/').pop()}`,
      href,
      rawTitulo,
      lead,
      fecha,
      imagen,
      dedupeUrl: `https://junindelosandes.gob.ar${href}`,
      origen: 'auto'
    });
  }

  // Enriquecer en paralelo los primeros 4 artículos locales con sus párrafos completos
  const enriched = await Promise.all(
    draft.map(async (item, idx) => {
      const extra = idx < 4 ? await fetchJuninGobDetail(item.href) : [];
      const rawParrafos = extra.length > 0 ? extra : (item.lead ? [item.lead] : []);
      return {
        id: item.id,
        rawTitulo: item.rawTitulo,
        rawParrafos,
        fecha: item.fecha,
        imagen: item.imagen,
        dedupeUrl: item.dedupeUrl,
        origen: 'auto'
      };
    })
  );

  return enriched;
}

async function fetchRealidadSM() {
  const raw = await fetchText(REALIDAD_SM_URL, 7000);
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

    const rawTitulo = stripTags(p?.title?.rendered || '');
    const excerpt = stripTags(p?.excerpt?.rendered || '');
    const contentHtml = p?.content?.rendered || '';
    const contentPs = [...contentHtml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map(m => stripTags(m[1]))
      .filter(txt => txt.length > 45)
      .slice(0, 3);

    const rawParrafos = contentPs.length > 0 ? contentPs : (excerpt ? [excerpt] : []);
    const fechaIso = p.date_gmt ? `${p.date_gmt}Z` : (p.date || new Date().toISOString());

    return {
      id: `loc-rsm-${p.id}`,
      rawTitulo,
      rawParrafos,
      fecha: new Date(fechaIso).toISOString(),
      imagen,
      dedupeUrl: p.link || null,
      origen: 'auto'
    };
  }).filter(item =>
    item.rawTitulo &&
    item.imagen &&
    /jun[ií]n/i.test(`${item.rawTitulo} ${item.rawParrafos.join(' ')}`)
  );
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

    const rawTitulo = stripTags(getTag('title'));
    const link = stripTags(getTag('link'));
    const pubDate = stripTags(getTag('pubDate'));
    const descRaw = getTag('description');
    const lead = stripTags(descRaw);

    let imagen = null;
    const encMatch = block.match(/<enclosure[^>]+url=["']([^"']+)["']/i);
    const mediaMatch = block.match(/<media:content[^>]+url=["']([^"']+)["']/i);
    const imgInDesc = decodeEntities(descRaw).match(/<img[^>]+src=["']([^"']+)["']/i);
    if (encMatch) imagen = decodeEntities(encMatch[1]);
    else if (mediaMatch) imagen = decodeEntities(mediaMatch[1]);
    else if (imgInDesc) imagen = decodeEntities(imgInDesc[1]);

    results.push({ rawTitulo, link, pubDate, lead, imagen });
  }
  return results;
}

async function fetchRssWithPhoto(url, prefix) {
  const xml = await fetchText(url, 7000);
  const parsed = parseRssItems(xml);

  return parsed
    .filter(item => item.imagen && /jun[ií]n de los andes/i.test(`${item.rawTitulo} ${item.lead}`))
    .slice(0, 6)
    .map((item, idx) => {
      const d = item.pubDate ? new Date(item.pubDate) : new Date();
      return {
        id: `loc-${prefix}-${idx}-${d.getTime()}`,
        rawTitulo: item.rawTitulo,
        rawParrafos: item.lead ? [item.lead] : [],
        fecha: Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(),
        imagen: item.imagen,
        dedupeUrl: item.link || null,
        origen: 'auto'
      };
    });
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  try {
    const results = await Promise.allSettled([
      fetchRioNegro(),
      fetchJuninGob(),
      fetchRealidadSM(),
      fetchRssWithPhoto(MEJOR_INFORMADO_RSS, 'mi'),
      fetchRssWithPhoto(LMN_NEUQUEN_RSS, 'lmn')
    ]);

    const combined = [];
    for (const r of results) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        combined.push(...r.value);
      }
    }

    // Ordenar más recientes primero (todas con foto verificada)
    combined.sort((a, b) => {
      const ta = new Date(a.fecha).getTime() || 0;
      const tb = new Date(b.fecha).getTime() || 0;
      return tb - ta;
    });

    // Deduplicar noticias similares conservando la versión con texto más completo
    const unique = [];
    for (const item of combined) {
      if (!item.imagen) continue;
      const dupIdx = unique.findIndex(existing =>
        (item.dedupeUrl && existing.dedupeUrl === item.dedupeUrl) ||
        areTitlesSimilar(existing.rawTitulo, item.rawTitulo)
      );
      if (dupIdx === -1) {
        unique.push(item);
      } else if (item.rawParrafos.length > unique[dupIdx].rawParrafos.length) {
        unique[dupIdx] = {
          ...unique[dupIdx],
          rawParrafos: item.rawParrafos
        };
      }
    }

    const latest10Raw = unique.slice(0, MAX_NOTICIAS);

    // Reescribir: usa Gemini si está configurado, o el reescritor editorial integrado
    const geminiMap = await tryRewriteWithGemini(latest10Raw);

    const noticias = latest10Raw.map((item, idx) => {
      const ai = geminiMap?.get(idx);
      const categoria = detectCategory(`${item.rawTitulo} ${item.rawParrafos.join(' ')}`);

      const titulo = ai?.titulo
        ? truncateText(stripSourceMentions(ai.titulo), 125)
        : rewriteHeadlineDeterministic(item.rawTitulo);

      let cuerpo = [];
      if (Array.isArray(ai?.cuerpo) && ai.cuerpo.length > 0) {
        cuerpo = ai.cuerpo.map(p => stripSourceMentions(p)).filter(Boolean);
      } else {
        cuerpo = item.rawParrafos
          .map(p => rewriteParagraphDeterministic(p))
          .filter(Boolean);
      }

      if (cuerpo.length === 0) {
        cuerpo = [
          `Novedad registrada en Junín de los Andes vinculada a ${categoria.toLowerCase()}. ${titulo}.`
        ];
      }

      const resumen = ai?.resumen
        ? truncateText(stripSourceMentions(ai.resumen), 195)
        : truncateText(cuerpo[0], 195);

      return {
        id: item.id,
        titulo,
        resumen,
        cuerpo,
        categoria,
        fecha: item.fecha,
        imagen: item.imagen,
        origen: 'auto'
      };
    });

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
