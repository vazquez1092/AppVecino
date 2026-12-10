import { radiosService } from './services/radiosService.js';
import { farmaciasService } from './services/farmaciasService.js';
import { telefonosService } from './services/telefonosService.js';
import { avisosService } from './services/avisosService.js';
import { climaService } from './services/climaService.js';
import { fronteraService } from './services/fronteraService.js';
import { dondeComerService } from './services/dondeComerService.js';
import { estadiaService } from './services/estadiaService.js';
import { audioPlayerService, PlayerState } from './services/audioPlayerService.js';

// --- Estado global reactivo en memoria ---
let currentTab = 'inicio';
let allRadios = [];
let allFarmacias = [];
let allTelefonos = [];
let allDondeComer = [];
let dondeComerRubros = [];
let selectedRubro = 'Todos';
let searchDondeComerQuery = '';
let allEstadia = [];
let estadiaRubros = [];
let selectedEstadiaRubro = 'Todos';
let searchEstadiaQuery = '';
let latestClima = null;

// --- Inicialización de la Aplicación ---
document.addEventListener('DOMContentLoaded', () => {
  initDateAndNetwork();
  initNavigation();
  initAudioPlayerSubscriber();
  loadAllData();
  registerPWA();
});

// 1. Fecha en Header y Estado de Conexión
function initDateAndNetwork() {
  const dateEl = document.getElementById('current-date');
  if (dateEl) {
    const options = { weekday: 'long', day: 'numeric', month: 'short' };
    const hoy = new Date().toLocaleDateString('es-AR', options);
    dateEl.textContent = hoy.charAt(0).toUpperCase() + hoy.slice(1);
  }

  const networkBadge = document.getElementById('network-badge');
  const updateNetworkStatus = () => {
    if (!networkBadge) return;
    if (navigator.onLine) {
      networkBadge.className = 'network-badge';
      networkBadge.innerHTML = '<span class="status-dot"></span> <span class="network-label">Online</span>';
    } else {
      networkBadge.className = 'network-badge offline';
      networkBadge.innerHTML = '<span class="status-dot"></span> <span class="network-label">Offline</span>';
    }
  };

  window.addEventListener('online', updateNetworkStatus);
  window.addEventListener('offline', updateNetworkStatus);
  updateNetworkStatus();
}

// 2. Navegación por pestañas
function initNavigation() {
  const tabs = document.querySelectorAll('.nav-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.target;
      switchTab(target);
    });
  });
}

function switchTab(tabId) {
  currentTab = tabId;

  // Actualizar botones inferiores
  document.querySelectorAll('.nav-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.target === tabId);
  });

  // Mostrar sección activa
  document.querySelectorAll('.view-section').forEach(sec => {
    sec.classList.toggle('active', sec.id === `view-${tabId}`);
  });

  // Mostrar clima en el encabezado en todas las pestañas menos Inicio
  updateHeaderClimaChip();

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateHeaderClimaChip() {
  const chip = document.getElementById('header-clima-chip');
  if (!chip) return;

  if (currentTab === 'inicio' || !latestClima) {
    chip.style.display = 'none';
    return;
  }

  chip.style.display = 'inline-flex';
  chip.innerHTML = `<span aria-hidden="true">${latestClima.weatherIcon}</span><span>${latestClima.temp}°C</span>`;
  chip.title = `${latestClima.weatherLabel} · Máx ${latestClima.tempMax ?? '-'}° / Mín ${latestClima.tempMin ?? '-'}° · Viento ${latestClima.windSpeed} km/h`;
}

