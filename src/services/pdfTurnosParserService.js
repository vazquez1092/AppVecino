/**
 * pdfTurnosParserService.js
 * Extractor y parser de cronogramas de turnos del Colegio Farmacéutico del Neuquén (colfaneuquen.org.ar).
 * Lee archivos PDF en el cliente usando pdfjs-dist, extrae fechas en español,
 * identifica la farmacia en mayúsculas, dirección y teléfono, y las vincula
 * con la tabla de farmacias de Supabase.
 */
import { localArgentinaToUTC } from './adminService.js';

const MESES_ES = {
  enero: '01', febrero: '02', marzo: '03', abril: '04',
  mayo: '05', junio: '06', julio: '07', agosto: '08',
  septiembre: '09', setiembre: '09', octubre: '10',
  noviembre: '11', diciembre: '12'
};

/**
 * Normaliza un texto para comparación flexible:
 * quita tildes, pasa a minúsculas, elimina el prefijo "farmacia" y espacios extras.
 */
export function normalizeFarmaciaName(name = '') {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bfarmacia\b/gi, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Lee todas las páginas de un File (.pdf) usando pdf.js (global pdfjsLib).
 * Devuelve el texto completo concatenado por líneas.
 */
export async function extractTextFromPDF(file) {
  if (!window.pdfjsLib) {
    throw new Error('La librería pdf.js no está cargada en el navegador.');
  }

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = '';

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    // Reconstruir líneas respetando saltos aproximados por coordenada Y o espacios
    let lastY = null;
    let pageText = '';
    for (const item of content.items) {
      if (lastY !== null && Math.abs(item.transform[5] - lastY) > 5) {
        pageText += '\n';
      } else if (pageText.length > 0 && !pageText.endsWith('\n') && !pageText.endsWith(' ')) {
        pageText += ' ';
      }
      pageText += item.str;
      lastY = item.transform[5];
    }
    fullText += pageText + '\n';
  }

  return fullText;
}

/**
 * Parsea el texto completo del PDF del Colegio Farmacéutico.
 * Detecta fechas como: "Martes, 24 de noviembre de 2026" o ", 21 de diciembre de 2026"
 * y extrae debajo el nombre de la farmacia (en mayúsculas), dirección y teléfono.
 */
export function parseTurnosPDF(textoCompleto) {
  const lines = textoCompleto
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  // Regex para fechas en español: opcional día de semana + coma, luego DD de MES de YYYY
  const fechaRegex = /(?:[a-záéíóúñ]+,\s*)?(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de\s+(\d{4})/i;
  const results = [];

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(fechaRegex);
    if (!match) continue;

    const dia = match[1].padStart(2, '0');
    const mesNombre = match[2].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const anio = match[3];
    const mes = MESES_ES[mesNombre];
    if (!mes) continue;

    const fechaStr = `${anio}-${mes}-${dia}`;

    // Buscar en las siguientes 1 a 3 líneas el bloque de farmacia
    // En el PDF oficial viene todo en una línea:
    // "DE LA CRUZ AVENIDA LOS PEHUENES 108 02972-491431 - 02944660914"
    // "JUNIN Juan Manuel de Rosas Nº 180 02972-402876 CEL"
    let farmaciaNombre = '';
    let direccion = '';
    let telefono = '';

    const knownNames = ['DE LA CRUZ', 'FARMACENTRO', 'SANTA JULIA', 'JUNIN', 'LANIN'];

    for (let j = i + 1; j <= Math.min(i + 3, lines.length - 1); j++) {
      const nextLine = lines[j];
      if (fechaRegex.test(nextLine)) break;

      // Extraer teléfono al final de la línea (ej: 02972-491431 - 02944660914, 02972-528203 CEL, 02972491792)
      const phoneMatch = nextLine.match(/(\b0?29\d{2,3}[-\s]?\d{5,8}(?:\s*-\s*0?29\d{2,3}[-\s]?\d{5,8})?(?:\s*CEL)?\s*)$/i);
      let lineWithoutPhone = nextLine;
      if (phoneMatch) {
        telefono = phoneMatch[1].trim();
        lineWithoutPhone = nextLine.slice(0, phoneMatch.index).trim();
      }

      // 1) Coincidencia con nombres conocidos en mayúsculas al inicio de la línea
      const matchedKnown = knownNames.find(k => lineWithoutPhone.toUpperCase().startsWith(k));
      if (matchedKnown) {
        farmaciaNombre = matchedKnown;
        direccion = lineWithoutPhone.slice(matchedKnown.length).trim();
        break;
      }

      // 2) Fallback genérico: palabras iniciales en MAYÚSCULAS seguidas de dirección en minúscula/mixta o números
      const genericMatch = lineWithoutPhone.match(/^([A-ZÁÉÍÓÚÑ]+(?:\s+[A-ZÁÉÍÓÚÑ]+){0,3})\s+(.+)$/);
      if (genericMatch) {
        farmaciaNombre = genericMatch[1].trim();
        direccion = genericMatch[2].trim();
        break;
      }

      if (!farmaciaNombre) {
        farmaciaNombre = lineWithoutPhone.trim();
        break;
      }
    }

    if (farmaciaNombre) {
      const fecha_inicio = localArgentinaToUTC(fechaStr, '08:30:00');
      const nextDay = new Date(`${fechaStr}T00:00:00-03:00`);
      nextDay.setDate(nextDay.getDate() + 1);
      const nextDateStr = nextDay.toISOString().slice(0, 10);
      const fecha_fin = localArgentinaToUTC(nextDateStr, '08:30:00');

      results.push({
        fechaStr,
        fecha_inicio,
        fecha_fin,
        nombrePDF: farmaciaNombre,
        direccionPDF: direccion,
        telefonoPDF: telefono
      });
    }
  }

  return results;
}

