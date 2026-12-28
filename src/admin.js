/**
 * admin.js
 * Controlador de interfaz para el Panel de Administración de InfoJunín.
 * Toda la lógica de datos delega en adminService.js y pdfTurnosParserService.js.
 */
import {
  adminAuth,
  adminFarmacias,
  adminTurnos,
  adminRadios,
  adminTelefonos,
  adminAvisos,
  adminFrontera,
  adminIncidencias,
  adminNoticias
} from './services/adminService.js';

import {
  extractTextFromPDF,
  parseTurnosPDF,
  parseTurnosTextoRapido,
  matchTurnosConFarmacias
} from './services/pdfTurnosParserService.js';

// Estado en memoria del panel
let farmaciasList = [];
let radiosList = [];
let telefonosList = [];
let avisosList = [];
let incidenciasList = [];
let noticiasList = [];
let pendingTurnosPreview = [];

// ─── INICIALIZACIÓN Y AUTH ───────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  initTabs();
  initAuthUI();
  initForms();

  const { session } = await adminAuth.getSession();
  handleSession(session);

  adminAuth.onAuthStateChange((newSession) => {
    handleSession(newSession);
  });
});

function handleSession(session) {
  const loginView = document.getElementById('login-view');
  const adminView = document.getElementById('admin-view');
  const emailLabel = document.getElementById('admin-user-email');

  if (session && session.user) {
    loginView.style.display = 'none';
    adminView.style.display = 'block';
    emailLabel.textContent = session.user.email;
    loadAllAdminData();
  } else {
    loginView.style.display = 'flex';
    adminView.style.display = 'none';
  }
}

function initAuthUI() {
  const loginForm = document.getElementById('login-form');
  const loginError = document.getElementById('login-error');
  const btnLogout = document.getElementById('btn-logout');

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.remove('show');
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    const { error } = await adminAuth.signIn(email, password);
    if (error) {
      loginError.textContent = `❌ ${error}`;
      loginError.classList.add('show');
    }
  });

  btnLogout.addEventListener('click', async () => {
    await adminAuth.signOut();
  });
}

// ─── TABS Y FEEDBACK GLOBAL ──────────────────────────────────────────────────

function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
    });
  });
}

function showToast(message, type = 'success') {
  const el = document.getElementById('global-toast');
  el.textContent = message;
  el.className = `toast-msg show ${type}`;
  setTimeout(() => el.classList.remove('show'), 4500);
}

// ─── CARGA INICIAL DE DATOS ──────────────────────────────────────────────────

async function loadAllAdminData() {
  await Promise.all([
    refreshFarmacias(),
    refreshRadios(),
    refreshTelefonos(),
    refreshAvisos(),
    refreshPasoFronterizo(),
    refreshIncidencias(),
    refreshNoticias()
  ]);
}

async function refreshPasoFronterizo() {
  const { data } = await adminFrontera.getPaso('mamuil_malal');
  if (!data) return;
  const selectEstado = document.getElementById('paso-estado');
  const estadoRaw = (data.estado || '').trim();
  const opcionesValidas = Array.from(selectEstado.options).map(o => o.value);
  if (opcionesValidas.includes(estadoRaw)) {
    selectEstado.value = estadoRaw;
  } else if (estadoRaw.toLowerCase().includes('cerrado') || estadoRaw.toLowerCase().includes('inhabilitado')) {
    selectEstado.value = 'Cerrado';
  } else if (estadoRaw.toLowerCase().includes('habilitado')) {
    selectEstado.value = 'Habilitado';
  } else {
    selectEstado.value = 'Transitable con precaución';
  }
  document.getElementById('paso-detalle').value = data.detalle || '';
}

// ─── FARMACIAS ───────────────────────────────────────────────────────────────

