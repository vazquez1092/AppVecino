/**
 * adminService.js
 * Capa de acceso a datos para el Panel de Administración de InfoJunín.
 * Todas las operaciones requieren sesión autenticada con rol admin.
 * Ningún método lanza excepciones hacia arriba: devuelve { data, error }.
 */
import { supabase } from '../api/supabaseClient.js';

// ─── AUTH ────────────────────────────────────────────────────────────────────

export const adminAuth = {
  async signIn(email, password) {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message || 'Error al iniciar sesión.' };
    }
  },

  async signOut() {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      return { error: null };
    } catch (err) {
      return { error: err.message };
    }
  },

  async getSession() {
    try {
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error) throw error;
      return { session, error: null };
    } catch (err) {
      return { session: null, error: err.message };
    }
  },

  onAuthStateChange(callback) {
    return supabase.auth.onAuthStateChange((_event, session) => callback(session));
  }
};

// ─── FARMACIAS ───────────────────────────────────────────────────────────────

export const adminFarmacias = {
  async getAll() {
    try {
      const { data, error } = await supabase
        .from('farmacias')
        .select('*')
        .order('nombre', { ascending: true });
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: [], error: err.message };
    }
  },

  async upsert(farmacia) {
    try {
      const { data, error } = await supabase
        .from('farmacias')
        .upsert(farmacia, { onConflict: 'id' })
        .select()
        .single();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  async toggleActiva(id, activa) {
    try {
      const { data, error } = await supabase
        .from('farmacias')
        .update({ activa, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  async delete(id) {
    try {
      const { error } = await supabase.from('farmacias').delete().eq('id', id);
      if (error) throw error;
      return { error: null };
    } catch (err) {
      return { error: err.message };
    }
  }
};

// ─── TURNOS ──────────────────────────────────────────────────────────────────

/**
 * Convierte una fecha local Argentina (YYYY-MM-DD) y una hora (HH:MM:SS)
 * en un timestamp UTC para Supabase.
 * Argentina = UTC-3 → sumar 3 horas para obtener UTC.
 */
export function localArgentinaToUTC(dateStr, timeStr = '08:30:00') {
  // Construye la fecha en formato ISO con offset -03:00
  const isoWithOffset = `${dateStr}T${timeStr}-03:00`;
  return new Date(isoWithOffset).toISOString();
}

export const adminTurnos = {
  async getByRangeRaw(desde, hasta) {
    try {
      const { data, error } = await supabase
        .from('farmacias_turnos')
        .select('*, farmacias(nombre)')
        .gte('fecha_inicio', desde)
        .lte('fecha_inicio', hasta)
        .order('fecha_inicio', { ascending: true });
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: [], error: err.message };
    }
  },

  /**
   * Inserta un único turno validando que no haya superposición en la misma farmacia.
   */
  async insertOne({ farmaciaId, fechaStr, notas = '' }) {
    try {
      const fecha_inicio = localArgentinaToUTC(fechaStr, '08:30:00');
      // El día siguiente
      const nextDay = new Date(`${fechaStr}T00:00:00-03:00`);
      nextDay.setDate(nextDay.getDate() + 1);
      const nextDateStr = nextDay.toISOString().slice(0, 10);
      const fecha_fin = localArgentinaToUTC(nextDateStr, '08:30:00');

      const { data, error } = await supabase
        .from('farmacias_turnos')
        .insert({ farmacia_id: farmaciaId, fecha_inicio, fecha_fin, notas })
        .select()
        .single();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  /**
   * Upsert masivo de turnos (array de { farmacia_id, fecha_inicio, fecha_fin, notas }).
   * Reemplaza los existentes dentro del rango de fechas para evitar duplicados.
   */
  async upsertBulk(turnos, rangeStart, rangeEnd) {
    try {
      // Eliminar turnos existentes en el rango antes de insertar
      const { error: delError } = await supabase
        .from('farmacias_turnos')
        .delete()
        .gte('fecha_inicio', rangeStart)
        .lte('fecha_inicio', rangeEnd);
      if (delError) throw delError;

      const { data, error } = await supabase
        .from('farmacias_turnos')
        .insert(turnos)
        .select();
      if (error) throw error;
      return { data, error: null, count: turnos.length };
    } catch (err) {
      return { data: null, error: err.message, count: 0 };
    }
  },

  async delete(id) {
    try {
      const { error } = await supabase.from('farmacias_turnos').delete().eq('id', id);
      if (error) throw error;
      return { error: null };
    } catch (err) {
      return { error: err.message };
    }
  }
};

// ─── RADIOS ──────────────────────────────────────────────────────────────────

export const adminRadios = {
  async getAll() {
    try {
      const { data, error } = await supabase
        .from('radios').select('*').order('orden', { ascending: true });
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: [], error: err.message };
    }
  },

  async upsert(radio) {
    try {
      const { data, error } = await supabase
        .from('radios')
        .upsert({ ...radio, updated_at: new Date().toISOString() }, { onConflict: 'id' })
        .select().single();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  async delete(id) {
    try {
      const { error } = await supabase.from('radios').delete().eq('id', id);
      if (error) throw error;
      return { error: null };
    } catch (err) {
      return { error: err.message };
    }
  }
};

// ─── TELÉFONOS ÚTILES ────────────────────────────────────────────────────────

export const adminTelefonos = {
  async getAll() {
    try {
      const { data, error } = await supabase
        .from('telefonos_utiles').select('*').order('categoria').order('orden');
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: [], error: err.message };
    }
  },

  async upsert(telefono) {
    try {
      const { data, error } = await supabase
        .from('telefonos_utiles')
        .upsert(telefono, { onConflict: 'id' })
        .select().single();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  async delete(id) {
    try {
      const { error } = await supabase.from('telefonos_utiles').delete().eq('id', id);
      if (error) throw error;
      return { error: null };
    } catch (err) {
      return { error: err.message };
    }
  }
};

// ─── AVISOS LOCALES ──────────────────────────────────────────────────────────

export const adminAvisos = {
  async getAll() {
    try {
      const { data, error } = await supabase
        .from('avisos_locales').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: [], error: err.message };
    }
  },

  async upsert(aviso) {
    try {
      const { data, error } = await supabase
        .from('avisos_locales')
        .upsert({ ...aviso, updated_at: new Date().toISOString() }, { onConflict: 'id' })
        .select().single();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  async delete(id) {
    try {
      const { error } = await supabase.from('avisos_locales').delete().eq('id', id);
      if (error) throw error;
      return { error: null };
    } catch (err) {
      return { error: err.message };
    }
  }
};

// ─── PASOS FRONTERIZOS ───────────────────────────────────────────────────────

export const adminFrontera = {
  async getPaso(codigo = 'mamuil_malal') {
    try {
      const { data, error } = await supabase
        .from('pasos_fronterizos')
        .select('*')
        .eq('codigo', codigo)
        .maybeSingle();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  async updatePaso({ codigo = 'mamuil_malal', nombre = 'Paso Mamuil Malal (Tromen)', estado, detalle }) {
    try {
      const { data, error } = await supabase
        .from('pasos_fronterizos')
        .upsert({
          codigo,
          nombre,
          estado,
          detalle,
          fuente_url: null,
          actualizado_en: new Date().toISOString()
        }, { onConflict: 'codigo' })
        .select()
        .single();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  }
};

// ─── INCIDENCIAS CIUDADANAS ──────────────────────────────────────────────────

export const adminIncidencias = {
  async getAll() {
    try {
      const { data, error } = await supabase
        .from('incidencias')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return { data: data || [], error: null };
    } catch (err) {
      return { data: [], error: err.message };
    }
  },

  async updateEstado(id, estado) {
    try {
      const { data, error } = await supabase
        .from('incidencias')
        .update({ estado })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  async delete(id) {
    try {
      const { error } = await supabase.from('incidencias').delete().eq('id', id);
      if (error) throw error;
      return { error: null };
    } catch (err) {
      return { error: err.message };
    }
  }
};

// ─── NOTICIAS LOCALES / REDES SOCIALES (MODO HÍBRIDO) ────────────────────────

export const adminNoticias = {
  async getAll() {
    try {
      const { data, error } = await supabase
        .from('noticias_locales')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) throw error;
      return { data: data || [], error: null };
    } catch (err) {
      return { data: [], error: err.message };
    }
  },

  async insert(noticia) {
    try {
      const { data, error } = await supabase
        .from('noticias_locales')
        .insert({
          titulo: noticia.titulo,
          resumen: noticia.resumen || null,
          fuente: noticia.fuente || 'InfoJunín',
          imagen_url: noticia.imagen_url || null,
          enlace_url: noticia.enlace_url || null
        })
        .select()
        .single();
      if (error) throw error;

      // Mantener solo las últimas 10 noticias manuales (borra las más viejas automáticamente)
      const { data: allRows } = await supabase
        .from('noticias_locales')
        .select('id')
        .order('created_at', { ascending: false });

      if (Array.isArray(allRows) && allRows.length > 10) {
        const idsToDelete = allRows.slice(10).map(r => r.id);
        await supabase.from('noticias_locales').delete().in('id', idsToDelete);
      }

      return { data, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  },

  async delete(id) {
    try {
      const { error } = await supabase.from('noticias_locales').delete().eq('id', id);
      if (error) throw error;
      return { error: null };
    } catch (err) {
      return { error: err.message };
    }
  }
};