// 3. Suscriptor del Mini-Reproductor Fijo
function initAudioPlayerSubscriber() {
  const playerBar = document.getElementById('sticky-player');
  const radioTitle = document.getElementById('player-radio-name');
  const radioFreq = document.getElementById('player-radio-freq');
  const btnPlay = document.getElementById('player-btn-toggle');
  const soundWave = document.getElementById('player-wave');
  const statusText = document.getElementById('player-status-text');

  btnPlay.addEventListener('click', () => {
    audioPlayerService.togglePlay();
  });

  audioPlayerService.subscribe(({ state, currentRadio, isPlaying, isLoading }) => {
    if (!currentRadio) {
      playerBar.style.display = 'none';
      return;
    }

    playerBar.style.display = 'flex';
    radioTitle.textContent = currentRadio.nombre;
    radioFreq.textContent = currentRadio.frecuencia || 'En vivo';

    if (isLoading) {
      btnPlay.innerHTML = '⏳';
      statusText.textContent = 'Conectando señal...';
      soundWave.style.display = 'none';
    } else if (isPlaying) {
      btnPlay.innerHTML = '⏸';
      statusText.textContent = 'En vivo';
      soundWave.style.display = 'inline-flex';
    } else if (state === PlayerState.ERROR) {
      btnPlay.innerHTML = '⚠️';
      statusText.textContent = 'Sin señal de transmisión';
      soundWave.style.display = 'none';
    } else {
      btnPlay.innerHTML = '▶';
      statusText.textContent = 'Pausado';
      soundWave.style.display = 'none';
    }

    // Actualizar estados visuales en la lista de radios
    renderRadiosView();
    renderInicioFavorites();
  });
}

// 4. Carga de datos mediante servicios
async function loadAllData() {
  // Carga no bloqueante de ¿Dónde comer? y Estadía
  loadDondeComer();
  loadEstadia();

  const [climaRes, pasoRes] = await Promise.all([
    climaService.getClima(),
    fronteraService.getEstadoPaso('mamuil_malal'),
    renderFarmaciaTurno(),
    loadRadios(),
    loadTelefonos()
  ]);

  latestClima = climaRes.data || null;
  renderClimaWidget(climaRes.data, climaRes.fromCache);
  updateHeaderClimaChip();
  renderPasoFronterizoWidget(pasoRes.data);

  const autoAlerts = [
    ...climaService.buildAutoAlerts(climaRes.data)
  ];
  await renderAvisos(autoAlerts);
}