async function refreshFarmacias() {
  const { data, error } = await adminFarmacias.getAll();
  if (error) return showToast(`Error cargando farmacias: ${error}`, 'error');
  farmaciasList = data || [];

  // Actualizar selector de carga individual de turnos
  const select = document.getElementById('turno-farmacia-select');
  select.innerHTML = farmaciasList
    .filter(f => f.activa)
    .map(f => `<option value="${f.id}">${f.nombre}</option>`)
    .join('');

  // Renderizar tabla
  const tbody = document.getElementById('tbody-farmacias');
  tbody.innerHTML = farmaciasList.map(f => `
    <tr>
      <td><strong>${f.nombre}</strong></td>
      <td>${f.direccion}</td>
      <td>${f.telefono || '-'}</td>
      <td><span class="badge ${f.activa ? 'badge-green' : 'badge-red'}">${f.activa ? 'Activa' : 'Inactiva'}</span></td>
      <td style="display:flex; gap:6px;">
        <button class="btn btn-secondary btn-sm" onclick="window.editFarmacia('${f.id}')">Editar</button>
        <button class="btn btn-danger btn-sm" onclick="window.toggleFarmacia('${f.id}', ${!f.activa})">${f.activa ? 'Desactivar' : 'Activar'}</button>
      </td>
    </tr>
  `).join('');
}

window.editFarmacia = (id) => {
  const f = farmaciasList.find(x => x.id === id);
  if (!f) return;
  document.getElementById('farmacia-id').value = f.id;
  document.getElementById('farmacia-nombre').value = f.nombre;
  document.getElementById('farmacia-direccion').value = f.direccion;
  document.getElementById('farmacia-telefono').value = f.telefono || '';
  document.getElementById('farmacia-whatsapp').value = f.whatsapp || '';
  document.getElementById('farmacia-maps').value = f.google_maps_url || '';
  document.getElementById('farmacia-activa').value = String(f.activa);
  document.getElementById('farmacia-form-title').textContent = `✏️ Editando: ${f.nombre}`;
  document.getElementById('btn-cancel-farmacia').style.display = 'inline-flex';
};

window.toggleFarmacia = async (id, newState) => {
  const { error } = await adminFarmacias.toggleActiva(id, newState);
  if (error) return showToast(`Error: ${error}`, 'error');
  showToast('Estado de farmacia actualizado.');
  refreshFarmacias();
};

// ─── TURNOS (INDIVIDUAL, TEXTO Y PDF) ────────────────────────────────────────

function renderTurnosPreview(matched) {
  pendingTurnosPreview = matched;
  const card = document.getElementById('turnos-preview-card');
  const tbody = document.getElementById('turnos-preview-tbody');
  document.getElementById('preview-count').textContent = matched.length;

  if (matched.length === 0) {
    card.style.display = 'none';
    return showToast('No se detectaron turnos válidos en el archivo o texto.', 'error');
  }

  card.style.display = 'block';
  tbody.innerHTML = matched.map(t => `
    <tr>
      <td><strong>${t.fechaStr}</strong></td>
      <td>${t.nombrePDF}${t.direccionPDF ? `<br><small style="color:var(--muted)">${t.direccionPDF}</small>` : ''}</td>
      <td>
        <span class="badge ${t.estado === 'Vinculada' ? 'badge-green' : 'badge-amber'}">
          ${t.estado === 'Vinculada' ? `✓ ${t.farmaciaMatch.nombre}` : '+ Nueva a crear'}
        </span>
      </td>
      <td><small>08:30 → 08:30 (+1d)</small></td>
    </tr>
  `).join('');
}

// ─── RADIOS ──────────────────────────────────────────────────────────────────

async function refreshRadios() {
  const { data, error } = await adminRadios.getAll();
  if (error) return showToast(`Error cargando radios: ${error}`, 'error');
  radiosList = data || [];

  document.getElementById('tbody-radios').innerHTML = radiosList.map(r => `
    <tr>
      <td>${r.orden}</td>
      <td><strong>${r.nombre}</strong></td>
      <td>${r.frecuencia}</td>
      <td><span class="badge ${r.activa ? 'badge-green' : 'badge-red'}">${r.activa ? 'Activa' : 'Inactiva'}</span></td>
      <td style="display:flex; gap:6px;">
        <button class="btn btn-secondary btn-sm" onclick="window.editRadio('${r.id}')">Editar</button>
        <button class="btn btn-danger btn-sm" onclick="window.deleteRadio('${r.id}')">Eliminar</button>
      </td>
    </tr>
  `).join('');
}