/**
 * Parsea texto rápido pegado por el admin con formato:
 * DD/MM - Nombre Farmacia  (o DD/MM/YYYY - Nombre Farmacia)
 */
export function parseTurnosTextoRapido(texto, anioDefault = new Date().getFullYear()) {
  const lines = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const results = [];
  const lineRegex = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*[-–:]\s*(.+)$/;

  for (const line of lines) {
    const m = line.match(lineRegex);
    if (!m) continue;

    const dia = m[1].padStart(2, '0');
    const mes = m[2].padStart(2, '0');
    let anio = m[3] ? m[3] : String(anioDefault);
    if (anio.length === 2) anio = `20${anio}`;

    const fechaStr = `${anio}-${mes}-${dia}`;
    const nombrePDF = m[4].trim();

    const fecha_inicio = localArgentinaToUTC(fechaStr, '08:30:00');
    const nextDay = new Date(`${fechaStr}T00:00:00-03:00`);
    nextDay.setDate(nextDay.getDate() + 1);
    const nextDateStr = nextDay.toISOString().slice(0, 10);
    const fecha_fin = localArgentinaToUTC(nextDateStr, '08:30:00');

    results.push({
      fechaStr,
      fecha_inicio,
      fecha_fin,
      nombrePDF,
      direccionPDF: '',
      telefonoPDF: ''
    });
  }

  return results;
}

/**
 * Vincula los turnos parseados con la lista de farmacias existentes en Supabase.
 * Devuelve cada turno enriquecido con: farmaciaMatch (objeto o null) y estado ('Vinculada' | 'Nueva a crear').
 */
export function matchTurnosConFarmacias(turnosParseados, farmaciasBD) {
  const normalizedMap = farmaciasBD.map(f => ({
    farmacia: f,
    norm: normalizeFarmaciaName(f.nombre)
  }));

  return turnosParseados.map(t => {
    const targetNorm = normalizeFarmaciaName(t.nombrePDF);
    const found = normalizedMap.find(
      item => item.norm === targetNorm || item.norm.includes(targetNorm) || targetNorm.includes(item.norm)
    );

    return {
      ...t,
      farmaciaMatch: found ? found.farmacia : null,
      estado: found ? 'Vinculada' : 'Nueva a crear'
    };
  });
}