function formatForecastDay(dateStr) {
  const d = new Date(`${dateStr}T12:00:00-03:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const dayName = d.toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'short'
  }).replace('.', '');
  return dayName.charAt(0).toUpperCase() + dayName.slice(1);
}

function renderClimaWidget(clima, fromCache) {
  const container = document.getElementById('widget-clima');
  if (!container) return;

  if (!clima) {
    container.innerHTML = `
      <div class="card clima-card">
        <p style="font-size:13px;color:var(--color-text-muted);">No se pudo obtener el clima actual.</p>
      </div>
    `;
    return;
  }

  const forecastHtml = Array.isArray(clima.forecast) && clima.forecast.length > 0
    ? `
      <div class="clima-forecast" aria-label="Pronóstico próximos 5 días">
        <div class="clima-forecast-title">Próximos 5 días</div>
        <div class="clima-forecast-grid">
          ${clima.forecast.map(day => `
            <div class="clima-day-pill" title="${escapeHtml(day.weatherLabel)}${day.precipSum >= 1 ? ` · Lluvia: ${day.precipSum.toFixed(1)} mm` : ''}">
              <span class="clima-day-name">${escapeHtml(formatForecastDay(day.date))}</span>
              <span class="clima-day-icon" aria-hidden="true">${day.weatherIcon}</span>
              <div class="clima-day-temps">
                <span class="clima-day-max">${day.tempMax !== null ? `${day.tempMax}°` : '-'}</span>
                <span class="clima-day-min">${day.tempMin !== null ? `${day.tempMin}°` : '-'}</span>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `
    : '';

  container.innerHTML = `
    <div class="card clima-card">
      <div class="clima-top">
        <div>
          <span style="font-size:11px;font-weight:700;color:var(--color-primary);text-transform:uppercase;">Clima en Junín de los Andes</span>
          <div style="display:flex;align-items:center;gap:8px;margin-top:4px;">
            <span style="font-size:28px;">${clima.weatherIcon}</span>
            <span class="clima-temp">${clima.temp}°C</span>
          </div>
          <p style="font-size:13px;font-weight:600;color:var(--color-text-main);margin-top:2px;">${clima.weatherLabel}</p>
        </div>
        <div style="text-align:right;font-size:12px;color:var(--color-text-muted);">
          ${clima.tempMax !== null ? `<div>Máx: <strong>${clima.tempMax}°</strong></div>` : ''}
          ${clima.tempMin !== null ? `<div>Mín: <strong>${clima.tempMin}°</strong></div>` : ''}
          <div>ST: <strong>${clima.apparentTemp}°</strong></div>
        </div>
      </div>
      ${forecastHtml}
      <div class="clima-meta">
        <span>💨 Viento: ${clima.windSpeed} km/h</span>
        <span>🌬️ Ráfagas: ${clima.windGusts} km/h</span>
        ${fromCache ? `<span style="color:var(--color-warning-amber);">• Caché</span>` : ''}
      </div>
    </div>
  `;
}

function escapeHtml(text = '') {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanPasoDetalleLine(linea) {
  return String(linea)
    .replace(/\by\s+de\s+y\b/gi, 'y')
    .replace(/\bhrs\.?\b/gi, 'hs')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function getPasoDetalleIcon(linea) {
  const txt = linea.toLowerCase();
  if (/horario|atenci[oó]n|abierto de|apertura|cierre/.test(txt)) return '🕒';
  if (/ruta|rp\s*60|camino|calzada|acceso|asfalto|ripio|cadena|nieve|hielo|transit/.test(txt)) return '🛣️';
  if (/requisito|documentaci[oó]n|veh[ií]culo|aduana|migraci[oó]n|dni|pasaporte|seguro|patente/.test(txt)) return '📋';
  if (/\d{1,2}:\d{2}|\bhs\b/.test(txt)) return '🕒';
  return 'ℹ️';
}

function formatFechaArgentina(isoDate) {
  if (!isoDate) return 'Sin verificación reciente';
  const fecha = new Date(isoDate);
  if (Number.isNaN(fecha.getTime())) return 'Sin verificación reciente';
  return `${fecha.toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })} hs`;
}

function renderPasoFronterizoWidget(paso) {
  const container = document.getElementById('widget-paso-fronterizo');
  if (!container || !paso) return;

  const est = (paso.estado || '').toLowerCase();
  let badgeClass = 'precaucion';
  let cardToneClass = 'paso-precaucion';
  let statusIcon = '⚠️';

  if (est.includes('cerrado') || est.includes('inhabilitado')) {
    badgeClass = 'cerrado';
    cardToneClass = 'paso-cerrado';
    statusIcon = '🔴';
  } else if (est.includes('precaución') || est.includes('precaucion') || est.includes('restringido') || est.includes('consultar')) {
    badgeClass = 'precaucion';
    cardToneClass = 'paso-precaucion';
    statusIcon = '⚠️';
  } else if (est.includes('habilitado') || est.includes('abierto') || est.includes('transitable')) {
    badgeClass = 'habilitado';
    cardToneClass = 'paso-habilitado';
    statusIcon = '🟢';
  }

  const detalleLineas = (paso.detalle || '')
    .split(/\r?\n/)
    .map(l => cleanPasoDetalleLine(l))
    .filter(Boolean);

  const detalleHtml = detalleLineas.length > 0
    ? `
      <ul class="paso-detalle-list">
        ${detalleLineas.map(linea => `
          <li class="paso-detalle-item">
            <span class="paso-detalle-icon" aria-hidden="true">${getPasoDetalleIcon(linea)}</span>
            <span class="paso-detalle-text">${escapeHtml(linea)}</span>
          </li>
        `).join('')}
      </ul>
    `
    : '';

  const fechaAct = formatFechaArgentina(paso.actualizado_en);

  container.innerHTML = `
    <div class="card paso-card ${cardToneClass}">
      <div class="paso-header">
        <div>
          <span class="paso-kicker">Paso Fronterizo · Argentina / Chile</span>
          <h4 class="paso-title">${escapeHtml(paso.nombre || 'Paso Mamuil Malal (Tromen)')}</h4>
        </div>
        <span class="paso-badge ${badgeClass}">${statusIcon} ${escapeHtml(paso.estado || 'Consultar')}</span>
      </div>
      ${detalleHtml}
      <div class="paso-footer">
        <span>Última verificación: ${escapeHtml(fechaAct)}</span>
      </div>
    </div>
  `;
}

// --- RENDERIZADO: Farmacia de Turno ---
async function renderFarmaciaTurno() {
  const containerInicio = document.getElementById('hero-turno-inicio');
  const containerFarmacias = document.getElementById('hero-turno-farmacias');

  const { data: turno, fromCache } = await farmaciasService.getTurnoActual();

  const template = (t) => {
    if (!t) {
      return `
        <div class="card card-turno-hero">
          <span class="badge-turno">Sin información de turno</span>
          <p class="view-desc">Verifica el cronograma general debajo o consulta telefónicamente.</p>
        </div>
      `;
    }

    const cacheNotice = fromCache ? `<p style="font-size:11px;color:#D97706;margin-top:6px;">⚠️ Datos de última sincronización (offline)</p>` : '';

    return `
      <div class="card card-turno-hero">
        <span class="badge-turno">🟢 Farmacia de Turno Hoy</span>
        <h3 class="turno-farmacia-nombre">${t.nombre}</h3>
        <p class="turno-direccion">📍 ${t.direccion || 'Junín de los Andes'}</p>
        <span class="turno-horario">⏰ Turno: 08:00 AM a 08:00 AM</span>
        ${t.notas ? `<p style="font-size:12px;color:#475569;margin-top:4px;">ℹ️ ${t.notas}</p>` : ''}
        ${cacheNotice}

        <div class="action-grid">
          ${t.google_maps_url ? `<a href="${t.google_maps_url}" target="_blank" rel="noopener" class="btn-action btn-action-maps">🗺️ Cómo llegar</a>` : ''}
          ${t.telefono ? `<a href="tel:${t.telefono}" class="btn-action btn-action-call">📞 Llamar</a>` : ''}
          ${t.whatsapp ? `<a href="https://wa.me/${t.whatsapp}" target="_blank" rel="noopener" class="btn-action btn-action-wsp">💬 WhatsApp</a>` : ''}
        </div>
      </div>
    `;
  };

  const html = template(turno);
  if (containerInicio) containerInicio.innerHTML = html;
  if (containerFarmacias) containerFarmacias.innerHTML = html;

  // Cargar lista completa de farmacias en la pestaña Farmacias
  const listContainer = document.getElementById('todas-farmacias-list');
  if (listContainer) {
    const { data: farmacias } = await farmaciasService.getTodasLasFarmacias();
    allFarmacias = farmacias || [];
    listContainer.innerHTML = allFarmacias.map(f => `
      <div class="card" style="padding:12px;">
        <h4 style="font-size:15px;font-weight:700;">${f.nombre}</h4>
        <p style="font-size:13px;color:var(--color-text-muted);">📍 ${f.direccion}</p>
        <div style="display:flex;gap:12px;margin-top:8px;">
          ${f.telefono ? `<a href="tel:${f.telefono}" style="font-size:12px;font-weight:700;color:var(--color-primary);text-decoration:none;">📞 ${f.telefono}</a>` : ''}
          ${f.google_maps_url ? `<a href="${f.google_maps_url}" target="_blank" rel="noopener" style="font-size:12px;font-weight:700;color:var(--color-primary);text-decoration:none;">🗺️ Mapa</a>` : ''}
        </div>
      </div>
    `).join('');
  }
}

// --- RENDERIZADO: Radios ---
async function loadRadios() {
  allRadios = await radiosService.getRadios();
  renderRadiosView();
  renderInicioFavorites();

  // Escuchar buscador
  const searchInput = document.getElementById('search-radios');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      renderRadiosView(q);
    });
  }
}

function renderRadiosView(filter = '') {
  const container = document.getElementById('radios-list');
  if (!container) return;

  const filtered = allRadios.filter(r => 
    r.nombre.toLowerCase().includes(filter) || 
    (r.frecuencia && r.frecuencia.toLowerCase().includes(filter))
  );

  if (filtered.length === 0) {
    container.innerHTML = `<p style="text-align:center;color:var(--color-text-muted);padding:20px;">No se encontraron radios.</p>`;
    return;
  }

  const { currentRadio, state } = audioPlayerService.getStatus();

  container.innerHTML = filtered.map(radio => {
    const isPlayingThis = currentRadio?.id === radio.id && state === PlayerState.PLAYING;
    const isLoadingThis = currentRadio?.id === radio.id && state === PlayerState.LOADING;

    return `
      <div class="radio-item ${isPlayingThis ? 'is-playing' : ''}">
        <div class="radio-info" onclick="window.playRadio('${radio.id}')" style="cursor:pointer;">
          <img src="${radio.logo_url || 'icons/icon-192.svg'}" alt="${radio.nombre}" class="radio-logo" onerror="this.src='icons/icon-192.svg'"/>
          <div class="radio-meta">
            <h4>${radio.nombre}</h4>
            <p>${radio.frecuencia || 'FM Junín'}</p>
          </div>
        </div>
        <div class="radio-actions">
          <button class="btn-fav ${radio.isFavorite ? 'active' : ''}" onclick="window.toggleFav('${radio.id}')" title="Marcar como favorita">
            ★
          </button>
          <button class="btn-play-sm" onclick="window.playRadio('${radio.id}')">
            ${isLoadingThis ? '⏳' : (isPlayingThis ? '⏸' : '▶')}
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function renderInicioFavorites() {
  const section = document.getElementById('inicio-fav-radios-section');
  const container = document.getElementById('inicio-fav-radios');
  if (!container) return;

  const favs = allRadios.filter(r => r.isFavorite);
  if (favs.length === 0) {
    if (section) section.style.display = 'none';
    container.innerHTML = '';
    return;
  }

  if (section) section.style.display = 'block';
  const { currentRadio, state } = audioPlayerService.getStatus();

  container.innerHTML = favs.map(radio => {
    const isPlayingThis = currentRadio?.id === radio.id && state === PlayerState.PLAYING;
    return `
      <div class="radio-item ${isPlayingThis ? 'is-playing' : ''}" style="margin-bottom:8px;">
        <div class="radio-info" onclick="window.playRadio('${radio.id}')" style="cursor:pointer;">
          <div class="radio-meta">
            <h4>${escapeHtml(radio.nombre)}</h4>
            <p>${escapeHtml(radio.frecuencia || 'FM Junín')}</p>
          </div>
        </div>
        <button class="btn-play-sm" onclick="window.playRadio('${radio.id}')">
          ${isPlayingThis ? '⏸' : '▶'}
        </button>
      </div>
    `;
  }).join('');
}

// --- RENDERIZADO: Avisos Locales + Alertas Automáticas ---
async function renderAvisos(autoAlerts = []) {
  const container = document.getElementById('inicio-avisos-list');
  if (!container) return;

  const { data: avisos } = await avisosService.getAvisos();
  const combined = [...autoAlerts, ...(avisos || [])];

  if (combined.length === 0) {
    container.innerHTML = '';
    return;
  }

  container.innerHTML = combined.map(aviso => {
    const tipoClass = (aviso.tipo || 'Evento').replace(/\s+/g, '-');
    return `
      <div class="card aviso-card ${tipoClass}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <span class="aviso-tag ${tipoClass}">${escapeHtml(aviso.tipo || 'Aviso')}</span>
          ${aviso.isAuto ? `<span style="font-size:10px;font-weight:700;color:var(--color-text-muted);">AUTOMÁTICA</span>` : ''}
        </div>
        <h4 style="font-size:15px;font-weight:800;color:var(--color-text-main);">${escapeHtml(aviso.titulo || '')}</h4>
        <p style="font-size:13px;color:var(--color-text-muted);margin-top:4px;white-space:pre-line;">${escapeHtml(aviso.contenido || '')}</p>
      </div>
    `;
  }).join('');
}

function findEmergencyContact(list, regex, shortFallback, defaultName, icon) {
  const match = list.find(t =>
    regex.test(t.nombre || '') ||
    (shortFallback && String(t.telefono_corto || '').trim() === shortFallback)
  );
  if (match) {
    const corto = String(match.telefono_corto || shortFallback || '').trim();
    const largo = String(match.telefono_largo || '').trim();
    return {
      icon,
      nombre: match.nombre,
      corto,
      largo: largo && largo !== corto ? largo : '',
      telHref: corto || largo
    };
  }
  return {
    icon,
    nombre: defaultName,
    corto: shortFallback,
    largo: '',
    telHref: shortFallback
  };
}

function renderInicioEmergencias(telefonos = []) {
  const container = document.getElementById('inicio-emergencias-card');
  if (!container) return;

  const contactos = [
    findEmergencyContact(telefonos, /polic[ií]a|comisar[ií]a/i, '101', 'Policía', '🚓'),
    findEmergencyContact(telefonos, /bombero/i, '100', 'Bomberos Voluntarios', '🚒'),
    findEmergencyContact(telefonos, /hospital|salud|ambulancia|emergencia.*m[eé]d/i, '107', 'Hospital Local', '🏥')
  ];

  container.innerHTML = `
    <div class="card emergencias-inicio-card">
      <span class="emergencias-kicker">Guardias 24 hs · Junín de los Andes</span>
      <div class="emergencias-list">
        ${contactos.map(c => `
          <div class="emergencia-row">
            <div class="emergencia-info">
              <div class="emergencia-icon" aria-hidden="true">${c.icon}</div>
              <div>
                <div class="emergencia-name">${escapeHtml(c.nombre)}</div>
                ${c.largo ? `<a href="tel:${escapeHtml(c.largo)}" class="emergencia-largo">☎️ ${escapeHtml(c.largo)}</a>` : ''}
              </div>
            </div>
            <a href="tel:${escapeHtml(c.telHref)}" class="emergencia-call-btn" aria-label="Llamar a ${escapeHtml(c.nombre)}">
              📞 ${escapeHtml(c.corto || 'Llamar')}
            </a>
          </div>
        `).join('')}
      </div>
      <div class="emergencias-footer">
        <button type="button" class="emergencias-more-btn" onclick="document.querySelector('[data-target=telefonos]').click()">
          Ver guía completa y más teléfonos →
        </button>
      </div>
    </div>
  `;
}

// --- RENDERIZADO: Teléfonos de Emergencia y Guía ---
async function loadTelefonos() {
  const emergencyContainer = document.getElementById('emergency-shortcuts');
  const directoryContainer = document.getElementById('directory-list');

  const { data: telefonos } = await telefonosService.getTelefonos();
  allTelefonos = telefonos || [];

  // Tarjeta rápida en Inicio (Policía, Bomberos y Hospital)
  renderInicioEmergencias(allTelefonos);

  // 1. Accesos directos de emergencia
  const emergencias = allTelefonos.filter(t => t.categoria === 'Emergencias' || t.telefono_corto);
  if (emergencyContainer) {
    emergencyContainer.innerHTML = emergencias.map(e => `
      <a href="tel:${e.telefono_corto || e.telefono_largo}" class="emergency-btn">
        <span class="emergency-num">${e.telefono_corto || '📞'}</span>
        <span class="emergency-label">${e.nombre}</span>
      </a>
    `).join('');
  }

  // 2. Directorio completo ordenado
  if (directoryContainer) {
    directoryContainer.innerHTML = allTelefonos.map(t => `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;padding:12px;">
        <div>
          <span style="font-size:11px;font-weight:700;color:var(--color-primary);text-transform:uppercase;">${t.categoria}</span>
          <h4 style="font-size:15px;font-weight:700;">${t.nombre}</h4>
          ${t.descripcion ? `<p style="font-size:12px;color:var(--color-text-muted);">${t.descripcion}</p>` : ''}
        </div>
        <a href="tel:${t.telefono_largo || t.telefono_corto}" class="btn-action btn-action-call" style="min-width:80px;">
          ${t.telefono_corto || 'Llamar'}
        </a>
      </div>
    `).join('');
  }
}

// --- RENDERIZADO: ¿Dónde comer? ---
async function loadDondeComer() {
  const container = document.getElementById('comercios-list');
  const countEl = document.getElementById('donde-comer-count');
  const searchInput = document.getElementById('search-donde-comer');

  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = 'true';
    searchInput.addEventListener('input', (e) => {
      searchDondeComerQuery = e.target.value.trim().toLowerCase();
      renderDondeComerList();
    });
  }

  const { data } = await dondeComerService.getLocales();
  allDondeComer = data?.locales || [];
  dondeComerRubros = data?.rubros || [];

  if (countEl && allDondeComer.length > 0) {
    countEl.textContent = `${allDondeComer.length} locales`;
  }

  if (allDondeComer.length === 0 && container) {
    container.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:10px;">No se pudo cargar el listado de locales en este momento.</p>`;
    return;
  }

  renderDondeComerRubros();
  renderDondeComerList();
}

function renderDondeComerRubros() {
  const rubrosFilterContainer = document.getElementById('comercios-rubros');
  if (!rubrosFilterContainer) return;

  const chips = [
    { nombre: 'Todos', cantidad: allDondeComer.length },
    ...dondeComerRubros
  ];

  rubrosFilterContainer.innerHTML = chips.map(item => `
    <button type="button" class="rubro-chip ${item.nombre === selectedRubro ? 'active' : ''}" data-rubro="${escapeHtml(item.nombre)}">
      ${escapeHtml(item.nombre)} (${item.cantidad})
    </button>
  `).join('');

  rubrosFilterContainer.querySelectorAll('.rubro-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedRubro = btn.dataset.rubro || 'Todos';
      renderDondeComerRubros();
      renderDondeComerList();
    });
  });
}