window.editRadio = (id) => {
  const r = radiosList.find(x => x.id === id);
  if (!r) return;
  document.getElementById('radio-id').value = r.id;
  document.getElementById('radio-nombre').value = r.nombre;
  document.getElementById('radio-frecuencia').value = r.frecuencia;
  document.getElementById('radio-stream').value = r.stream_url;
  document.getElementById('radio-orden').value = r.orden ?? 1;
  document.getElementById('radio-activa').value = String(r.activa);
  document.getElementById('radio-form-title').textContent = `✏️ Editando: ${r.nombre}`;
  document.getElementById('btn-cancel-radio').style.display = 'inline-flex';
};

window.deleteRadio = async (id) => {
  if (!confirm('¿Eliminar esta radio?')) return;
  const { error } = await adminRadios.delete(id);
  if (error) return showToast(`Error: ${error}`, 'error');
  showToast('Radio eliminada.');
  refreshRadios();
};

// ─── TELÉFONOS ───────────────────────────────────────────────────────────────

async function refreshTelefonos() {
  const { data, error } = await adminTelefonos.getAll();
  if (error) return showToast(`Error cargando teléfonos: ${error}`, 'error');
  telefonosList = data || [];

  document.getElementById('tbody-telefonos').innerHTML = telefonosList.map(t => `
    <tr>
      <td><span class="badge badge-green">${t.categoria}</span></td>
      <td><strong>${t.nombre}</strong></td>
      <td>${t.telefono_corto || t.telefono_largo || '-'}</td>
      <td style="display:flex; gap:6px;">
        <button class="btn btn-secondary btn-sm" onclick="window.editTelefono('${t.id}')">Editar</button>
        <button class="btn btn-danger btn-sm" onclick="window.deleteTelefono('${t.id}')">Eliminar</button>
      </td>
    </tr>
  `).join('');
}

window.editTelefono = (id) => {
  const t = telefonosList.find(x => x.id === id);
  if (!t) return;
  document.getElementById('telefono-id').value = t.id;
  document.getElementById('telefono-categoria').value = t.categoria;
  document.getElementById('telefono-nombre').value = t.nombre;
  document.getElementById('telefono-corto').value = t.telefono_corto || '';
  document.getElementById('telefono-largo').value = t.telefono_largo || '';
  document.getElementById('telefono-desc').value = t.descripcion || '';
  document.getElementById('telefono-orden').value = t.orden ?? 1;
  document.getElementById('telefono-form-title').textContent = `✏️ Editando: ${t.nombre}`;
  document.getElementById('btn-cancel-telefono').style.display = 'inline-flex';
};

window.deleteTelefono = async (id) => {
  if (!confirm('¿Eliminar este teléfono?')) return;
  const { error } = await adminTelefonos.delete(id);
  if (error) return showToast(`Error: ${error}`, 'error');
  showToast('Teléfono eliminado.');
  refreshTelefonos();
};

// ─── AVISOS ──────────────────────────────────────────────────────────────────

async function refreshAvisos() {
  const { data, error } = await adminAvisos.getAll();
  if (error) return showToast(`Error cargando avisos: ${error}`, 'error');
  avisosList = data || [];

  document.getElementById('tbody-avisos').innerHTML = avisosList.map(a => `
    <tr>
      <td><strong>${a.tipo}</strong></td>
      <td>${a.titulo}</td>
      <td><span class="badge ${a.activo ? 'badge-green' : 'badge-red'}">${a.activo ? 'Activo' : 'Inactivo'}</span></td>
      <td style="display:flex; gap:6px;">
        <button class="btn btn-secondary btn-sm" onclick="window.editAviso('${a.id}')">Editar</button>
        <button class="btn btn-danger btn-sm" onclick="window.deleteAviso('${a.id}')">Eliminar</button>
      </td>
    </tr>
  `).join('');
}

