/**
 * incidenciasService.js
 * Gestiona el envío anónimo de incidencias ciudadanas en Junín de los Andes:
 * - Compresión de imagen en el navegador (Canvas -> JPEG liviano)
 * - Envío anónimo a Supabase (`public.incidencias`) sin pedir datos personales
 * - Historial local anónimo en `localStorage` para que el vecino vea sus últimos reportes
 */
import { supabase } from '../api/supabaseClient.js';
import { storageService } from './storageService.js';

const LOCAL_HISTORY_KEY = 'incidencias_enviadas_v1';

export const INCIDENCIA_CATEGORIAS = [
  { id: 'Bache / Calle', icon: '🕳️', label: 'Bache / Calle' },
  { id: 'Alumbrado', icon: '💡', label: 'Alumbrado' },
  { id: 'Basura / Limpieza', icon: '🗑️', label: 'Basura / Limpieza' },
  { id: 'Agua / Cloacas', icon: '💧', label: 'Agua / Cloacas' },
  { id: 'Arbolado / Espacios verdes', icon: '🌳', label: 'Arbolado' },
  { id: 'Otro', icon: '⚠️', label: 'Otro' }
];

function generateTrackingCode() {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `JUN-${num}`;
}

/**
 * Comprime una foto sacada con la cámara o galería del celular a un JPEG liviano
 * (máx. 1024px de lado mayor, calidad 0.74) para envío rápido desde datos móviles.
 */
export function compressImageFile(file, maxDimension = 1024, quality = 0.74) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('El archivo seleccionado no es una imagen válida.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('No se pudo procesar la foto seleccionada.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({
          dataUrl,
          width,
          height,
          approxKB: Math.round((dataUrl.length * 3) / 4 / 1024)
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export const incidenciasService = {
  getLocalHistory() {
    const list = storageService.get(LOCAL_HISTORY_KEY, []);
    return Array.isArray(list) ? list : [];
  },

  saveToLocalHistory(item) {
    const current = this.getLocalHistory();
    // Guardar sin duplicar la imagen pesada completa en localStorage (solo resumen + thumbnail liviano)
    const next = [item, ...current].slice(0, 10);
    storageService.set(LOCAL_HISTORY_KEY, next);
    return next;
  },

  /**
   * Envía una incidencia anónima a Supabase (`public.incidencias`).
   * Si la tabla aún no está creada o no hay conexión, guarda un registro local y avisa claramente.
   */
  async submitIncidencia({ categoria = 'Otro', descripcion, fotoDataUrl, direccion = '', lat = null, lon = null }) {
    const codigo = generateTrackingCode();
    const createdAt = new Date().toISOString();

    const record = {
      codigo,
      categoria: String(categoria || 'Otro').trim(),
      descripcion: String(descripcion || '').trim(),
      foto_url: fotoDataUrl,
      direccion: direccion ? String(direccion).trim() : null,
      lat: Number.isFinite(lat) ? lat : null,
      lon: Number.isFinite(lon) ? lon : null,
      estado: 'Pendiente'
    };

    let syncedToServer = false;
    let serverError = null;

    try {
      if (!supabase) throw new Error('Sin conexión con el servidor.');
      const { error } = await supabase
        .from('incidencias')
        .insert([record]);

      if (error) throw error;
      syncedToServer = true;
    } catch (err) {
      console.warn('[IncidenciasService] Error enviando a Supabase:', err.message);
      serverError = err.message || 'Error de conexión';
    }

    const localSummary = {
      codigo,
      categoria: record.categoria,
      descripcion: record.descripcion,
      direccion: record.direccion,
      lat: record.lat,
      lon: record.lon,
      estado: syncedToServer ? 'Enviada' : 'Pendiente de sincronización',
      synced: syncedToServer,
      created_at: createdAt
    };

    this.saveToLocalHistory(localSummary);

    return {
      ok: syncedToServer,
      savedLocally: true,
      codigo,
      record: localSummary,
      error: serverError
    };
  }
};