function sanitizeDisplayAddress(raw = '') {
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

function renderDondeComerList() {
  const container = document.getElementById('comercios-list');
  if (!container) return;

  const q = searchDondeComerQuery;
  const filtrados = allDondeComer.filter(local => {
    const matchRubro = selectedRubro === 'Todos' || (Array.isArray(local.rubros) && local.rubros.includes(selectedRubro));
    if (!matchRubro) return false;
    if (!q) return true;
    const dirLimpia = sanitizeDisplayAddress(local.direccion);
    const haystack = `${local.nombre} ${dirLimpia} ${(local.rubros || []).join(' ')}`.toLowerCase();
    return haystack.includes(q);
  });

  if (filtrados.length === 0) {
    container.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:10px;">No se encontraron locales con ese filtro.</p>`;
    return;
  }

  container.innerHTML = filtrados.map(local => {
    const rubrosLabel = (local.rubros || ['Gastronomía']).join(' · ');
    const direccionTexto = sanitizeDisplayAddress(local.direccion);
    const socialBtn = local.instagramUrl
      ? `<a href="${escapeHtml(local.instagramUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-maps">📸 Instagram</a>`
      : (local.facebookUrl
        ? `<a href="${escapeHtml(local.facebookUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-maps">📘 Facebook</a>`
        : (local.webUrl ? `<a href="${escapeHtml(local.webUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-maps">🌐 Web</a>` : ''));

    return `
      <div class="card gastro-card">
        <div>
          <div class="gastro-card-head">
            <div>
              <span class="gastro-rubros">${escapeHtml(rubrosLabel)}</span>
              <h4 class="gastro-name">${escapeHtml(local.nombre)}</h4>
            </div>
            ${local.reservaPrevia ? `<span class="gastro-reserva-badge">RESERVA PREVIA</span>` : ''}
          </div>
          <p class="gastro-addr">📍 ${escapeHtml(direccionTexto)}</p>
        </div>

        <div class="gastro-actions">
          ${local.telefono ? `<a href="tel:${escapeHtml(local.telefono)}" class="btn-action btn-action-call">📞 Llamar</a>` : ''}
          ${local.whatsappUrl ? `<a href="${escapeHtml(local.whatsappUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-wsp">💬 WhatsApp</a>` : ''}
          ${local.googleMapsUrl ? `<a href="${escapeHtml(local.googleMapsUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-maps">🗺️ Mapa</a>` : ''}
          ${socialBtn}
        </div>
      </div>
    `;
  }).join('');
}

// --- RENDERIZADO: Estadía (Alojamientos) ---
async function loadEstadia() {
  const container = document.getElementById('estadia-list');
  const countEl = document.getElementById('estadia-count');
  const searchInput = document.getElementById('search-estadia');

  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = 'true';
    searchInput.addEventListener('input', (e) => {
      searchEstadiaQuery = e.target.value.trim().toLowerCase();
      renderEstadiaList();
    });
  }

  const { data } = await estadiaService.getAlojamientos();
  allEstadia = data?.alojamientos || [];
  estadiaRubros = data?.rubros || [];

  if (countEl && allEstadia.length > 0) {
    countEl.textContent = `${allEstadia.length} alojamientos`;
  }

  if (allEstadia.length === 0 && container) {
    container.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:10px;">No se pudo cargar el listado de alojamientos en este momento.</p>`;
    return;
  }

  renderEstadiaRubros();
  renderEstadiaList();
}