window.editAviso = (id) => {
  const a = avisosList.find(x => x.id === id);
  if (!a) return;
  document.getElementById('aviso-id').value = a.id;
  document.getElementById('aviso-titulo').value = a.titulo;
  document.getElementById('aviso-tipo').value = a.tipo;
  document.getElementById('aviso-contenido').value = a.contenido;
  document.getElementById('aviso-expiracion').value = a.fecha_expiracion ? a.fecha_expiracion.slice(0, 10) : '';
  document.getElementById('aviso-activo').value = String(a.activo);
  document.getElementById('aviso-form-title').textContent = `✏️ Editando aviso`;
  document.getElementById('btn-cancel-aviso').style.display = 'inline-flex';
};

window.deleteAviso = async (id) => {
  if (!confirm('¿Eliminar este aviso?')) return;
  const { error } = await adminAvisos.delete(id);
  if (error) return showToast(`Error: ${error}`, 'error');
  showToast('Aviso eliminado.');
  refreshAvisos();
};

// ─── LISTENERS DE FORMULARIOS ────────────────────────────────────────────────

function initForms() {
  // 1. Procesar PDF
  document.getElementById('btn-parse-pdf').addEventListener('click', async () => {
    const fileInput = document.getElementById('pdf-file-input');
    const file = fileInput.files?.[0];
    if (!file) return showToast('Seleccioná un archivo PDF primero.', 'error');

    try {
      showToast('Leyendo páginas del PDF...', 'info');
      const fullText = await extractTextFromPDF(file);
      const parsed = parseTurnosPDF(fullText);
      const matched = matchTurnosConFarmacias(parsed, farmaciasList);
      renderTurnosPreview(matched);
    } catch (err) {
      showToast(`Error leyendo PDF: ${err.message}`, 'error');
    }
  });

  // 2. Procesar Texto Rápido
  document.getElementById('btn-parse-text').addEventListener('click', () => {
    const raw = document.getElementById('bulk-text-input').value.trim();
    if (!raw) return showToast('Pegá la lista de turnos primero.', 'error');
    const parsed = parseTurnosTextoRapido(raw);
    const matched = matchTurnosConFarmacias(parsed, farmaciasList);
    renderTurnosPreview(matched);
  });

  // 3. Confirmar guardado masivo (creando farmacias nuevas si hace falta)
  document.getElementById('btn-confirm-bulk-turnos').addEventListener('click', async () => {
    if (pendingTurnosPreview.length === 0) return;

    try {
      showToast('Guardando turnos en Supabase...', 'info');
      const createdCache = new Map();
      const toInsert = [];

      for (const item of pendingTurnosPreview) {
        let farmaciaId = item.farmaciaMatch?.id;

        if (!farmaciaId) {
          const key = item.nombrePDF.toUpperCase();
          if (createdCache.has(key)) {
            farmaciaId = createdCache.get(key);
          } else {
            const { data: nueva, error } = await adminFarmacias.upsert({
              nombre: `Farmacia ${item.nombrePDF}`,
              direccion: item.direccionPDF || 'Junín de los Andes',
              telefono: item.telefonoPDF || null,
              activa: true
            });
            if (error) throw new Error(`No se pudo crear ${item.nombrePDF}: ${error}`);
            farmaciaId = nueva.id;
            createdCache.set(key, farmaciaId);
          }
        }

        toInsert.push({
          farmacia_id: farmaciaId,
          fecha_inicio: item.fecha_inicio,
          fecha_fin: item.fecha_fin,
          notas: 'Importado desde cronograma oficial'
        });
      }

      const fechasOrdenadas = toInsert.map(t => t.fecha_inicio).sort();
      const rangeStart = fechasOrdenadas[0];
      const rangeEnd = fechasOrdenadas[fechasOrdenadas.length - 1];

      const { error, count } = await adminTurnos.upsertBulk(toInsert, rangeStart, rangeEnd);
      if (error) throw new Error(error);

      showToast(`✅ ${count} turnos guardados correctamente en Supabase.`);
      document.getElementById('turnos-preview-card').style.display = 'none';
      pendingTurnosPreview = [];
      refreshFarmacias();
    } catch (err) {
      showToast(`❌ Error guardando turnos: ${err.message}`, 'error');
    }
  });

  // 4. Turno Individual
  document.getElementById('form-turno-individual').addEventListener('submit', async (e) => {
    e.preventDefault();
    const farmaciaId = document.getElementById('turno-farmacia-select').value;
    const fechaStr = document.getElementById('turno-fecha-input').value;
    const notas = document.getElementById('turno-notas-input').value.trim();

    const { error } = await adminTurnos.insertOne({ farmaciaId, fechaStr, notas });
    if (error) return showToast(`❌ Error: ${error}`, 'error');
    showToast('✅ Turno individual guardado (08:30 a 08:30).');
    e.target.reset();
  });

  // 5. Farmacia CRUD
  document.getElementById('form-farmacia').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('farmacia-id').value;
    const payload = {
      ...(id ? { id } : {}),
      nombre: document.getElementById('farmacia-nombre').value.trim(),
      direccion: document.getElementById('farmacia-direccion').value.trim(),
      telefono: document.getElementById('farmacia-telefono').value.trim() || null,
      whatsapp: document.getElementById('farmacia-whatsapp').value.trim() || null,
      google_maps_url: document.getElementById('farmacia-maps').value.trim() || null,
      activa: document.getElementById('farmacia-activa').value === 'true'
    };
    const { error } = await adminFarmacias.upsert(payload);
    if (error) return showToast(`❌ Error: ${error}`, 'error');
    showToast('✅ Farmacia guardada.');
    e.target.reset();
    document.getElementById('farmacia-id').value = '';
    document.getElementById('farmacia-form-title').textContent = '➕ Nueva Farmacia';
    document.getElementById('btn-cancel-farmacia').style.display = 'none';
    refreshFarmacias();
  });

  document.getElementById('btn-cancel-farmacia').addEventListener('click', () => {
    document.getElementById('form-farmacia').reset();
    document.getElementById('farmacia-id').value = '';
    document.getElementById('farmacia-form-title').textContent = '➕ Nueva Farmacia';
    document.getElementById('btn-cancel-farmacia').style.display = 'none';
  });

  // 6. Radio CRUD
  document.getElementById('form-radio').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('radio-id').value;
    const payload = {
      ...(id ? { id } : {}),
      nombre: document.getElementById('radio-nombre').value.trim(),
      frecuencia: document.getElementById('radio-frecuencia').value.trim(),
      stream_url: document.getElementById('radio-stream').value.trim(),
      orden: parseInt(document.getElementById('radio-orden').value, 10) || 1,
      activa: document.getElementById('radio-activa').value === 'true'
    };
    const { error } = await adminRadios.upsert(payload);
    if (error) return showToast(`❌ Error: ${error}`, 'error');
    showToast('✅ Radio guardada.');
    e.target.reset();
    document.getElementById('radio-id').value = '';
    document.getElementById('radio-form-title').textContent = '➕ Nueva Radio';
    document.getElementById('btn-cancel-radio').style.display = 'none';
    refreshRadios();
  });

  document.getElementById('btn-cancel-radio').addEventListener('click', () => {
    document.getElementById('form-radio').reset();
    document.getElementById('radio-id').value = '';
    document.getElementById('radio-form-title').textContent = '➕ Nueva Radio';
    document.getElementById('btn-cancel-radio').style.display = 'none';
  });

  // 7. Teléfono CRUD
  document.getElementById('form-telefono').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('telefono-id').value;
    const payload = {
      ...(id ? { id } : {}),
      categoria: document.getElementById('telefono-categoria').value,
      nombre: document.getElementById('telefono-nombre').value.trim(),
      telefono_corto: document.getElementById('telefono-corto').value.trim() || null,
      telefono_largo: document.getElementById('telefono-largo').value.trim() || null,
      descripcion: document.getElementById('telefono-desc').value.trim() || null,
      orden: parseInt(document.getElementById('telefono-orden').value, 10) || 1
    };
    const { error } = await adminTelefonos.upsert(payload);
    if (error) return showToast(`❌ Error: ${error}`, 'error');
    showToast('✅ Teléfono guardado.');
    e.target.reset();
    document.getElementById('telefono-id').value = '';
    document.getElementById('telefono-form-title').textContent = '➕ Nuevo Teléfono Útil';
    document.getElementById('btn-cancel-telefono').style.display = 'none';
    refreshTelefonos();
  });

  document.getElementById('btn-cancel-telefono').addEventListener('click', () => {
    document.getElementById('form-telefono').reset();
    document.getElementById('telefono-id').value = '';
    document.getElementById('telefono-form-title').textContent = '➕ Nuevo Teléfono Útil';
    document.getElementById('btn-cancel-telefono').style.display = 'none';
  });

  // 8. Aviso CRUD
  document.getElementById('form-aviso').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('aviso-id').value;
    const exp = document.getElementById('aviso-expiracion').value;
    const payload = {
      ...(id ? { id } : {}),
      titulo: document.getElementById('aviso-titulo').value.trim(),
      tipo: document.getElementById('aviso-tipo').value,
      contenido: document.getElementById('aviso-contenido').value.trim(),
      fecha_expiracion: exp ? new Date(`${exp}T23:59:59-03:00`).toISOString() : null,
      activo: document.getElementById('aviso-activo').value === 'true'
    };
    const { error } = await adminAvisos.upsert(payload);
    if (error) return showToast(`❌ Error: ${error}`, 'error');
    showToast('✅ Aviso guardado.');
    e.target.reset();
    document.getElementById('aviso-id').value = '';
    document.getElementById('aviso-form-title').textContent = '➕ Nuevo Aviso Local';
    document.getElementById('btn-cancel-aviso').style.display = 'none';
    refreshAvisos();
  });

  document.getElementById('btn-cancel-aviso').addEventListener('click', () => {
    document.getElementById('form-aviso').reset();
    document.getElementById('aviso-id').value = '';
    document.getElementById('aviso-form-title').textContent = '➕ Nuevo Aviso Local';
    document.getElementById('btn-cancel-aviso').style.display = 'none';
  });

  // 9. Paso Fronterizo
  document.getElementById('form-paso-fronterizo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { error } = await adminFrontera.updatePaso({
      codigo: 'mamuil_malal',
      estado: document.getElementById('paso-estado').value,
      detalle: document.getElementById('paso-detalle').value.trim()
    });
    if (error) return showToast(`❌ Error: ${error}`, 'error');
    showToast('✅ Estado del Paso Mamuil Malal actualizado.');
  });

  // 10. Refrescar Incidencias
  const btnRefreshInc = document.getElementById('btn-refresh-incidencias');
  if (btnRefreshInc) {
    btnRefreshInc.addEventListener('click', () => refreshIncidencias());
  }

  // 11. Noticias Manuales / Redes Sociales
  const formNoticia = document.getElementById('form-noticia');
  const noticiaImgFile = document.getElementById('noticia-img-file');
  const noticiaImgHint = document.getElementById('noticia-img-hint');
  let pendingNoticiaDataUrl = null;

  if (noticiaImgFile) {
    noticiaImgFile.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) {
        pendingNoticiaDataUrl = null;
        if (noticiaImgHint) noticiaImgHint.textContent = '';
        return;
      }
      try {
        if (noticiaImgHint) noticiaImgHint.textContent = 'Optimizando imagen...';
        pendingNoticiaDataUrl = await compressAdminImage(file);
        const kb = Math.round((pendingNoticiaDataUrl.length * 3) / 4 / 1024);
        if (noticiaImgHint) noticiaImgHint.textContent = `✅ Imagen lista (${kb} KB).`;
      } catch (err) {
        pendingNoticiaDataUrl = null;
        if (noticiaImgHint) noticiaImgHint.textContent = `❌ No se pudo procesar la imagen: ${err.message}`;
      }
    });
  }

  if (formNoticia) {
    formNoticia.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById('btn-submit-noticia');
      const titulo = document.getElementById('noticia-titulo').value.trim();
      const fuente = document.getElementById('noticia-fuente').value;
      const enlace_url = document.getElementById('noticia-url').value.trim() || null;
      const imgUrlManual = document.getElementById('noticia-img-url').value.trim() || null;
      const resumen = document.getElementById('noticia-resumen').value.trim() || null;

      if (!titulo) return showToast('Ingresá un título para la noticia.', 'error');

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Publicando...';
      }

      const { error } = await adminNoticias.insert({
        titulo,
        fuente,
        resumen,
        enlace_url,
        imagen_url: pendingNoticiaDataUrl || imgUrlManual
      });

      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Publicar Noticia';
      }

      if (error) {
        return showToast(`❌ Error publicando noticia: ${error}`, 'error');
      }

      showToast('✅ Noticia publicada (se conservan siempre las últimas 10).');
      formNoticia.reset();
      pendingNoticiaDataUrl = null;
      if (noticiaImgHint) noticiaImgHint.textContent = '';
      refreshNoticias();
    });
  }

  const btnRefreshNoticias = document.getElementById('btn-refresh-noticias-admin');
  if (btnRefreshNoticias) {
    btnRefreshNoticias.addEventListener('click', () => refreshNoticias());
  }
}

function compressAdminImage(file, maxWidth = 960, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Error leyendo archivo'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Imagen no válida'));
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ─── INCIDENCIAS CIUDADANAS ──────────────────────────────────────────────────

function escapeAdminHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function refreshIncidencias() {
  const tbody = document.getElementById('tbody-incidencias');
  const hint = document.getElementById('incidencias-admin-hint');
  if (!tbody) return;

  const { data, error } = await adminIncidencias.getAll();
  if (error) {
    if (hint) {
      hint.innerHTML = `⚠️ Aún no está creada la tabla <code>public.incidencias</code> en Supabase (ejecutá <code>supabase_incidencias.sql</code> en el SQL Editor).`;
    }
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);">Sin datos disponibles (${escapeAdminHtml(error)})</td></tr>`;
    return;
  }

  incidenciasList = data || [];
  if (hint) {
    hint.textContent = `${incidenciasList.length} reporte(s) ciudadano(s) registrado(s).`;
  }

  if (incidenciasList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);">Todavía no hay incidencias reportadas.</td></tr>`;
    return;
  }

  tbody.innerHTML = incidenciasList.map(item => {
    const fecha = item.created_at
      ? new Date(item.created_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '-';
    const mapsLink = item.lat && item.lon
      ? `<a href="https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lon}" target="_blank" rel="noopener" style="color:var(--primary);font-weight:700;">🗺️ Ver GPS</a>`
      : '';
    const fotoHtml = item.foto_url
      ? `<a href="${escapeAdminHtml(item.foto_url)}" target="_blank" rel="noopener"><img src="${escapeAdminHtml(item.foto_url)}" alt="Foto" style="width:72px;height:54px;object-fit:cover;border-radius:6px;border:1px solid #E2E8F0;"></a>`
      : '<span style="color:var(--muted);font-size:12px;">Sin foto</span>';

    return `
      <tr>
        <td>
          <strong>${escapeAdminHtml(item.codigo || '-')}</strong><br>
          <small style="color:var(--muted);">${escapeAdminHtml(fecha)} hs</small>
        </td>
        <td>${fotoHtml}</td>
        <td>
          <div style="font-size:11px;font-weight:700;color:var(--primary);text-transform:uppercase;">${escapeAdminHtml(item.categoria || 'General')}</div>
          <div style="font-weight:600;margin:2px 0;">${escapeAdminHtml(item.descripcion || '')}</div>
          <div style="font-size:12px;color:var(--muted);">
            ${item.direccion ? `📍 ${escapeAdminHtml(item.direccion)} ` : ''}${mapsLink}
          </div>
        </td>
        <td>
          <select onchange="window.updateIncidenciaEstado('${escapeAdminHtml(item.id)}', this.value)" style="padding:4px 8px;border-radius:6px;border:1px solid #CBD5E1;font-size:12px;">
            <option value="Pendiente" ${item.estado === 'Pendiente' ? 'selected' : ''}>Pendiente</option>
            <option value="En revisión" ${item.estado === 'En revisión' ? 'selected' : ''}>En revisión</option>
            <option value="Resuelta" ${item.estado === 'Resuelta' ? 'selected' : ''}>Resuelta</option>
          </select>
        </td>
        <td>
          <button type="button" class="btn btn-danger" style="padding:5px 10px;font-size:12px;" onclick="window.deleteIncidencia('${escapeAdminHtml(item.id)}')">Eliminar</button>
        </td>
      </tr>
    `;
  }).join('');
}