function renderEstadiaRubros() {
  const rubrosContainer = document.getElementById('estadia-rubros');
  if (!rubrosContainer) return;

  const chips = [
    { nombre: 'Todos', cantidad: allEstadia.length },
    ...estadiaRubros
  ];

  rubrosContainer.innerHTML = chips.map(item => `
    <button type="button" class="rubro-chip ${item.nombre === selectedEstadiaRubro ? 'active' : ''}" data-estadia-rubro="${escapeHtml(item.nombre)}">
      ${escapeHtml(item.nombre)} (${item.cantidad})
    </button>
  `).join('');

  rubrosContainer.querySelectorAll('.rubro-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedEstadiaRubro = btn.dataset.estadiaRubro || 'Todos';
      renderEstadiaRubros();
      renderEstadiaList();
    });
  });
}

function renderEstadiaList() {
  const container = document.getElementById('estadia-list');
  if (!container) return;

  const q = searchEstadiaQuery;
  const filtrados = allEstadia.filter(item => {
    const matchRubro = selectedEstadiaRubro === 'Todos' || (Array.isArray(item.rubros) && item.rubros.includes(selectedEstadiaRubro));
    if (!matchRubro) return false;
    if (!q) return true;
    const dirLimpia = sanitizeDisplayAddress(item.direccion);
    const serviciosTxt = (item.servicios || []).map(s => s.label).join(' ');
    const haystack = `${item.nombre} ${dirLimpia} ${(item.rubros || []).join(' ')} ${serviciosTxt}`.toLowerCase();
    return haystack.includes(q);
  });

  if (filtrados.length === 0) {
    container.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:10px;">No se encontraron alojamientos con ese filtro.</p>`;
    return;
  }

  container.innerHTML = filtrados.map(item => {
    const rubrosLabel = (item.rubros || ['Alojamiento']).join(' · ');
    const direccionTexto = sanitizeDisplayAddress(item.direccion);
    const serviciosHtml = Array.isArray(item.servicios) && item.servicios.length > 0
      ? `
        <div class="estadia-servicios">
          ${item.servicios.map(s => `<span class="estadia-service-pill">${s.icon} ${escapeHtml(s.label)}</span>`).join('')}
        </div>
      `
      : '';

    const extraBtn = item.instagramUrl
      ? `<a href="${escapeHtml(item.instagramUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-maps">📸 Instagram</a>`
      : (item.facebookUrl
        ? `<a href="${escapeHtml(item.facebookUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-maps">📘 Facebook</a>`
        : (item.webUrl
          ? `<a href="${escapeHtml(item.webUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-maps">🌐 Web</a>`
          : (item.email ? `<a href="mailto:${escapeHtml(item.email)}" class="btn-action btn-action-call">✉️ Email</a>` : '')));

    return `
      <div class="card gastro-card">
        <div>
          <div class="gastro-card-head">
            <div>
              <span class="gastro-rubros">${escapeHtml(rubrosLabel)}</span>
              <h4 class="gastro-name">${escapeHtml(item.nombre)}</h4>
            </div>
            ${item.notaEstado ? `<span class="estadia-cerrado-badge">${escapeHtml(item.notaEstado)}</span>` : ''}
          </div>
          <p class="gastro-addr">📍 ${escapeHtml(direccionTexto)}</p>
          ${serviciosHtml}
        </div>

        <div class="gastro-actions">
          ${item.telefono ? `<a href="tel:${escapeHtml(item.telefono)}" class="btn-action btn-action-call">📞 Llamar</a>` : ''}
          ${item.whatsappUrl ? `<a href="${escapeHtml(item.whatsappUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-wsp">💬 WhatsApp</a>` : ''}
          ${item.googleMapsUrl ? `<a href="${escapeHtml(item.googleMapsUrl)}" target="_blank" rel="noopener" class="btn-action btn-action-maps">🗺️ Mapa</a>` : ''}
          ${extraBtn}
        </div>
      </div>
    `;
  }).join('');
}

// --- Métodos accesibles desde onclick del HTML ---
window.playRadio = (radioId) => {
  const radio = allRadios.find(r => r.id === radioId);
  if (radio) {
    audioPlayerService.togglePlay(radio);
  }
};

window.toggleFav = (radioId) => {
  radiosService.toggleFavorite(radioId);
  // Actualizar estado local
  const favs = new Set(JSON.parse(localStorage.getItem('infojunin_fav_radios') || '[]'));
  allRadios = allRadios.map(r => ({ ...r, isFavorite: favs.has(r.id) }));
  renderRadiosView();
  renderInicioFavorites();
};

// 5. Registro de Service Worker para PWA
function registerPWA() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        console.log('[InfoJunín] Service Worker registrado:', reg.scope);
      }).catch((err) => {
        console.warn('[InfoJunín] Error registrando Service Worker:', err);
      });
    });
  }
}