window.updateIncidenciaEstado = async (id, nuevoEstado) => {
  const { error } = await adminIncidencias.updateEstado(id, nuevoEstado);
  if (error) return showToast(`❌ Error actualizando estado: ${error}`, 'error');
  showToast(`✅ Incidencia marcada como "${nuevoEstado}".`);
};

window.deleteIncidencia = async (id) => {
  if (!confirm('¿Eliminar esta incidencia permanentemente?')) return;
  const { error } = await adminIncidencias.delete(id);
  if (error) return showToast(`❌ Error eliminando: ${error}`, 'error');
  showToast('🗑️ Incidencia eliminada.');
  refreshIncidencias();
};

// ─── NOTICIAS MANUALES / REDES SOCIALES ──────────────────────────────────────

async function refreshNoticias() {
  const tbody = document.getElementById('tbody-noticias');
  const hint = document.getElementById('noticias-admin-hint');
  if (!tbody) return;

  const { data, error } = await adminNoticias.getAll();
  if (error) {
    if (hint) {
      hint.innerHTML = `⚠️ Para publicar noticias manuales de Facebook/Instagram primero ejecutá <code>supabase_noticias.sql</code> en el SQL Editor de Supabase. Las noticias automáticas de diarios ya funcionan en la app.`;
    }
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);">Tabla pendiente de creación (${escapeAdminHtml(error)})</td></tr>`;
    return;
  }

  noticiasList = data || [];
  if (hint) {
    hint.textContent = `${noticiasList.length} noticia(s) manual(es) cargada(s). Se mezclan automáticamente con las noticias de diarios y se muestran siempre las últimas 10.`;
  }

  if (noticiasList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);">Todavía no cargaste noticias manuales de redes sociales.</td></tr>`;
    return;
  }

  tbody.innerHTML = noticiasList.map(n => {
    const fecha = n.created_at
      ? new Date(n.created_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '-';
    const fotoHtml = n.imagen_url
      ? `<img src="${escapeAdminHtml(n.imagen_url)}" alt="Foto" style="width:72px;height:50px;object-fit:cover;border-radius:6px;border:1px solid #E2E8F0;">`
      : '<span style="color:var(--muted);font-size:12px;">Sin foto</span>';
    const linkHtml = n.enlace_url
      ? `<div style="margin-top:3px;"><a href="${escapeAdminHtml(n.enlace_url)}" target="_blank" rel="noopener" style="font-size:12px;color:var(--primary);font-weight:700;">Ver publicación ↗</a></div>`
      : '';

    return `
      <tr>
        <td><small style="color:var(--muted);">${escapeAdminHtml(fecha)} hs</small></td>
        <td>${fotoHtml}</td>
        <td>
          <div style="font-weight:700;">${escapeAdminHtml(n.titulo)}</div>
          ${n.resumen ? `<div style="font-size:12px;color:var(--muted);margin-top:2px;">${escapeAdminHtml(n.resumen)}</div>` : ''}
          ${linkHtml}
        </td>
        <td><span class="badge badge-green">${escapeAdminHtml(n.fuente || 'InfoJunín')}</span></td>
        <td>
          <button type="button" class="btn btn-danger" style="padding:5px 10px;font-size:12px;" onclick="window.deleteNoticia('${escapeAdminHtml(n.id)}')">Eliminar</button>
        </td>
      </tr>
    `;
  }).join('');
}

window.deleteNoticia = async (id) => {
  if (!confirm('¿Eliminar esta noticia?')) return;
  const { error } = await adminNoticias.delete(id);
  if (error) return showToast(`❌ Error eliminando: ${error}`, 'error');
  showToast('🗑️ Noticia eliminada.');
  refreshNoticias();
};

