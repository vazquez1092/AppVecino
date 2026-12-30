import { radiosService } from './services/radiosService.js';
import { farmaciasService } from './services/farmaciasService.js';
import { telefonosService } from './services/telefonosService.js';
import { avisosService } from './services/avisosService.js';
import { climaService } from './services/climaService.js';
import { fronteraService, computeEstadoPorHorario } from './services/fronteraService.js';
import { dondeComerService } from './services/dondeComerService.js';
import { estadiaService } from './services/estadiaService.js';
import {
  transporteService,
  getArgentinaNow,
  parseHHMM,
  getNextDepartures,
  findNearestStop,
  estimateStopDepartures,
  normalizeVueltaTimeline,
  formatViaLabel,
  formatCocheLabel,
  getLiveBusTickerData,
  getBus3DTrackingData
} from './services/transporteService.js';
import { bus3dMapService } from './services/bus3dMapService.js';
import { busNotificationService } from './services/busNotificationService.js';
import { incidenciasService, compressImageFile, INCIDENCIA_CATEGORIAS } from './services/incidenciasService.js';
import { noticiasService } from './services/noticiasService.js';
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
let latestPaso = null;

// Estado de Noticias (siempre máximo 10 guardadas, 5 en carrusel)
let allNoticias = [];
let noticiasCarouselIdx = 0;
let noticiasCarouselTimer = null;
let noticiasCarouselPaused = false;

// Estado de Colectivo Urbano
let transporteData = null;
let transporteOrigin = 'terminal';
let transporteDayMode = 'auto';
let transporteCustomTime = null;
let transporteSubtab = 'horarios';
let transporteScheduleDay = null;
let transporteFranja = 'todos';
let transporteParadaQuery = '';
let transporteNearest = null;
let transporteMap = null;
let transporteMapMarkers = new Map();
let transporteUserLayer = null;
let leafletLoadPromise = null;
let transporteTickerStarted = false;

// Estado de Modo Pantalla Rápida y Notificaciones
let isQuickBusModeOpen = false;
let quickBusOrigin = 'terminal';
let openAlarmPickerId = null;
let wakeLockSentinel = null;
let pendingQuickModeFromUrl = false;
let latestNextDeparturesMap = new Map();

// Estado del formulario de Incidencias Anónimas
let incSelectedCategoria = INCIDENCIA_CATEGORIAS[0].id;
let incPhotoDataUrl = null;
let incPhotoMeta = '';
let incGpsCoords = null; // { lat, lon }
let incSubmitting = false;

// --- Inicialización de la Aplicación ---
document.addEventListener('DOMContentLoaded', () => {
  initDateAndNetwork();
  initNavigation();
  initIncidencias();
  initUrlIntent();
  initAudioPlayerSubscriber();
  loadAllData();
  registerPWA();
});

function initUrlIntent() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab');
  const modo = params.get('modo');

  if (tab && document.getElementById(`view-${tab}`)) {
    switchTab(tab);
  }
  if (modo === 'rapido') {
    pendingQuickModeFromUrl = true;
    openQuickBusMode();
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'OPEN_TAB' && event.data.tab) {
        closeQuickBusMode();
        switchTab(event.data.tab);
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isQuickBusModeOpen) {
      closeQuickBusMode();
    }
  });
}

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
      networkBadge.style.display = 'none';
      networkBadge.className = 'network-badge';
    } else {
      networkBadge.style.display = 'inline-flex';
      networkBadge.className = 'network-badge offline';
      networkBadge.innerHTML = '<span class="status-dot"></span> <span class="network-label">Sin conexión</span>';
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

function getParentNavTarget(tabId) {
  if (tabId === 'donde-comer' || tabId === 'estadia' || tabId === 'telefonos') {
    return 'servicios';
  }
  if (tabId === 'farmacias' || tabId === 'noticias') {
    return 'inicio';
  }
  return tabId;
}

function switchTab(tabId) {
  currentTab = tabId;
  const activeNavTarget = getParentNavTarget(tabId);

  // Resaltar el botón activo (azul encabezado con ícono y texto en blanco)
  document.querySelectorAll('.nav-tab').forEach(t => {
    const isActive = t.dataset.target === activeNavTarget;
    t.classList.toggle('active', isActive);
    t.setAttribute('aria-current', isActive ? 'page' : 'false');
    if (isActive && typeof t.scrollIntoView === 'function') {
      t.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  });

  // Mostrar sección activa
  document.querySelectorAll('.view-section').forEach(sec => {
    sec.classList.toggle('active', sec.id === `view-${tabId}`);
  });

  // Mostrar clima en el encabezado en todas las pestañas menos Inicio
  updateHeaderClimaChip();

  // Al entrar a Colectivo, refrescar cuenta regresiva y tamaño de mapa si corresponde
  if (tabId === 'transporte' && transporteData) {
    renderTransporteNext();
    if (transporteSubtab === 'mapa') {
      ensureTransporteMap().then(() => {
        setTimeout(() => transporteMap?.invalidateSize(), 120);
      });
    }
  }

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
  const btnClose = document.getElementById('player-btn-close');
  const soundWave = document.getElementById('player-wave');
  const statusText = document.getElementById('player-status-text');

  btnPlay.addEventListener('click', () => {
    audioPlayerService.togglePlay();
  });

  if (btnClose) {
    btnClose.addEventListener('click', () => {
      audioPlayerService.stop();
    });
  }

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
  // Carga no bloqueante de Noticias, ¿Dónde comer? y Estadía
  loadNoticias();
  loadDondeComer();
  loadEstadia();

  const [climaRes, pasoRes, transporteRes] = await Promise.all([
    climaService.getClima(),
    fronteraService.getEstadoPaso('mamuil_malal'),
    transporteService.getTransporte(),
    renderFarmaciaTurno(),
    loadRadios(),
    loadTelefonos()
  ]);

  latestClima = climaRes.data || null;
  latestPaso = pasoRes.data || null;
  renderClimaWidget(climaRes.data, climaRes.fromCache);
  updateHeaderClimaChip();
  renderPasoFronterizoWidget(latestPaso);

  // Actualizar automáticamente el estado del paso al cruzar horario de apertura/cierre
  setInterval(() => {
    if (latestPaso) renderPasoFronterizoWidget(latestPaso);
  }, 60 * 1000);

  // Colectivo Urbano
  initTransporte(transporteRes?.data || null, Boolean(transporteRes?.fromCache));

  const autoAlerts = [
    ...transporteService.buildAutoAlerts(transporteRes?.data),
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

  const estadoActual = computeEstadoPorHorario(paso);
  const est = estadoActual.toLowerCase();
  let badgeClass = 'habilitado';
  let cardToneClass = 'paso-habilitado';
  let statusIcon = '🟢';

  if (est.includes('cerrado') || est.includes('inhabilitado')) {
    badgeClass = 'cerrado';
    cardToneClass = 'paso-cerrado';
    statusIcon = '🔴';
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
        <span class="paso-badge ${badgeClass}">${statusIcon} ${escapeHtml(estadoActual)}</span>
      </div>
      ${detalleHtml}
      <div class="paso-footer paso-footer-row">
        <span>Última verificación: ${escapeHtml(fechaAct)}</span>
        <button type="button" class="btn-share-inline" onclick="window.sharePasoFronterizo()">📤 Compartir</button>
      </div>
    </div>
  `;
}

// --- RENDERIZADO: Farmacia de Turno ---
let latestFarmaciaTurno = null;

async function renderFarmaciaTurno() {
  const containerInicio = document.getElementById('hero-turno-inicio');
  const containerFarmacias = document.getElementById('hero-turno-farmacias');
  const containerManana = document.getElementById('hero-turno-manana');

  const { data: turno, fromCache } = await farmaciasService.getTurnoActual();
  latestFarmaciaTurno = turno;

  const template = (t, isInicio = false) => {
    const clickableAttrs = isInicio
      ? `role="button" tabindex="0" aria-label="Ver todas las farmacias de Junín"`
      : '';
    const clickableClass = isInicio ? ' card-turno-clickable' : '';
    const moreFooter = isInicio
      ? `
        <div class="turno-more-footer">
          <span>Ver todas las farmacias de Junín →</span>
        </div>
      `
      : '';

    if (!t) {
      return `
        <div class="card card-turno-hero${clickableClass}" ${clickableAttrs}>
          <span class="badge-turno">Sin información de turno</span>
          <p class="view-desc">Tocá aquí para ver todas las farmacias de Junín de los Andes.</p>
          ${moreFooter}
        </div>
      `;
    }

    const cacheNotice = fromCache ? `<p style="font-size:11px;color:#D97706;margin-top:6px;">⚠️ Datos de última sincronización (offline)</p>` : '';

    return `
      <div class="card card-turno-hero${clickableClass}" ${clickableAttrs}>
        <div class="turno-card-top-row">
          <span class="badge-turno">🟢 Farmacia de Turno Hoy</span>
          <button type="button" class="btn-share-inline" onclick="event.stopPropagation(); window.shareFarmaciaTurno()" title="Compartir farmacia de turno">📤 Compartir</button>
        </div>
        <h3 class="turno-farmacia-nombre">${escapeHtml(t.nombre)}</h3>
        <p class="turno-direccion">📍 ${escapeHtml(t.direccion || 'Junín de los Andes')}</p>
        <span class="turno-horario">⏰ Turno: 08:30 AM a 08:30 AM</span>
        ${t.notas ? `<p style="font-size:12px;color:#475569;margin-top:4px;">ℹ️ ${escapeHtml(t.notas)}</p>` : ''}
        ${cacheNotice}

        <div class="action-grid">
          ${t.google_maps_url ? `<a href="${t.google_maps_url}" target="_blank" rel="noopener" class="btn-action btn-action-maps">🗺️ Cómo llegar</a>` : ''}
          ${t.telefono ? `<a href="tel:${t.telefono}" class="btn-action btn-action-call">📞 Llamar</a>` : ''}
          ${t.whatsapp ? `<a href="https://wa.me/${t.whatsapp}" target="_blank" rel="noopener" class="btn-action btn-action-wsp">💬 WhatsApp</a>` : ''}
        </div>
        ${moreFooter}
      </div>
    `;
  };

  if (containerInicio) {
    containerInicio.innerHTML = template(turno, true);
    const heroCard = containerInicio.querySelector('.card-turno-clickable');
    if (heroCard) {
      heroCard.addEventListener('click', (e) => {
        if (e.target.closest('a, button')) return;
        switchTab('farmacias');
      });
      heroCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('a, button')) return;
          e.preventDefault();
          switchTab('farmacias');
        }
      });
    }
  }
  if (containerFarmacias) containerFarmacias.innerHTML = template(turno, false);

  // Cargar y mostrar próximo turno (mañana desde las 08:30 hs) en la vista de Farmacias
  if (containerManana) {
    const { data: manana } = await farmaciasService.getTurnoManana(turno?.fecha_fin || null);
    if (manana && manana.nombre && manana.nombre !== turno?.nombre) {
      containerManana.innerHTML = `
        <div class="card turno-manana-card">
          <div class="turno-manana-info">
            <span class="turno-manana-badge">📅 Próximo turno (mañana desde 08:30 hs)</span>
            <h4 class="turno-manana-nombre">${escapeHtml(manana.nombre)}</h4>
            <p class="turno-manana-dir">📍 ${escapeHtml(manana.direccion || 'Junín de los Andes')}</p>
          </div>
          ${manana.telefono ? `<a href="tel:${escapeHtml(manana.telefono)}" class="btn-action btn-action-call turno-manana-call">📞 Llamar</a>` : ''}
        </div>
      `;
    } else {
      containerManana.innerHTML = '';
    }
  }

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

  const q = String(filter || '').toLowerCase().trim();
  const filtered = allRadios.filter(r =>
    r.nombre.toLowerCase().includes(q) ||
    (r.frecuencia && r.frecuencia.toLowerCase().includes(q)) ||
    (r.ambito && r.ambito.toLowerCase().includes(q))
  );

  if (filtered.length === 0) {
    container.innerHTML = `<p style="text-align:center;color:var(--color-text-muted);padding:20px;">No se encontraron radios.</p>`;
    return;
  }

  const { currentRadio, state } = audioPlayerService.getStatus();

  const renderRadioCard = (radio) => {
    const isPlayingThis = currentRadio?.id === radio.id && state === PlayerState.PLAYING;
    const isLoadingThis = currentRadio?.id === radio.id && state === PlayerState.LOADING;

    return `
      <div class="radio-item ${isPlayingThis ? 'is-playing' : ''}">
        <div class="radio-info" onclick="window.playRadio('${escapeHtml(radio.id)}')" style="cursor:pointer;">
          <img src="${escapeHtml(radio.logo_url || 'icons/icon-192.svg')}" alt="${escapeHtml(radio.nombre)}" class="radio-logo" onerror="this.src='icons/icon-192.svg'"/>
          <div class="radio-meta">
            <h4>${escapeHtml(radio.nombre)}</h4>
            <p>${escapeHtml(radio.frecuencia || 'FM Junín')}</p>
          </div>
        </div>
        <div class="radio-actions">
          <button class="btn-fav ${radio.isFavorite ? 'active' : ''}" onclick="window.toggleFav('${escapeHtml(radio.id)}')" title="Marcar como favorita">
            ★
          </button>
          <button class="btn-play-sm" onclick="window.playRadio('${escapeHtml(radio.id)}')" aria-label="Reproducir ${escapeHtml(radio.nombre)}">
            ${isLoadingThis ? '⏳' : (isPlayingThis ? '⏸' : '▶')}
          </button>
        </div>
      </div>
    `;
  };

  const locales = filtered.filter(r => r.ambito !== 'nacional');
  const nacionales = filtered.filter(r => r.ambito === 'nacional');

  const sections = [];
  if (locales.length > 0) {
    sections.push(`
      <div class="radios-group">
        <h3 class="radios-group-title">🏔️ Radios Locales · Junín de los Andes</h3>
        <div class="cards-grid-2">
          ${locales.map(renderRadioCard).join('')}
        </div>
      </div>
    `);
  }

  if (nacionales.length > 0) {
    sections.push(`
      <div class="radios-group">
        <h3 class="radios-group-title">🇦🇷 Radios Nacionales · Más populares</h3>
        <div class="cards-grid-2">
          ${nacionales.map(renderRadioCard).join('')}
        </div>
      </div>
    `);
  }

  container.innerHTML = sections.join('');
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
        ${aviso.actionTab ? `
          <div style="margin-top:8px;">
            <button type="button" class="aviso-action-btn" onclick="window.goToTab('${escapeHtml(aviso.actionTab)}')">
              ${escapeHtml(aviso.actionLabel || 'Ver más →')}
            </button>
          </div>
        ` : ''}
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
        <button type="button" class="emergencias-more-btn" onclick="window.goToTab('telefonos')">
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

  const hubTelEl = document.getElementById('hub-telefonos-count');
  if (hubTelEl && allTelefonos.length > 0) {
    hubTelEl.textContent = `${allTelefonos.length} números`;
  }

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

  if (allDondeComer.length > 0) {
    const label = `${allDondeComer.length} locales`;
    if (countEl) countEl.textContent = label;
    const hubComerEl = document.getElementById('hub-comer-count');
    if (hubComerEl) hubComerEl.textContent = label;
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

  if (allEstadia.length > 0) {
    const label = `${allEstadia.length} alojamientos`;
    if (countEl) countEl.textContent = label;
    const hubEstadiaEl = document.getElementById('hub-estadia-count');
    if (hubEstadiaEl) hubEstadiaEl.textContent = label;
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

// --- RENDERIZADO: Colectivo Urbano ---
function initTransporte(data, fromCache = false) {
  transporteData = data;
  bindTransporteControls();

  if (!data) {
    const nextList = document.getElementById('transporte-next-list');
    if (nextList) {
      nextList.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:8px 0;">No se pudieron cargar los horarios del colectivo en este momento.</p>`;
    }
    return;
  }

  const argNow = getArgentinaNow();
  if (!transporteScheduleDay) {
    transporteScheduleDay = argNow.isWeekend ? 'finde' : 'habiles';
  }

  renderHeaderBusTicker();
  renderInicioColectivoShortcut();
  renderTransporteEstado(fromCache);
  renderTransporteAlarmsBar();
  renderTransporteNext();
  renderTransporteHorarios();
  renderTransporteParadas();
  renderTransporteBoleto();

  if (isQuickBusModeOpen || pendingQuickModeFromUrl) {
    pendingQuickModeFromUrl = false;
    renderQuickBusOverlay();
  }

  // Si el usuario ya otorgó permisos de notificación y hay un desvío nuevo, avisar una vez
  busNotificationService.notifyDetourIfNew(data.estado);

  if (!transporteTickerStarted) {
    transporteTickerStarted = true;
    // Contador en vivo cada segundo: encabezado + Modo Pantalla Rápida + verificación de alarmas
    setInterval(() => {
      if (!transporteData) return;
      renderHeaderBusTicker();
      if (isQuickBusModeOpen) {
        renderQuickBusLiveGrid();
      }
      busNotificationService.checkDueAlarms(({ title, body }) => {
        showBusToast(title, body, 'alert');
        renderTransporteAlarmsBar();
        renderTransporteNext();
        if (isQuickBusModeOpen) renderQuickBusOverlay();
      });
    }, 1000);

    // Actualización cada minuto de tarjetas completas, alarmas y acceso rápido
    setInterval(() => {
      if (!transporteData) return;
      renderInicioColectivoShortcut();
      renderTransporteAlarmsBar();
      if (currentTab === 'transporte' && !transporteCustomTime && transporteDayMode === 'auto') {
        renderTransporteNext();
      }
      if (isQuickBusModeOpen) {
        renderQuickBusOverlay();
      }
    }, 60 * 1000);
  }
}

function renderHeaderBusTicker() {
  const container = document.getElementById('header-bus-ticker');
  if (!container || !transporteData) return;

  const { ida, vuelta } = getLiveBusTickerData(transporteData);
  if (!ida && !vuelta) {
    container.style.display = 'none';
    return;
  }

  const renderPill = (item, isIda) => {
    if (!item) return '';
    const dirLabel = isIda ? 'Ida → B° Militar' : 'Vuelta → Nehuén Che';
    const isLive = item.status === 'en_curso';
    const subLabel = isLive
      ? `Próx: ${item.stopName}`
      : `Sale: ${item.stopName}`;
    const titleAttr = `${dirLabel} · ${subLabel} (${item.countdown})${item.cocheLabel ? ` · ${item.cocheLabel}` : ''} · Tocá para Pantalla Rápida`;

    return `
      <button type="button" class="header-bus-pill ${isIda ? 'is-ida' : 'is-vuelta'} ${isLive ? 'is-live' : ''}" onclick="window.openQuickBusMode()" title="${escapeHtml(titleAttr)}">
        <div class="header-bus-pill-top">
          <span class="header-bus-dir">
            ${isLive ? '<span class="header-bus-live-dot" aria-hidden="true"></span>' : '🚌'}
            <span class="header-bus-dir-text">${escapeHtml(dirLabel)}</span>
          </span>
          <span class="header-bus-timer">${escapeHtml(item.countdown)}</span>
        </div>
        <div class="header-bus-stop">${escapeHtml(subLabel)}</div>
      </button>
    `;
  };

  container.style.display = 'grid';
  container.innerHTML = `${renderPill(ida, true)}${renderPill(vuelta, false)}`;
}

function bindTransporteControls() {
  const originTabs = document.getElementById('transporte-origin-tabs');
  if (originTabs && !originTabs.dataset.bound) {
    originTabs.dataset.bound = 'true';
    originTabs.querySelectorAll('.origin-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        transporteOrigin = btn.dataset.origin || 'terminal';
        openAlarmPickerId = null;
        originTabs.querySelectorAll('.origin-pill').forEach(b => b.classList.toggle('active', b === btn));
        renderTransporteNext();
      });
    });
  }

  const btnQuickMode = document.getElementById('btn-quick-bus-mode');
  if (btnQuickMode && !btnQuickMode.dataset.bound) {
    btnQuickMode.dataset.bound = 'true';
    btnQuickMode.addEventListener('click', () => openQuickBusMode());
  }

  const btnQuickClose = document.getElementById('btn-quick-close');
  if (btnQuickClose && !btnQuickClose.dataset.bound) {
    btnQuickClose.dataset.bound = 'true';
    btnQuickClose.addEventListener('click', () => closeQuickBusMode());
  }

  const btnQuickFullView = document.getElementById('btn-quick-full-view');
  if (btnQuickFullView && !btnQuickFullView.dataset.bound) {
    btnQuickFullView.dataset.bound = 'true';
    btnQuickFullView.addEventListener('click', () => {
      closeQuickBusMode();
      switchTab('transporte');
    });
  }

  const btnQuickGps = document.getElementById('btn-quick-gps');
  if (btnQuickGps && !btnQuickGps.dataset.bound) {
    btnQuickGps.dataset.bound = 'true';
    btnQuickGps.addEventListener('click', () => handleFindNearestStop(false));
  }

  const btnQuickWake = document.getElementById('btn-quick-wakelock');
  if (btnQuickWake && !btnQuickWake.dataset.bound) {
    btnQuickWake.dataset.bound = 'true';
    if ('wakeLock' in navigator) {
      btnQuickWake.style.display = 'inline-flex';
      btnQuickWake.addEventListener('click', () => toggleQuickWakeLock());
    }
  }

  const quickOrigins = document.getElementById('quick-bus-origins');
  if (quickOrigins && !quickOrigins.dataset.bound) {
    quickOrigins.dataset.bound = 'true';
    quickOrigins.querySelectorAll('.quick-origin-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        quickBusOrigin = btn.dataset.quickOrigin || 'terminal';
        openAlarmPickerId = null;
        quickOrigins.querySelectorAll('.quick-origin-chip').forEach(b => b.classList.toggle('active', b === btn));
        renderQuickBusOverlay();
      });
    });
  }

  const quickOverlay = document.getElementById('quick-bus-overlay');
  if (quickOverlay && !quickOverlay.dataset.bound) {
    quickOverlay.dataset.bound = 'true';
    quickOverlay.addEventListener('click', (e) => {
      if (e.target === quickOverlay) closeQuickBusMode();
    });
  }

  const toggleCustomBtn = document.getElementById('btn-toggle-custom-time');
  const customPanel = document.getElementById('transporte-custom-time-panel');
  const daySelect = document.getElementById('transporte-day-select');
  const timeInput = document.getElementById('transporte-time-input');
  const resetNowBtn = document.getElementById('btn-reset-now');

  if (toggleCustomBtn && !toggleCustomBtn.dataset.bound) {
    toggleCustomBtn.dataset.bound = 'true';
    toggleCustomBtn.addEventListener('click', () => {
      if (!customPanel) return;
      const isHidden = customPanel.style.display === 'none';
      customPanel.style.display = isHidden ? 'flex' : 'none';
      if (isHidden && timeInput && !timeInput.value) {
        timeInput.value = getArgentinaNow().hhmm;
      }
    });
  }

  if (daySelect && !daySelect.dataset.bound) {
    daySelect.dataset.bound = 'true';
    daySelect.addEventListener('change', (e) => {
      transporteDayMode = e.target.value || 'auto';
      renderTransporteNext();
    });
  }

  if (timeInput && !timeInput.dataset.bound) {
    timeInput.dataset.bound = 'true';
    timeInput.addEventListener('change', (e) => {
      transporteCustomTime = e.target.value || null;
      renderTransporteNext();
    });
  }

  if (resetNowBtn && !resetNowBtn.dataset.bound) {
    resetNowBtn.dataset.bound = 'true';
    resetNowBtn.addEventListener('click', () => {
      transporteDayMode = 'auto';
      transporteCustomTime = null;
      if (daySelect) daySelect.value = 'auto';
      if (timeInput) timeInput.value = getArgentinaNow().hhmm;
      renderTransporteNext();
    });
  }

  const btnNearest = document.getElementById('btn-parada-cercana');
  if (btnNearest && !btnNearest.dataset.bound) {
    btnNearest.dataset.bound = 'true';
    btnNearest.addEventListener('click', () => handleFindNearestStop(false));
  }

  const btnMapGps = document.getElementById('btn-map-gps');
  if (btnMapGps && !btnMapGps.dataset.bound) {
    btnMapGps.dataset.bound = 'true';
    btnMapGps.addEventListener('click', () => handleFindNearestStop(true));
  }

  // Sub-pestañas: Horarios / Mapa y Paradas / Boleto
  const subtabs = document.querySelectorAll('.transporte-subtab');
  subtabs.forEach(btn => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = 'true';
    btn.addEventListener('click', () => {
      setTransporteSubtab(btn.dataset.subtab || 'horarios');
    });
  });

  // Switch de día en Horarios
  document.querySelectorAll('.day-switch-btn').forEach(btn => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = 'true';
    btn.addEventListener('click', () => {
      transporteScheduleDay = btn.dataset.scheduleDay || 'habiles';
      transporteFranja = 'todos';
      renderTransporteHorarios();
    });
  });

  // Buscador de paradas
  const searchParadas = document.getElementById('search-paradas');
  if (searchParadas && !searchParadas.dataset.bound) {
    searchParadas.dataset.bound = 'true';
    searchParadas.addEventListener('input', (e) => {
      transporteParadaQuery = e.target.value.trim().toLowerCase();
      renderTransporteParadas();
    });
  }
}

function setTransporteSubtab(subtabId) {
  transporteSubtab = subtabId;
  document.querySelectorAll('.transporte-subtab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.subtab === subtabId);
  });
  document.querySelectorAll('.transporte-subpanel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `transporte-panel-${subtabId}`);
  });

  if (subtabId === 'mapa') {
    ensureTransporteMap().then(() => {
      setTimeout(() => transporteMap?.invalidateSize(), 120);
    });
  }
}

function getCocheBadgeClass(coche) {
  if (!coche) return 'coche-pill-neutral';
  const c = String(coche).toLowerCase();
  if (c === 'a') return 'coche-pill-a';
  if (c === 'b') return 'coche-pill-b';
  if (c === 'refuerzo') return 'coche-pill-refuerzo';
  return 'coche-pill-neutral';
}

function renderInicioColectivoShortcut() {
  const container = document.getElementById('inicio-colectivo-shortcut');
  if (!container || !transporteData) return;

  const { items } = getNextDepartures(transporteData, { punto: 'terminal', mode: 'auto', limit: 1 });
  const next = items[0];
  const estado = transporteData.estado;
  const tieneAlerta = estado && estado.tipo && estado.tipo !== 'normal' && estado.mensaje;

  const summaryHtml = next
    ? `Próximo desde Terminal: <strong>${escapeHtml(next.horaSalida)} hs</strong> (${escapeHtml(next.countdown)}) hacia <strong>${escapeHtml(next.destinoNombre)}</strong>`
    : 'Consultá horarios, paradas cercanas y recorrido en vivo.';

  container.innerHTML = `
    <div class="card inicio-colectivo-card" onclick="if(!event.target.closest('button')) window.goToTab('transporte')" role="button" tabindex="0">
      <div class="inicio-colectivo-left">
        <div class="inicio-colectivo-icon" aria-hidden="true">🚌</div>
        <div>
          <div class="inicio-colectivo-title-row">
            <span class="inicio-colectivo-title">Colectivo Urbano</span>
            ${tieneAlerta ? `<span class="inicio-colectivo-alert-pill">⚠️ ${escapeHtml(estado.tipo === 'desvio' ? 'Desvío activo' : estado.tipo === 'suspendido' ? 'Suspendido' : 'Demoras')}</span>` : ''}
          </div>
          <p class="inicio-colectivo-desc">${summaryHtml}</p>
        </div>
      </div>
      <div class="inicio-colectivo-actions">
        <button type="button" class="inicio-colectivo-quick-btn" onclick="window.openQuickBusMode()">⚡ Pantalla rápida</button>
        <span class="inicio-colectivo-cta">Ver horarios →</span>
      </div>
    </div>
  `;
}

function renderTransporteEstado(fromCache = false) {
  const pill = document.getElementById('transporte-status-pill');
  const banner = document.getElementById('transporte-estado-banner');
  if (!transporteData) return;

  const paradasCount = transporteData.paradas?.length || 0;
  if (pill) {
    const cacheTag = fromCache ? ' · Offline' : '';
    pill.textContent = `${paradasCount} paradas${cacheTag}`;
  }

  if (!banner) return;
  const estado = transporteData.estado;
  if (!estado || !estado.tipo || estado.tipo === 'normal' || !estado.mensaje) {
    banner.innerHTML = '';
    return;
  }

  const isRed = estado.tipo === 'suspendido';
  const titleMap = {
    desvio: 'Servicio con desvío temporal',
    demoras: 'Servicio con demoras',
    suspendido: 'Servicio suspendido'
  };

  banner.innerHTML = `
    <div class="card transporte-alert-banner ${isRed ? 'is-danger' : 'is-warning'}" role="alert">
      <div class="transporte-alert-icon" aria-hidden="true">${isRed ? '🚫' : '🚧'}</div>
      <div>
        <div class="transporte-alert-title">${escapeHtml(titleMap[estado.tipo] || 'Aviso del servicio')}</div>
        <p class="transporte-alert-msg">${escapeHtml(estado.mensaje)}</p>
      </div>
    </div>
  `;
}

function makeDepartureAlarmId(dep) {
  return `${dep.origen}_${dep.destino}_${dep.horaSalida}`;
}

function formatAlarmTriggerTime(ms) {
  return new Date(ms).toLocaleTimeString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function renderTransporteAlarmsBar() {
  const bar = document.getElementById('transporte-alarms-bar');
  if (!bar) return;

  const alarms = busNotificationService.getActiveAlarms();
  const perm = busNotificationService.getPermissionStatus();

  const alarmsHtml = alarms.map(a => {
    const minsLeft = Math.max(1, Math.ceil((a.triggerAtMs - Date.now()) / 60000));
    const triggerHHMM = formatAlarmTriggerTime(a.triggerAtMs);
    return `
      <div class="bus-alarm-active-chip">
        <span>🔔 Aviso activo: <strong>${escapeHtml(a.horaSalida)} hs</strong> (${escapeHtml(a.origenNombre)} → ${escapeHtml(a.destinoNombre)}) · suena a las <strong>${escapeHtml(triggerHHMM)} hs</strong> (en ${minsLeft} min)</span>
        <button type="button" class="bus-alarm-cancel-btn" onclick="window.cancelBusAlarm('${escapeHtml(a.id)}')" aria-label="Cancelar recordatorio">✕ Cancelar</button>
      </div>
    `;
  }).join('');

  let permBanner = '';
  if (perm === 'default') {
    permBanner = `
      <div class="bus-notif-prompt">
        <span>🔔 Activá las notificaciones para recibir avisos antes de que salga tu colectivo o ante desvíos.</span>
        <button type="button" class="btn-enable-notif" onclick="window.enableBusNotifications()">Activar avisos</button>
      </div>
    `;
  } else if (perm === 'denied') {
    permBanner = `
      <div class="bus-notif-status is-muted">
        🔕 Notificaciones del sistema bloqueadas en tu navegador (los recordatorios igual sonarán con la app abierta).
      </div>
    `;
  }

  bar.innerHTML = alarmsHtml + permBanner;
}

function buildAlarmControlHtml(dep, isCustomQuery) {
  if (dep.isTomorrow || isCustomQuery) return '';
  const alarmId = makeDepartureAlarmId(dep);
  latestNextDeparturesMap.set(alarmId, dep);

  const active = busNotificationService.hasAlarm(alarmId);
  if (active) {
    return `
      <div class="next-bus-alarm-row">
        <button type="button" class="btn-bus-alarm is-active" onclick="window.cancelBusAlarm('${escapeHtml(alarmId)}')">
          🔔 Aviso activado · Cancelar
        </button>
      </div>
    `;
  }

  const isPickerOpen = openAlarmPickerId === alarmId;
  const options = [];
  if (dep.diffMin > 5) options.push({ min: 5, label: '5 min antes' });
  if (dep.diffMin > 10) options.push({ min: 10, label: '10 min antes' });
  if (dep.diffMin > 15) options.push({ min: 15, label: '15 min antes' });
  if (options.length === 0) options.push({ min: 0, label: 'Avisar ahora / al salir' });

  return `
    <div class="next-bus-alarm-row">
      <button type="button" class="btn-bus-alarm" onclick="window.toggleAlarmPicker('${escapeHtml(alarmId)}')">
        🔔 Avisarme antes
      </button>
      ${isPickerOpen ? `
        <div class="alarm-lead-options">
          ${options.map(opt => `
            <button type="button" class="alarm-lead-chip" onclick="window.scheduleBusAlarm('${escapeHtml(alarmId)}', ${opt.min})">
              ${escapeHtml(opt.label)}
            </button>
          `).join('')}
        </div>
      ` : ''}
    </div>
  `;
}

function renderTransporteNext() {
  const listEl = document.getElementById('transporte-next-list');
  const ctxEl = document.getElementById('transporte-active-context');
  if (!listEl || !transporteData) return;

  const argNow = getArgentinaNow();
  const customMin = transporteCustomTime ? parseHHMM(transporteCustomTime) : null;
  const isCustomQuery = Boolean(transporteCustomTime) || transporteDayMode !== 'auto';
  const { items, serviceKey, isTomorrowFallback } = getNextDepartures(transporteData, {
    punto: transporteOrigin,
    mode: transporteDayMode,
    timeMinutes: customMin,
    limit: 3
  });

  if (ctxEl) {
    const dayLabel = serviceKey === 'finde' ? 'Sáb, Dom y Feriados' : 'Lunes a viernes';
    const timeLabel = transporteCustomTime ? `${transporteCustomTime} hs` : `${argNow.hhmm} hs`;
    ctxEl.textContent = `${dayLabel} · ${timeLabel}`;
  }

  if (items.length === 0) {
    const extraHint = transporteOrigin === 'san-cabao' && serviceKey === 'finde'
      ? 'La extensión a San Cabao funciona únicamente de lunes a viernes.'
      : 'Probá seleccionando otro día u horario.';
    listEl.innerHTML = `
      <div class="transporte-empty-box">
        <strong>Sin salidas programadas desde este punto</strong>
        <p>${escapeHtml(extraHint)}</p>
      </div>
    `;
    return;
  }

  const tomorrowBanner = isTomorrowFallback
    ? `<div class="transporte-tomorrow-note">🌙 No quedan más salidas por hoy. Estas son las primeras de mañana:</div>`
    : '';

  listEl.innerHTML = tomorrowBanner + items.map((dep, idx) => {
    const isNow = !dep.isTomorrow && dep.diffMin <= 2;
    const isFirst = idx === 0;
    const viaText = dep.viaLabel ? ` · ${dep.viaLabel}` : '';
    const trailSteps = dep.siguientes.slice(0, 4).map(s => `${s.nombre} ${s.hora}`).join(' → ');
    const alarmHtml = buildAlarmControlHtml(dep, isCustomQuery);

    return `
      <div class="next-bus-item ${isFirst ? 'is-primary' : ''}">
        <div class="next-bus-time-col">
          <div class="next-bus-hour">${escapeHtml(dep.horaSalida)}</div>
          <span class="next-bus-countdown ${isNow ? 'is-now' : ''}">${escapeHtml(dep.countdown)}</span>
        </div>

        <div class="next-bus-info-col">
          <div class="next-bus-dest">Hacia ${escapeHtml(dep.destinoNombre)}<span class="next-bus-via">${escapeHtml(viaText)}</span></div>
          <div class="next-bus-badges">
            ${dep.cocheLabel ? `<span class="coche-pill ${getCocheBadgeClass(dep.coche)}">${escapeHtml(dep.cocheLabel)}</span>` : ''}
            ${dep.esSanCabao ? `<span class="coche-pill coche-pill-sancabao">Extensión San Cabao</span>` : ''}
            ${dep.esGirsu ? `<span class="coche-pill coche-pill-girsu">Planta GIRSU</span>` : ''}
            ${dep.esperaEnCabecera ? `<span class="next-bus-wait">⏳ Llega ${escapeHtml(dep.horaLlegada)} y espera</span>` : ''}
          </div>
          ${trailSteps ? `<div class="next-bus-trail">Después: ${escapeHtml(trailSteps)}</div>` : ''}
          ${alarmHtml}
        </div>
      </div>
    `;
  }).join('');
}

// --- MODO PANTALLA RÁPIDA (WIDGET FULL-SCREEN) ---
function openQuickBusMode() {
  const overlay = document.getElementById('quick-bus-overlay');
  if (!overlay) return;
  isQuickBusModeOpen = true;
  quickBusOrigin = transporteOrigin || 'terminal';
  overlay.style.display = 'flex';
  document.body.style.overflow = 'hidden';

  document.querySelectorAll('.quick-origin-chip').forEach(b => {
    b.classList.toggle('active', b.dataset.quickOrigin === quickBusOrigin);
  });

  renderQuickBusOverlay();
}

function closeQuickBusMode() {
  const overlay = document.getElementById('quick-bus-overlay');
  if (overlay) overlay.style.display = 'none';
  isQuickBusModeOpen = false;
  document.body.style.overflow = '';
  releaseQuickWakeLock();
}

async function toggleQuickWakeLock() {
  const btn = document.getElementById('btn-quick-wakelock');
  if (wakeLockSentinel) {
    await releaseQuickWakeLock();
    return;
  }
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    if (btn) {
      btn.classList.add('is-active');
      btn.textContent = '☀️ Pantalla encendida';
    }
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
      if (btn) {
        btn.classList.remove('is-active');
        btn.textContent = '☀️ Pantalla fija';
      }
    });
    showBusToast('☀️ Pantalla fija activada', 'La pantalla no se apagará mientras esperás el colectivo.', 'info');
  } catch (_) {
    showBusToast('Pantalla fija no disponible', 'Tu dispositivo no permitió mantener la pantalla encendida.', 'info');
  }
}

async function releaseQuickWakeLock() {
  if (wakeLockSentinel) {
    try { await wakeLockSentinel.release(); } catch (_) {}
    wakeLockSentinel = null;
  }
  const btn = document.getElementById('btn-quick-wakelock');
  if (btn) {
    btn.classList.remove('is-active');
    btn.textContent = '☀️ Pantalla fija';
  }
}

function renderQuickBusLiveGrid() {
  const grid = document.getElementById('quick-bus-live-grid');
  const clockEl = document.getElementById('quick-bus-clock');
  if (clockEl) {
    clockEl.textContent = `${getArgentinaNow().hhmm} hs`;
  }
  if (!grid || !transporteData) return;

  const { ida, vuelta } = getLiveBusTickerData(transporteData);

  const cardTpl = (item, isIda) => {
    const dirTitle = isIda ? 'IDA → B° Militar' : 'VUELTA → Nehuén Che';
    if (!item) {
      return `
        <div class="quick-counter-card ${isIda ? 'is-ida' : 'is-vuelta'}">
          <div class="quick-counter-dir">${dirTitle}</div>
          <div class="quick-counter-time">--:--</div>
          <div class="quick-counter-stop">Sin servicio programado</div>
        </div>
      `;
    }
    const isLive = item.status === 'en_curso';
    const statusLabel = isLive ? 'EN RECORRIDO · PRÓXIMA PARADA' : 'PRÓXIMA SALIDA';
    const dirKey = isIda ? 'ida' : 'vuelta';
    return `
      <div
        class="quick-counter-card is-clickable-3d ${isIda ? 'is-ida' : 'is-vuelta'} ${isLive ? 'is-live' : ''}"
        role="button"
        tabindex="0"
        onclick="window.openBus3DMap('${dirKey}')"
        onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.openBus3DMap('${dirKey}');}"
      >
        <div class="quick-counter-top">
          <span class="quick-counter-dir">${isLive ? '<span class="header-bus-live-dot"></span>' : '🚌'} ${escapeHtml(dirTitle)}</span>
          ${item.cocheLabel ? `<span class="quick-coche-tag">${escapeHtml(item.cocheLabel)}</span>` : ''}
        </div>
        <div class="quick-counter-time">${escapeHtml(item.countdown)}</div>
        <div class="quick-counter-status">${statusLabel}</div>
        <div class="quick-counter-stop">${escapeHtml(item.stopName)}</div>
        <div class="quick-counter-3d-cta">🗺️ Ver por dónde va en mapa 3D →</div>
      </div>
    `;
  };

  grid.innerHTML = `${cardTpl(ida, true)}${cardTpl(vuelta, false)}`;
}

// --- MAPA 3D ISOMÉTRICO EN VIVO (COCHE A / COCHE B) ---
let bus3DActiveDirection = 'ida';
let bus3DRefreshTimer = null;

function updateBus3DHudAndMarker(flyToBus = false) {
  if (!transporteData) return;
  const tracking = getBus3DTrackingData(transporteData, bus3DActiveDirection);
  if (!tracking) return;

  const isIda = tracking.direction === 'ida';
  const btnIda = document.getElementById('btn-bus3d-ida');
  const btnVuelta = document.getElementById('btn-bus3d-vuelta');
  if (btnIda) btnIda.classList.toggle('active', isIda);
  if (btnVuelta) btnVuelta.classList.toggle('active', !isIda);

  const statusEl = document.getElementById('bus3d-hud-status');
  const titleEl = document.getElementById('bus3d-hud-title');
  const countEl = document.getElementById('bus3d-hud-countdown');
  const stopsEl = document.getElementById('bus3d-hud-stops');

  if (statusEl) {
    statusEl.textContent = tracking.status === 'en_curso'
      ? `🟢 EN RECORRIDO · ${tracking.cocheLabel}`
      : `🕒 PRÓXIMA SALIDA (${tracking.horaSalida} hs) · ${tracking.cocheLabel}`;
    statusEl.classList.toggle('is-live', tracking.status === 'en_curso');
  }
  if (titleEl) {
    titleEl.textContent = isIda ? 'Ida hacia Barrio Militar' : 'Vuelta hacia Nehuén Che';
  }
  if (countEl) {
    countEl.textContent = tracking.countdown;
  }
  if (stopsEl) {
    stopsEl.innerHTML = `
      <span class="bus3d-stop-chip"><strong>Desde:</strong> ${escapeHtml(tracking.prevStopName)}</span>
      <span class="bus3d-stop-arrow">→</span>
      <span class="bus3d-stop-chip is-next"><strong>Próxima:</strong> ${escapeHtml(tracking.nextStopName)}</span>
    `;
  }

  bus3dMapService.update(tracking, flyToBus);
}

async function openBus3DMap(direction = 'ida') {
  const overlay = document.getElementById('bus-3d-overlay');
  if (!overlay || !transporteData) return;

  bus3DActiveDirection = direction === 'vuelta' ? 'vuelta' : 'ida';
  overlay.style.display = 'flex';
  document.body.style.overflow = 'hidden';

  const tracking = getBus3DTrackingData(transporteData, bus3DActiveDirection);
  updateBus3DHudAndMarker(false);

  try {
    await bus3dMapService.init('bus-3d-map', tracking);
    setTimeout(() => {
      bus3dMapService.resize();
      updateBus3DHudAndMarker(true);
    }, 150);
  } catch (err) {
    const statusEl = document.getElementById('bus3d-hud-status');
    if (statusEl) statusEl.textContent = `⚠️ ${err.message}`;
  }

  if (bus3DRefreshTimer) clearInterval(bus3DRefreshTimer);
  bus3DRefreshTimer = setInterval(() => {
    const ov = document.getElementById('bus-3d-overlay');
    if (ov && ov.style.display !== 'none') {
      updateBus3DHudAndMarker(false);
    }
  }, 2000);
}

function closeBus3DMap() {
  const overlay = document.getElementById('bus-3d-overlay');
  if (overlay) overlay.style.display = 'none';
  if (bus3DRefreshTimer) {
    clearInterval(bus3DRefreshTimer);
    bus3DRefreshTimer = null;
  }
  if (!isQuickBusModeOpen) {
    document.body.style.overflow = '';
  }
}

window.openBus3DMap = (dir) => openBus3DMap(dir);
window.closeBus3DMap = () => closeBus3DMap();
window.switchBus3DDirection = (dir) => {
  bus3DActiveDirection = dir === 'vuelta' ? 'vuelta' : 'ida';
  updateBus3DHudAndMarker(true);
};
window.recenterBus3DMap = () => bus3dMapService.recenter();

function renderQuickBusOverlay() {
  if (!isQuickBusModeOpen) return;
  const grid = document.getElementById('quick-bus-live-grid');
  const detourEl = document.getElementById('quick-bus-detour');
  const depEl = document.getElementById('quick-bus-departure-card');
  const alarmsEl = document.getElementById('quick-bus-alarms');

  if (!transporteData) {
    if (grid) grid.innerHTML = `<div class="quick-loading">Cargando horarios en vivo...</div>`;
    return;
  }

  renderQuickBusLiveGrid();

  // Desvío activo
  if (detourEl) {
    const estado = transporteData.estado;
    if (estado && estado.tipo && estado.tipo !== 'normal' && estado.mensaje) {
      detourEl.innerHTML = `
        <div class="quick-detour-pill">
          <span>${estado.tipo === 'suspendido' ? '🚫' : '🚧'}</span>
          <span><strong>${escapeHtml(estado.tipo === 'desvio' ? 'Desvío activo:' : 'Aviso:')}</strong> ${escapeHtml(estado.mensaje)}</span>
        </div>
      `;
    } else {
      detourEl.innerHTML = '';
    }
  }

  // Próxima salida desde la cabecera seleccionada
  if (depEl) {
    const { items } = getNextDepartures(transporteData, { punto: quickBusOrigin, mode: 'auto', limit: 1 });
    const dep = items[0];
    if (!dep) {
      depEl.innerHTML = `<div class="quick-dep-empty">Sin salidas programadas desde este punto hoy.</div>`;
    } else {
      const alarmHtml = buildAlarmControlHtml(dep, false);
      depEl.innerHTML = `
        <div class="quick-dep-card">
          <div class="quick-dep-main">
            <div>
              <div class="quick-dep-hour">${escapeHtml(dep.horaSalida)} hs <span class="quick-dep-count">${escapeHtml(dep.countdown)}</span></div>
              <div class="quick-dep-dest">Hacia ${escapeHtml(dep.destinoNombre)}${dep.viaLabel ? ` · ${escapeHtml(dep.viaLabel)}` : ''}</div>
            </div>
            ${dep.cocheLabel ? `<span class="quick-coche-tag">${escapeHtml(dep.cocheLabel)}</span>` : ''}
          </div>
          ${alarmHtml}
        </div>
      `;
    }
  }

  // Recordatorios activos dentro del overlay
  if (alarmsEl) {
    const alarms = busNotificationService.getActiveAlarms();
    if (alarms.length === 0) {
      alarmsEl.innerHTML = '';
    } else {
      alarmsEl.innerHTML = alarms.map(a => {
        const triggerHHMM = formatAlarmTriggerTime(a.triggerAtMs);
        return `
          <div class="quick-alarm-row">
            <span>🔔 Aviso a las <strong>${escapeHtml(triggerHHMM)} hs</strong> (${escapeHtml(a.horaSalida)} · ${escapeHtml(a.origenNombre)} → ${escapeHtml(a.destinoNombre)})</span>
            <button type="button" class="quick-alarm-cancel" onclick="window.cancelBusAlarm('${escapeHtml(a.id)}')">✕</button>
          </div>
        `;
      }).join('');
    }
  }
}

function showBusToast(title, body = '', tone = 'info') {
  const container = document.getElementById('bus-toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `bus-toast is-${tone}`;
  toast.innerHTML = `
    <div class="bus-toast-content">
      <div class="bus-toast-title">${escapeHtml(title)}</div>
      ${body ? `<div class="bus-toast-body">${escapeHtml(body)}</div>` : ''}
    </div>
    <button type="button" class="bus-toast-close" aria-label="Cerrar aviso">✕</button>
  `;

  toast.querySelector('.bus-toast-close')?.addEventListener('click', () => toast.remove());
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('is-hiding');
    setTimeout(() => toast.remove(), 250);
  }, tone === 'alert' ? 9000 : 4200);
}

function renderTransporteHorarios() {
  const listEl = document.getElementById('transporte-horarios-list');
  const franjaBar = document.getElementById('transporte-franja-bar');
  if (!listEl || !transporteData) return;

  const dayKey = transporteScheduleDay || (getArgentinaNow().isWeekend ? 'finde' : 'habiles');
  const habilesCount = transporteData.servicios?.habiles?.vueltas?.length || 0;
  const findeCount = transporteData.servicios?.finde?.vueltas?.length || 0;

  document.querySelectorAll('.day-switch-btn').forEach(btn => {
    const key = btn.dataset.scheduleDay;
    btn.classList.toggle('active', key === dayKey);
    if (key === 'habiles') btn.textContent = `Lunes a viernes (${habilesCount})`;
    if (key === 'finde') btn.textContent = `Sáb, Dom y Feriados (${findeCount})`;
  });

  // Filtros de franja horaria
  if (franjaBar) {
    const filters = [
      { id: 'todos', label: 'Todos' },
      { id: 'manana', label: '🌅 Mañana (hasta 12h)' },
      { id: 'tarde', label: '☀️ Tarde (12h a 19h)' },
      { id: 'noche', label: '🌙 Noche (desde 19h)' }
    ];
    if (dayKey === 'habiles') {
      filters.push({ id: 'san-cabao', label: '🏔️ San Cabao' });
    }

    franjaBar.innerHTML = filters.map(f => `
      <button type="button" class="rubro-chip ${transporteFranja === f.id ? 'active' : ''}" data-franja="${f.id}">
        ${f.label}
      </button>
    `).join('');

    franjaBar.querySelectorAll('.rubro-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        transporteFranja = btn.dataset.franja || 'todos';
        renderTransporteHorarios();
      });
    });
  }

  const vueltas = transporteData.servicios?.[dayKey]?.vueltas || [];
  const puntosMap = transporteData.puntos || {};
  const argNow = getArgentinaNow();
  const isTodayMode = (dayKey === 'finde') === argNow.isWeekend;

  // Encontrar la primera vuelta que todavía no terminó (para resaltar PRÓXIMO)
  let nextHighlightIdx = -1;
  if (isTodayMode) {
    vueltas.forEach((v, idx) => {
      if (nextHighlightIdx !== -1) return;
      const tl = normalizeVueltaTimeline(v);
      const startMin = tl[0]?.depMin ?? 0;
      if (startMin >= argNow.minutesOfDay) {
        nextHighlightIdx = idx;
      }
    });
  }

  const filtered = vueltas
    .map((v, idx) => ({ v, idx, tl: normalizeVueltaTimeline(v) }))
    .filter(({ tl }) => {
      const startMin = tl[0]?.depMin ?? 0;
      if (transporteFranja === 'manana') return startMin < 12 * 60;
      if (transporteFranja === 'tarde') return startMin >= 12 * 60 && startMin < 19 * 60;
      if (transporteFranja === 'noche') return startMin >= 19 * 60;
      if (transporteFranja === 'san-cabao') return tl.some(s => s.punto === 'san-cabao');
      return true;
    });

  if (filtered.length === 0) {
    listEl.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:10px;">No hay servicios en esta franja horaria.</p>`;
    return;
  }

  listEl.innerHTML = filtered.map(({ v, idx, tl }) => {
    const first = tl[0];
    const last = tl[tl.length - 1];
    const cocheLabel = formatCocheLabel(v.coche);
    const hasSanCabao = tl.some(s => s.punto === 'san-cabao');
    const hasGirsu = tl.some(s => s.punto === 'planta-girsu');
    const isNext = idx === nextHighlightIdx;

    const stepsHtml = tl.map((step, sIdx) => {
      const nombre = puntosMap[step.punto] || step.punto;
      const via = step.por ? formatViaLabel(step.por) : '';
      const timeTxt = step.sale && step.sale !== step.hora
        ? `${step.hora} → sale ${step.sale}`
        : step.hora;
      const arrow = sIdx > 0
        ? `<span class="trip-step-arrow" aria-hidden="true">→${via ? ` <small>${escapeHtml(via)}</small>` : ''}</span>`
        : '';
      return `
        ${arrow}
        <span class="trip-step-pill ${step.punto === 'san-cabao' ? 'is-sancabao' : ''} ${step.punto === 'planta-girsu' ? 'is-girsu' : ''}">
          <strong>${escapeHtml(nombre)}</strong> ${escapeHtml(timeTxt)}
        </span>
      `;
    }).join('');

    return `
      <div class="card trip-card ${isNext ? 'is-next-trip' : ''}">
        <div class="trip-card-head">
          <div class="trip-time-range">
            <span>${escapeHtml(first?.hora || '')} a ${escapeHtml(last?.hora || '')} hs</span>
            ${isNext ? `<span class="trip-next-badge">PRÓXIMO</span>` : ''}
          </div>
          <div class="trip-badges">
            ${cocheLabel ? `<span class="coche-pill ${getCocheBadgeClass(v.coche)}">${escapeHtml(cocheLabel)}</span>` : ''}
            ${hasSanCabao ? `<span class="coche-pill coche-pill-sancabao">San Cabao</span>` : ''}
            ${hasGirsu ? `<span class="coche-pill coche-pill-girsu">Planta GIRSU</span>` : ''}
          </div>
        </div>
        <div class="trip-steps-chain">${stepsHtml}</div>
      </div>
    `;
  }).join('');
}

function renderTransporteParadas() {
  const container = document.getElementById('transporte-paradas-list');
  if (!container || !transporteData) return;

  const paradas = transporteData.paradas || [];
  const sectores = transporteData.sectores || [];
  const q = transporteParadaQuery;

  const grouped = sectores
    .map(sec => {
      const items = paradas.filter(p => {
        if (p.sectorClave !== sec.clave) return false;
        if (!q) return true;
        const hay = `${p.nombre} ${p.referencia} ${p.sectorNombre}`.toLowerCase();
        return hay.includes(q);
      });
      return { ...sec, items };
    })
    .filter(sec => sec.items.length > 0);

  if (grouped.length === 0) {
    container.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:10px;">No se encontraron paradas con ese nombre o calle.</p>`;
    return;
  }

  container.innerHTML = grouped.map((sec, idx) => `
    <details class="card sector-accordion" ${q || idx === 0 ? 'open' : ''}>
      <summary class="sector-summary">
        <span class="sector-title">${escapeHtml(sec.nombre)}</span>
        <span class="sector-count">${sec.items.length} ${sec.items.length === 1 ? 'parada' : 'paradas'}</span>
      </summary>
      <div class="sector-stops-list">
        ${sec.items.map(p => {
          const walkUrl = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}&travelmode=walking`;
          return `
            <div class="stop-row">
              <div class="stop-row-info" onclick="window.focusTransporteStop('${escapeHtml(p.id)}')" role="button" tabindex="0">
                <div class="stop-row-name">
                  ${p.cabecera ? '<span class="stop-cabecera-dot" title="Cabecera">●</span>' : ''}
                  ${escapeHtml(p.nombre)}
                </div>
                ${p.referencia ? `<div class="stop-row-ref">${escapeHtml(p.referencia)}</div>` : ''}
              </div>
              <div class="stop-row-actions">
                <button type="button" class="btn-stop-mini" onclick="window.focusTransporteStop('${escapeHtml(p.id)}')">🗺️ Ver</button>
                <a href="${walkUrl}" target="_blank" rel="noopener" class="btn-stop-mini btn-stop-walk">🚶 Ir</a>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </details>
  `).join('');
}

function renderTransporteBoleto() {
  const container = document.getElementById('transporte-boleto-content');
  if (!container || !transporteData?.boleto) return;

  const { empresa, resumen, tarifas, emision, recarga, faqs } = transporteData.boleto;

  const tarifasHtml = (tarifas || []).map(t => {
    const isFree = t.precio === '$0' || /gratis/i.test(t.precio);
    return `
      <div class="fare-box ${isFree ? 'is-free' : ''}">
        <span class="fare-label">${escapeHtml(t.concepto)}</span>
        <div class="fare-price">${isFree ? 'Gratis' : escapeHtml(t.precio)}</div>
        ${t.nota ? `<span class="fare-note">${escapeHtml(t.nota)}</span>` : `<span class="fare-note">Tarifa única</span>`}
      </div>
    `;
  }).join('');

  const lugaresHtml = (emision?.lugares || []).map(l => {
    const mapUrl = `https://www.google.com/maps/search/?api=1&query=${l.lat},${l.lon}`;
    return `
      <div class="boleto-place-row">
        <div>
          <div class="boleto-place-name">${escapeHtml(l.nombre)}</div>
          <div class="boleto-place-addr">📍 ${escapeHtml(l.direccion)}</div>
        </div>
        <a href="${mapUrl}" target="_blank" rel="noopener" class="btn-stop-mini btn-stop-walk">🗺️ Mapa</a>
      </div>
    `;
  }).join('');

  const recargaHtml = (recarga || []).map(r => `<span class="recarga-pill">💳 ${escapeHtml(r)}</span>`).join('');

  const faqsHtml = (faqs || []).length > 0
    ? `
      <div class="card boleto-card">
        <h3 class="transporte-section-title">Preguntas frecuentes</h3>
        ${faqs.map(f => `
          <div class="faq-item">
            <div class="faq-q">❓ ${escapeHtml(f.pregunta)}</div>
            <p class="faq-a">${escapeHtml(f.respuesta)}</p>
          </div>
        `).join('')}
      </div>
    `
    : '';

  container.innerHTML = `
    <div class="card boleto-card">
      <div class="boleto-head">
        <h3 class="transporte-section-title">Valor del boleto</h3>
        <span class="coche-pill coche-pill-neutral">${escapeHtml(empresa || 'Expreso Colonia')}</span>
      </div>
      <p class="boleto-intro">${escapeHtml(resumen || '')}</p>
      <div class="fares-grid">${tarifasHtml}</div>
    </div>

    <div class="card boleto-card">
      <h3 class="transporte-section-title">Dónde sacar la tarjeta</h3>
      <p class="boleto-hours">🕒 ${escapeHtml(emision?.horarios || '')}</p>
      <div class="boleto-places-list">${lugaresHtml}</div>
      ${emision?.notaDescuento ? `<p class="boleto-tip">ℹ️ ${escapeHtml(emision.notaDescuento)}</p>` : ''}
    </div>

    <div class="card boleto-card">
      <h3 class="transporte-section-title">Puntos de recarga en Junín de los Andes</h3>
      <div class="recarga-pills">${recargaHtml}</div>
    </div>

    ${faqsHtml}
  `;
}

function loadLeafletAssets() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletLoadPromise) return leafletLoadPromise;

  leafletLoadPromise = new Promise((resolve, reject) => {
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }

    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
    script.async = true;
    script.onload = () => resolve(window.L);
    script.onerror = () => reject(new Error('No se pudo cargar el mapa interactivo'));
    document.head.appendChild(script);
  });

  return leafletLoadPromise;
}

function buildStopPopupHtml(parada) {
  const estimates = estimateStopDepartures(transporteData, parada, { mode: 'auto', limit: 3 });
  const walkUrl = `https://www.google.com/maps/dir/?api=1&destination=${parada.lat},${parada.lon}&travelmode=walking`;

  const timesHtml = estimates.length > 0
    ? `
      <div class="map-popup-times">
        <div class="map-popup-times-label">Próximos pasos${estimates[0].aproximado ? ' (aprox.)' : ''}:</div>
        ${estimates.map(e => `
          <div class="map-popup-time-row">
            <strong>${e.aproximado ? '~' : ''}${escapeHtml(e.horaSalida)}</strong>
            <span>${escapeHtml(e.countdown)} · hacia ${escapeHtml(e.destinoNombre)}</span>
          </div>
        `).join('')}
      </div>
    `
    : `<div class="map-popup-times-label">Consultá los horarios generales en la pestaña Horarios.</div>`;

  return `
    <div class="map-stop-popup">
      <div class="map-popup-sector">${escapeHtml(parada.sectorNombre)}</div>
      <div class="map-popup-title">${escapeHtml(parada.nombre)}</div>
      ${parada.referencia ? `<div class="map-popup-ref">${escapeHtml(parada.referencia)}</div>` : ''}
      ${timesHtml}
      <a href="${walkUrl}" target="_blank" rel="noopener" class="map-popup-walk-btn">🚶 Cómo llegar caminando</a>
    </div>
  `;
}

async function ensureTransporteMap() {
  const mapEl = document.getElementById('transporte-map');
  if (!mapEl || !transporteData) return null;
  if (transporteMap) return transporteMap;

  try {
    const L = await loadLeafletAssets();
    transporteMap = L.map(mapEl, { zoomControl: true }).setView([-39.9505, -71.0735], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap'
    }).addTo(transporteMap);

    // Dibujar recorridos GeoJSON
    let geoLayer = null;
    if (transporteData.recorridos && Array.isArray(transporteData.recorridos.features)) {
      const routeStyles = {
        linea: { color: '#0F4C81', weight: 4.5, opacity: 0.9 },
        'acceso-terminal': { color: '#0284C7', weight: 3.5, opacity: 0.85, dashArray: '6 5' },
        'san-cabao': { color: '#7C3AED', weight: 3.8, opacity: 0.85 },
        'acceso-girsu': { color: '#D97706', weight: 3.5, opacity: 0.85, dashArray: '6 5' }
      };

      geoLayer = L.geoJSON(transporteData.recorridos, {
        style: (feature) => routeStyles[feature?.properties?.id] || { color: '#0F4C81', weight: 4 }
      }).addTo(transporteMap);

      const bounds = geoLayer.getBounds();
      if (bounds && bounds.isValid()) {
        transporteMap.fitBounds(bounds, { padding: [24, 24] });
      }
    }

    // Dibujar marcadores de las 51 paradas
    transporteMapMarkers.clear();
    (transporteData.paradas || []).forEach(p => {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
      const isCabecera = Boolean(p.cabecera);
      const marker = L.circleMarker([p.lat, p.lon], {
        radius: isCabecera ? 8 : 5.5,
        fillColor: isCabecera ? '#0F4C81' : '#FFFFFF',
        color: p.extension ? '#7C3AED' : '#0F4C81',
        weight: isCabecera ? 3 : 2.2,
        opacity: 1,
        fillOpacity: 1
      }).addTo(transporteMap);

      marker.bindPopup(() => buildStopPopupHtml(p), {
        maxWidth: 260,
        autoPanPaddingTopLeft: [18, 28],
        autoPanPaddingBottomRight: [18, 18]
      });
      transporteMapMarkers.set(p.id, { marker, parada: p });
    });

    // Tocar cualquier punto del mapa busca la parada más cercana a ese lugar
    transporteMap.on('click', (e) => {
      const nearest = findNearestStop(transporteData.paradas, e.latlng.lat, e.latlng.lng);
      if (nearest) {
        applyNearestStopResult({ ...nearest, userLat: e.latlng.lat, userLon: e.latlng.lng }, true);
      }
    });

    if (transporteNearest) {
      drawUserNearestOnMap(transporteNearest);
    }

    return transporteMap;
  } catch (err) {
    console.warn('[TransporteMap] Error inicializando Leaflet:', err.message);
    mapEl.innerHTML = `<p style="padding:16px;font-size:13px;color:var(--color-text-muted);">No se pudo cargar el mapa en este momento. Podés consultar las paradas en la lista de abajo.</p>`;
    return null;
  }
}

function drawUserNearestOnMap(nearest) {
  if (!transporteMap || !window.L || !nearest) return;
  const L = window.L;

  if (transporteUserLayer) {
    transporteMap.removeLayer(transporteUserLayer);
  }

  const group = L.layerGroup();
  const userPos = [nearest.userLat, nearest.userLon];
  const stopPos = [nearest.parada.lat, nearest.parada.lon];

  L.circleMarker(userPos, {
    radius: 7,
    fillColor: '#16A34A',
    color: '#FFFFFF',
    weight: 2.5,
    fillOpacity: 1
  }).bindTooltip('Tu ubicación', { direction: 'top' }).addTo(group);

  L.polyline([userPos, stopPos], {
    color: '#16A34A',
    weight: 3,
    dashArray: '6 6',
    opacity: 0.9
  }).addTo(group);

  group.addTo(transporteMap);
  transporteUserLayer = group;

  const bounds = L.latLngBounds([userPos, stopPos]).pad(0.35);
  transporteMap.fitBounds(bounds, { maxZoom: 16 });

  const entry = transporteMapMarkers.get(nearest.parada.id);
  if (entry) {
    entry.marker.openPopup();
  }
}

function applyNearestStopResult(nearest, focusMap = false) {
  transporteNearest = nearest;
  const box = document.getElementById('transporte-nearest-result');
  const quickBox = document.getElementById('quick-bus-nearest-box');

  if (nearest) {
    const p = nearest.parada;
    const distLabel = nearest.distanceMeters >= 1000
      ? `${(nearest.distanceMeters / 1000).toFixed(1)} km`
      : `${nearest.distanceMeters} m`;
    const walkUrl = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}&travelmode=walking`;
    const est = estimateStopDepartures(transporteData, p, { mode: 'auto', limit: 2 });
    const estHtml = est.length > 0
      ? `<div class="nearest-est-line">🚌 Próximo${est[0].aproximado ? ' aprox.' : ''}: <strong>${escapeHtml(est[0].horaSalida)} hs</strong> (${escapeHtml(est[0].countdown)}) hacia ${escapeHtml(est[0].destinoNombre)}</div>`
      : '';

    const cardHtml = `
      <div class="nearest-stop-card">
        <div class="nearest-stop-top">
          <div>
            <span class="nearest-kicker">📍 Parada más cercana · a ${escapeHtml(distLabel)} (~${nearest.walkMinutes} min a pie)</span>
            <div class="nearest-stop-name">${escapeHtml(p.nombre)}</div>
            ${p.referencia ? `<div class="nearest-stop-ref">${escapeHtml(p.referencia)} · ${escapeHtml(p.sectorNombre)}</div>` : ''}
            ${estHtml}
          </div>
        </div>
        <div class="nearest-stop-actions">
          <a href="${walkUrl}" target="_blank" rel="noopener" class="btn-action btn-action-maps">🚶 Cómo llegar</a>
          <button type="button" class="btn-action btn-action-call" onclick="window.focusTransporteStop('${escapeHtml(p.id)}')">🗺️ Ver en mapa</button>
        </div>
      </div>
    `;

    if (box) {
      box.style.display = 'block';
      box.innerHTML = cardHtml;
    }
    if (quickBox && isQuickBusModeOpen) {
      quickBox.style.display = 'block';
      quickBox.innerHTML = cardHtml;
    }
  }

  if (focusMap && transporteMap) {
    drawUserNearestOnMap(nearest);
  }
}

function handleFindNearestStop(openMapAfter = false) {
  if (!transporteData?.paradas?.length) return;
  const targetBox = isQuickBusModeOpen
    ? document.getElementById('quick-bus-nearest-box')
    : document.getElementById('transporte-nearest-result');

  if (!navigator.geolocation) {
    if (targetBox) {
      targetBox.style.display = 'block';
      targetBox.innerHTML = `<div class="nearest-stop-error">Tu navegador no soporta ubicación GPS. Podés tocar cualquier lugar del mapa para encontrar la parada más cercana.</div>`;
    }
    return;
  }

  if (targetBox) {
    targetBox.style.display = 'block';
    targetBox.innerHTML = `<div class="nearest-stop-loading">📡 Buscando tu parada más cercana...</div>`;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      const nearest = findNearestStop(transporteData.paradas, latitude, longitude);
      if (!nearest) return;
      const result = { ...nearest, userLat: latitude, userLon: longitude };
      applyNearestStopResult(result, openMapAfter);
      if (openMapAfter) {
        closeQuickBusMode();
        setTransporteSubtab('mapa');
        ensureTransporteMap().then(() => drawUserNearestOnMap(result));
      }
    },
    () => {
      if (targetBox) {
        targetBox.style.display = 'block';
        targetBox.innerHTML = `<div class="nearest-stop-error">No pudimos acceder a tu ubicación. Activá el GPS o abrí <strong>Mapa y Paradas</strong> y tocá tu ubicación en el mapa.</div>`;
      }
    },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
  );
}

// --- RENDERIZADO Y LÓGICA: Incidencias Ciudadanas Anónimas ---
function initIncidencias() {
  renderIncidenciaCategorias();
  renderIncidenciaHistory();

  const form = document.getElementById('form-incidencia');
  const camInput = document.getElementById('incidencia-foto-camara');
  const galInput = document.getElementById('incidencia-foto-galeria');
  const btnSacar = document.getElementById('btn-inc-sacar-foto');
  const btnSubir = document.getElementById('btn-inc-subir-foto');
  const btnQuitar = document.getElementById('btn-inc-quitar-foto');
  const btnGps = document.getElementById('btn-inc-gps');

  if (btnSacar && camInput && !btnSacar.dataset.bound) {
    btnSacar.dataset.bound = 'true';
    btnSacar.addEventListener('click', () => camInput.click());
  }

  if (btnSubir && galInput && !btnSubir.dataset.bound) {
    btnSubir.dataset.bound = 'true';
    btnSubir.addEventListener('click', () => galInput.click());
  }

  if (camInput && !camInput.dataset.bound) {
    camInput.dataset.bound = 'true';
    camInput.addEventListener('change', (e) => handleIncidenciaPhotoChange(e.target.files?.[0]));
  }

  if (galInput && !galInput.dataset.bound) {
    galInput.dataset.bound = 'true';
    galInput.addEventListener('change', (e) => handleIncidenciaPhotoChange(e.target.files?.[0]));
  }

  if (btnQuitar && !btnQuitar.dataset.bound) {
    btnQuitar.dataset.bound = 'true';
    btnQuitar.addEventListener('click', clearIncidenciaPhoto);
  }

  if (btnGps && !btnGps.dataset.bound) {
    btnGps.dataset.bound = 'true';
    btnGps.addEventListener('click', handleIncidenciaGps);
  }

  if (form && !form.dataset.bound) {
    form.dataset.bound = 'true';
    form.addEventListener('submit', handleIncidenciaSubmit);
  }
}

function renderIncidenciaCategorias() {
  const container = document.getElementById('incidencia-categorias');
  if (!container) return;

  container.innerHTML = INCIDENCIA_CATEGORIAS.map(cat => `
    <button
      type="button"
      class="inc-cat-chip ${incSelectedCategoria === cat.id ? 'active' : ''}"
      data-inc-cat="${escapeHtml(cat.id)}"
      role="radio"
      aria-checked="${incSelectedCategoria === cat.id ? 'true' : 'false'}"
    >
      <span aria-hidden="true">${cat.icon}</span>
      <span>${escapeHtml(cat.label)}</span>
    </button>
  `).join('');

  container.querySelectorAll('.inc-cat-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      incSelectedCategoria = btn.dataset.incCat || INCIDENCIA_CATEGORIAS[0].id;
      renderIncidenciaCategorias();
    });
  });
}

function showIncidenciaError(msg) {
  const errEl = document.getElementById('incidencia-form-error');
  if (!errEl) return;
  if (!msg) {
    errEl.style.display = 'none';
    errEl.textContent = '';
    return;
  }
  errEl.textContent = `⚠️ ${msg}`;
  errEl.style.display = 'block';
  errEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function handleIncidenciaPhotoChange(file) {
  if (!file) return;
  showIncidenciaError('');

  const picker = document.getElementById('incidencia-foto-picker');
  const preview = document.getElementById('incidencia-foto-preview');
  const imgEl = document.getElementById('incidencia-foto-img');
  const metaEl = document.getElementById('incidencia-foto-meta');

  try {
    if (metaEl) metaEl.textContent = 'Optimizando foto...';
    const compressed = await compressImageFile(file, 1024, 0.74);
    incPhotoDataUrl = compressed.dataUrl;
    incPhotoMeta = `Foto adjunta (${compressed.approxKB} KB)`;

    if (imgEl) imgEl.src = incPhotoDataUrl;
    if (metaEl) metaEl.textContent = `✅ ${incPhotoMeta}`;
    if (picker) picker.style.display = 'none';
    if (preview) preview.style.display = 'block';
  } catch (err) {
    clearIncidenciaPhoto();
    showIncidenciaError(err.message || 'No se pudo cargar la foto seleccionada.');
  }
}

function clearIncidenciaPhoto() {
  incPhotoDataUrl = null;
  incPhotoMeta = '';
  const camInput = document.getElementById('incidencia-foto-camara');
  const galInput = document.getElementById('incidencia-foto-galeria');
  const picker = document.getElementById('incidencia-foto-picker');
  const preview = document.getElementById('incidencia-foto-preview');
  const imgEl = document.getElementById('incidencia-foto-img');

  if (camInput) camInput.value = '';
  if (galInput) galInput.value = '';
  if (imgEl) imgEl.src = '';
  if (preview) preview.style.display = 'none';
  if (picker) picker.style.display = 'grid';
}

function renderIncidenciaGpsStatus(state, message = '') {
  const box = document.getElementById('incidencia-gps-status');
  const btn = document.getElementById('btn-inc-gps');
  if (!box) return;

  if (state === 'idle') {
    box.style.display = 'none';
    box.innerHTML = '';
    if (btn) {
      btn.classList.remove('is-captured');
      btn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><polygon points="3 11 22 2 13 21 11 13 3 11"></polygon></svg>
        <span>Usar mi ubicación actual</span>
      `;
    }
    return;
  }

  if (state === 'loading') {
    box.style.display = 'block';
    box.className = 'inc-gps-status is-loading';
    box.innerHTML = `<span>📡 Obteniendo tu ubicación GPS...</span>`;
    return;
  }

  if (state === 'error') {
    box.style.display = 'block';
    box.className = 'inc-gps-status is-error';
    box.innerHTML = `<span>⚠️ ${escapeHtml(message)}</span>`;
    return;
  }

  if (state === 'ready' && incGpsCoords) {
    const latStr = incGpsCoords.lat.toFixed(5);
    const lonStr = incGpsCoords.lon.toFixed(5);
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${latStr},${lonStr}`;
    box.style.display = 'flex';
    box.className = 'inc-gps-status is-ready';
    box.innerHTML = `
      <div>
        <strong>📍 Ubicación capturada</strong>
        <div class="inc-gps-coords">${latStr}, ${lonStr} · <a href="${mapsUrl}" target="_blank" rel="noopener">Ver en mapa</a></div>
      </div>
      <button type="button" class="inc-gps-clear" onclick="window.clearIncidenciaGps()">✕ Quitar</button>
    `;
    if (btn) {
      btn.classList.add('is-captured');
      btn.innerHTML = `<span>✅ Ubicación actual cargada (actualizar)</span>`;
    }
  }
}

function handleIncidenciaGps() {
  showIncidenciaError('');
  if (!navigator.geolocation) {
    renderIncidenciaGpsStatus('error', 'Tu navegador no soporta GPS. Escribí la dirección arriba.');
    return;
  }

  renderIncidenciaGpsStatus('loading');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      incGpsCoords = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude
      };
      renderIncidenciaGpsStatus('ready');
    },
    () => {
      incGpsCoords = null;
      renderIncidenciaGpsStatus('error', 'No pudimos obtener tu ubicación. Activá el GPS o escribí la dirección arriba.');
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
  );
}

async function handleIncidenciaSubmit(e) {
  e.preventDefault();
  if (incSubmitting) return;
  showIncidenciaError('');

  const descEl = document.getElementById('incidencia-descripcion');
  const dirEl = document.getElementById('incidencia-direccion');
  const submitBtn = document.getElementById('btn-submit-incidencia');

  const descripcion = (descEl?.value || '').trim();
  const direccion = (dirEl?.value || '').trim();

  if (descripcion.length < 6) {
    showIncidenciaError('Contanos brevemente qué pasó en el campo Incidencia.');
    descEl?.focus();
    return;
  }

  if (!incPhotoDataUrl) {
    showIncidenciaError('Adjuntá una foto de la incidencia (podés sacarla con la cámara o elegirla del celular).');
    return;
  }

  if (!direccion && !incGpsCoords) {
    showIncidenciaError('Indicá la ubicación: escribí la dirección o tocá "Usar mi ubicación actual".');
    dirEl?.focus();
    return;
  }

  incSubmitting = true;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = '⏳ Enviando reporte anónimo...';
  }

  try {
    const res = await incidenciasService.submitIncidencia({
      categoria: incSelectedCategoria,
      descripcion,
      fotoDataUrl: incPhotoDataUrl,
      direccion,
      lat: incGpsCoords?.lat ?? null,
      lon: incGpsCoords?.lon ?? null
    });

    const formCard = document.getElementById('incidencia-form-card');
    const successCard = document.getElementById('incidencia-success-card');

    if (formCard) formCard.style.display = 'none';
    if (successCard) {
      const locLine = direccion
        ? direccion
        : (incGpsCoords ? `GPS (${incGpsCoords.lat.toFixed(5)}, ${incGpsCoords.lon.toFixed(5)})` : 'Ubicación adjunta');

      const syncNote = res.ok
        ? 'Tu reporte anónimo quedó registrado correctamente.'
        : 'Tu reporte se guardó en este dispositivo (el servidor está en configuración o sin conexión momentánea).';

      successCard.style.display = 'block';
      successCard.innerHTML = `
        <div class="inc-success-icon" aria-hidden="true">✅</div>
        <h3 class="inc-success-title">¡Gracias por colaborar, vecino!</h3>
        <p class="inc-success-sub">${escapeHtml(syncNote)}</p>
        <div class="inc-success-code">Código de seguimiento: <strong>${escapeHtml(res.codigo)}</strong></div>
        <div class="inc-success-summary">
          <div><strong>Tipo:</strong> ${escapeHtml(incSelectedCategoria)}</div>
          <div><strong>Detalle:</strong> ${escapeHtml(descripcion)}</div>
          <div><strong>Ubicación:</strong> ${escapeHtml(locLine)}</div>
        </div>
        <button type="button" class="inc-submit-btn" onclick="window.resetIncidenciaForm()">
          + Reportar otra incidencia
        </button>
      `;
    }

    renderIncidenciaHistory();
    showBusToast('✅ Incidencia enviada', `Código anónimo: ${res.codigo}`, 'success');
  } finally {
    incSubmitting = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = '📣 Enviar incidencia anónima';
    }
  }
}

function resetIncidenciaForm() {
  const form = document.getElementById('form-incidencia');
  const formCard = document.getElementById('incidencia-form-card');
  const successCard = document.getElementById('incidencia-success-card');

  if (form) form.reset();
  incSelectedCategoria = INCIDENCIA_CATEGORIAS[0].id;
  incGpsCoords = null;
  clearIncidenciaPhoto();
  renderIncidenciaGpsStatus('idle');
  renderIncidenciaCategorias();
  showIncidenciaError('');

  if (successCard) successCard.style.display = 'none';
  if (formCard) formCard.style.display = 'block';
}

function renderIncidenciaHistory() {
  const section = document.getElementById('incidencia-history-section');
  const listEl = document.getElementById('incidencia-history-list');
  if (!section || !listEl) return;

  const history = incidenciasService.getLocalHistory();
  if (history.length === 0) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  listEl.innerHTML = history.map(item => {
    const fecha = formatFechaArgentina(item.created_at);
    const ubicacion = item.direccion || (item.lat && item.lon ? `GPS: ${item.lat.toFixed(4)}, ${item.lon.toFixed(4)}` : 'Junín de los Andes');
    return `
      <div class="card inc-history-card">
        <div class="inc-history-head">
          <span class="inc-history-code">${escapeHtml(item.codigo)} · ${escapeHtml(item.categoria)}</span>
          <span class="inc-history-status ${item.synced ? 'is-ok' : 'is-local'}">${escapeHtml(item.estado)}</span>
        </div>
        <p class="inc-history-desc">${escapeHtml(item.descripcion)}</p>
        <div class="inc-history-meta">📍 ${escapeHtml(ubicacion)} · 🕒 ${escapeHtml(fecha)}</div>
      </div>
    `;
  }).join('');
}

// --- RENDERIZADO: Carrusel de Últimas 5 Noticias + Vista Últimas 10 Noticias ---
let noticiasAutoRefreshStarted = false;

async function loadNoticias(forceRefresh = false) {
  const refreshBtn = document.getElementById('btn-refresh-noticias');
  if (refreshBtn && !refreshBtn.dataset.bound) {
    refreshBtn.dataset.bound = 'true';
    refreshBtn.addEventListener('click', async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = '⏳ Actualizando...';
      await loadNoticias(true);
      refreshBtn.disabled = false;
      refreshBtn.textContent = '🔄 Actualizar';
    });
  }

  if (!noticiasAutoRefreshStarted) {
    noticiasAutoRefreshStarted = true;
    setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadNoticias(true);
      }
    }, 10 * 60 * 1000);
  }

  const { data } = await noticiasService.getNoticias(forceRefresh);
  // Mantener siempre un máximo estricto de 10 noticias (se descartan las más viejas)
  allNoticias = Array.isArray(data) ? data.slice(0, 10) : [];
  noticiasCarouselIdx = 0;

  renderInicioNoticiasCarousel();
  renderNoticiasFullView();
}

function formatNoticiaFecha(isoStr) {
  if (!isoStr) return 'Reciente';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return 'Reciente';
  const now = new Date();
  const diffMin = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (diffMin >= 0 && diffMin < 60) {
    return diffMin <= 1 ? 'Hace instantes' : `Hace ${diffMin} min`;
  }
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs >= 1 && diffHrs < 24) {
    return `Hace ${diffHrs} h`;
  }
  return d.toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: 'numeric',
    month: 'short'
  });
}

function getNoticiaCategoriaClass(categoria = '') {
  const c = String(categoria).toLowerCase();
  if (c.includes('salud')) return 'is-cat-salud';
  if (c.includes('tránsito') || c.includes('transito') || c.includes('ruta')) return 'is-cat-transito';
  if (c.includes('obras')) return 'is-cat-obras';
  if (c.includes('turismo') || c.includes('cultura')) return 'is-cat-turismo';
  if (c.includes('deport')) return 'is-cat-deportes';
  if (c.includes('seguridad')) return 'is-cat-seguridad';
  return 'is-cat-actualidad';
}

function startNoticiasCarouselAutoplay() {
  if (noticiasCarouselTimer) {
    clearInterval(noticiasCarouselTimer);
    noticiasCarouselTimer = null;
  }
  const totalSlides = Math.min(5, allNoticias.length);
  if (totalSlides <= 1) return;

  noticiasCarouselTimer = setInterval(() => {
    if (noticiasCarouselPaused || currentTab !== 'inicio') return;
    noticiasCarouselIdx = (noticiasCarouselIdx + 1) % totalSlides;
    updateNoticiasCarouselSlide();
  }, 6000);
}

function updateNoticiasCarouselSlide() {
  const track = document.getElementById('noticias-carousel-track');
  const slides = allNoticias.slice(0, 5);
  if (!track || slides.length === 0) return;

  track.style.transform = `translateX(-${noticiasCarouselIdx * 100}%)`;
  document.querySelectorAll('.noticias-dot').forEach((dot, idx) => {
    dot.classList.toggle('active', idx === noticiasCarouselIdx);
    dot.setAttribute('aria-selected', idx === noticiasCarouselIdx ? 'true' : 'false');
  });

  const counterEl = document.getElementById('noticias-slide-counter');
  if (counterEl) {
    counterEl.textContent = `${noticiasCarouselIdx + 1} / ${slides.length}`;
  }
}

function renderInicioNoticiasCarousel() {
  const container = document.getElementById('inicio-noticias-carousel');
  if (!container) return;

  const slides = allNoticias.slice(0, 5);
  if (slides.length === 0) {
    container.innerHTML = '';
    return;
  }

  const slidesHtml = slides.map(item => {
    const fechaTxt = formatNoticiaFecha(item.fecha);
    const categoria = item.categoria || 'Actualidad Local';
    const catClass = getNoticiaCategoriaClass(categoria);
    const mediaHtml = item.imagen
      ? `<img src="${escapeHtml(item.imagen)}" alt="${escapeHtml(item.titulo)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.classList.add('is-fallback');this.remove();">`
      : '';

    return `
      <article class="noticias-slide">
        <a href="#noticia" class="noticias-slide-link" onclick="event.preventDefault(); window.openNoticiaModal('${escapeHtml(item.id)}')">
          <div class="noticias-slide-media ${item.imagen ? '' : 'is-fallback'}">
            ${mediaHtml}
            <span class="noticias-media-fallback-icon" aria-hidden="true">📰</span>
          </div>
          <div class="noticias-slide-content">
            <div class="noticias-slide-meta">
              <span class="noticia-cat-badge ${catClass}">${escapeHtml(categoria)}</span>
              <span class="noticia-fecha-txt">${escapeHtml(fechaTxt)}</span>
            </div>
            <h4 class="noticias-slide-title">${escapeHtml(item.titulo)}</h4>
            ${item.resumen ? `<p class="noticias-slide-excerpt">${escapeHtml(item.resumen)}</p>` : ''}
          </div>
        </a>
      </article>
    `;
  }).join('');

  const dotsHtml = slides.map((_, idx) => `
    <button
      type="button"
      class="noticias-dot ${idx === noticiasCarouselIdx ? 'active' : ''}"
      aria-label="Ir a noticia ${idx + 1}"
      aria-selected="${idx === noticiasCarouselIdx ? 'true' : 'false'}"
      onclick="window.noticiasCarouselGo(${idx})"
    ></button>
  `).join('');

  container.innerHTML = `
    <div class="card noticias-carousel-card" id="noticias-carousel-box">
      <div class="noticias-carousel-head">
        <div class="noticias-carousel-heading">
          <span class="noticias-kicker">📰 Últimas noticias · Junín de los Andes</span>
        </div>
        <button type="button" class="noticias-readmore-btn" onclick="window.goToTab('noticias')">
          Leer más →
        </button>
      </div>

      <div class="noticias-carousel-viewport" id="noticias-carousel-viewport">
        <div class="noticias-carousel-track" id="noticias-carousel-track">
          ${slidesHtml}
        </div>
      </div>

      <div class="noticias-carousel-footer">
        <div class="noticias-dots" role="tablist" aria-label="Navegar noticias">
          ${dotsHtml}
        </div>
        <div class="noticias-nav-controls">
          <span id="noticias-slide-counter" class="noticias-slide-counter">1 / ${slides.length}</span>
          <button type="button" class="noticias-arrow-btn" onclick="window.noticiasCarouselStep(-1)" aria-label="Noticia anterior">‹</button>
          <button type="button" class="noticias-arrow-btn" onclick="window.noticiasCarouselStep(1)" aria-label="Noticia siguiente">›</button>
        </div>
      </div>
    </div>
  `;

  const box = document.getElementById('noticias-carousel-box');
  if (box) {
    box.addEventListener('mouseenter', () => { noticiasCarouselPaused = true; });
    box.addEventListener('mouseleave', () => { noticiasCarouselPaused = false; });

    // Soporte táctil (swipe izquierda / derecha en celular)
    let touchStartX = 0;
    box.addEventListener('touchstart', (e) => {
      touchStartX = e.touches?.[0]?.clientX || 0;
      noticiasCarouselPaused = true;
    }, { passive: true });
    box.addEventListener('touchend', (e) => {
      const endX = e.changedTouches?.[0]?.clientX || 0;
      const diff = touchStartX - endX;
      if (Math.abs(diff) > 40) {
        window.noticiasCarouselStep(diff > 0 ? 1 : -1);
      }
      setTimeout(() => { noticiasCarouselPaused = false; }, 3500);
    }, { passive: true });
  }

  updateNoticiasCarouselSlide();
  startNoticiasCarouselAutoplay();
}

let noticiasActiveCategory = 'Todas';
let noticiasModalCurrentId = null;

function renderNoticiasFullView() {
  const listEl = document.getElementById('noticias-full-list');
  const pillEl = document.getElementById('noticias-count-pill');
  const filtersEl = document.getElementById('noticias-cat-filters');
  if (!listEl) return;

  const latest10 = allNoticias.slice(0, 10);

  // Construir filtros de categoría dinámicamente
  if (filtersEl) {
    const cats = ['Todas', ...new Set(latest10.map(n => n.categoria || 'Actualidad Local'))];
    if (!cats.includes(noticiasActiveCategory)) {
      noticiasActiveCategory = 'Todas';
    }
    filtersEl.innerHTML = cats.map(cat => `
      <button
        type="button"
        class="noticias-cat-chip ${cat === noticiasActiveCategory ? 'active' : ''}"
        onclick="window.setNoticiasCategory('${escapeHtml(cat)}')"
      >${escapeHtml(cat)}</button>
    `).join('');
  }

  const visibleItems = noticiasActiveCategory === 'Todas'
    ? latest10
    : latest10.filter(n => (n.categoria || 'Actualidad Local') === noticiasActiveCategory);

  if (pillEl) {
    pillEl.textContent = noticiasActiveCategory === 'Todas'
      ? `Últimas ${latest10.length} noticias`
      : `${visibleItems.length} de ${latest10.length}`;
  }

  if (visibleItems.length === 0) {
    listEl.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:10px;">No hay noticias en esta categoría por el momento.</p>`;
    return;
  }

  listEl.innerHTML = visibleItems.map(item => {
    const fechaTxt = formatNoticiaFecha(item.fecha);
    const categoria = item.categoria || 'Actualidad Local';
    const catClass = getNoticiaCategoriaClass(categoria);
    const mediaHtml = item.imagen
      ? `<img src="${escapeHtml(item.imagen)}" alt="${escapeHtml(item.titulo)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.classList.add('is-fallback');this.remove();">`
      : '';

    return `
      <article class="card noticia-full-card is-clickable" onclick="window.openNoticiaModal('${escapeHtml(item.id)}')">
        <div class="noticia-full-media ${item.imagen ? '' : 'is-fallback'}">
          ${mediaHtml}
          <span class="noticias-media-fallback-icon" aria-hidden="true">📰</span>
        </div>
        <div class="noticia-full-body">
          <div class="noticias-slide-meta">
            <span class="noticia-cat-badge ${catClass}">${escapeHtml(categoria)}</span>
            <span class="noticia-fecha-txt">${escapeHtml(fechaTxt)}</span>
          </div>
          <h3 class="noticia-full-title">${escapeHtml(item.titulo)}</h3>
          ${item.resumen ? `<p class="noticia-full-excerpt">${escapeHtml(item.resumen)}</p>` : ''}
          <div class="noticia-full-footer">
            <button type="button" class="noticia-open-btn" onclick="event.stopPropagation(); window.openNoticiaModal('${escapeHtml(item.id)}')">
              Leer nota →
            </button>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function openNoticiaModalById(id) {
  const item = allNoticias.find(n => n.id === id);
  const modal = document.getElementById('noticia-reader-modal');
  if (!item || !modal) return;

  noticiasModalCurrentId = item.id;
  const mediaEl = document.getElementById('noticia-modal-media');
  const metaEl = document.getElementById('noticia-modal-meta');
  const titleEl = document.getElementById('noticia-modal-title');
  const bodyEl = document.getElementById('noticia-modal-paragraphs');

  if (mediaEl) {
    if (item.imagen) {
      mediaEl.classList.remove('is-fallback');
      mediaEl.innerHTML = `<img src="${escapeHtml(item.imagen)}" alt="${escapeHtml(item.titulo)}" referrerpolicy="no-referrer" onerror="this.parentElement.classList.add('is-fallback');this.remove();"><span class="noticias-media-fallback-icon" aria-hidden="true">📰</span>`;
    } else {
      mediaEl.classList.add('is-fallback');
      mediaEl.innerHTML = `<span class="noticias-media-fallback-icon" aria-hidden="true">📰</span>`;
    }
  }

  const categoria = item.categoria || 'Actualidad Local';
  const catClass = getNoticiaCategoriaClass(categoria);
  const fechaTxt = formatNoticiaFecha(item.fecha);
  if (metaEl) {
    metaEl.innerHTML = `
      <span class="noticia-cat-badge ${catClass}">${escapeHtml(categoria)}</span>
      <span class="noticia-fecha-txt">${escapeHtml(fechaTxt)}</span>
    `;
  }

  if (titleEl) {
    titleEl.textContent = item.titulo;
  }

  if (bodyEl) {
    const paragraphs = Array.isArray(item.cuerpo) && item.cuerpo.length > 0
      ? item.cuerpo
      : (item.resumen ? [item.resumen] : []);
    const extraSocialLink = item.origen === 'manual' && item.url
      ? `<p style="margin-top:12px;"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener" class="noticia-open-link">Ver publicación original ↗</a></p>`
      : '';
    bodyEl.innerHTML = paragraphs.map(p => `<p>${escapeHtml(p)}</p>`).join('') + extraSocialLink;
  }

  const prevBtn = document.getElementById('btn-noticia-prev');
  const nextBtn = document.getElementById('btn-noticia-next');
  const idx = allNoticias.findIndex(n => n.id === item.id);
  if (prevBtn) prevBtn.disabled = idx <= 0;
  if (nextBtn) nextBtn.disabled = idx < 0 || idx >= allNoticias.length - 1;

  noticiasCarouselPaused = true;
  modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeNoticiaModal() {
  const modal = document.getElementById('noticia-reader-modal');
  if (modal) modal.style.display = 'none';
  document.body.style.overflow = '';
  noticiasCarouselPaused = false;
  noticiasModalCurrentId = null;
}

// Cerrar modal de noticia con tecla Escape y navegar con flechas
document.addEventListener('keydown', (e) => {
  const modal = document.getElementById('noticia-reader-modal');
  if (!modal || modal.style.display === 'none') return;
  if (e.key === 'Escape') {
    closeNoticiaModal();
  } else if (e.key === 'ArrowLeft') {
    window.stepNoticiaModal(-1);
  } else if (e.key === 'ArrowRight') {
    window.stepNoticiaModal(1);
  }
});

// --- Compartir por WhatsApp / Web Share API ---
async function shareContent({ title = 'InfoJunín', text = '' }) {
  const url = 'https://app-vecina-junin.vercel.app';
  const fullMessage = `${text}\n\n📲 InfoJunín: ${url}`;

  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }

  const waUrl = `https://wa.me/?text=${encodeURIComponent(fullMessage)}`;
  window.open(waUrl, '_blank', 'noopener');
}

// --- Banner guiado de instalación PWA en Servicios Junín ---
let deferredInstallPrompt = null;

function renderPwaInstallCard() {
  const card = document.getElementById('pwa-install-card');
  if (!card) return;

  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isStandalone) {
    card.style.display = 'none';
    return;
  }

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (deferredInstallPrompt) {
    card.style.display = 'flex';
    card.innerHTML = `
      <div class="pwa-install-text">
        <strong>📲 Instalá InfoJunín en tu celular</strong>
        <p>Accedé con un toque desde tu pantalla de inicio, más rápido y sin abrir el navegador.</p>
      </div>
      <button type="button" id="btn-pwa-install" class="pwa-install-btn">Instalar app</button>
    `;
    const btn = document.getElementById('btn-pwa-install');
    if (btn) {
      btn.addEventListener('click', async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        card.style.display = 'none';
      });
    }
  } else if (isIOS) {
    card.style.display = 'flex';
    card.innerHTML = `
      <div class="pwa-install-text">
        <strong>📲 Agregá InfoJunín a tu iPhone</strong>
        <p>Tocá el botón <strong>Compartir</strong> en Safari y elegí <strong>"Agregar a inicio"</strong>.</p>
      </div>
    `;
  } else {
    card.style.display = 'none';
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  renderPwaInstallCard();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  renderPwaInstallCard();
});

document.addEventListener('DOMContentLoaded', () => {
  renderPwaInstallCard();
});

// --- Métodos accesibles desde onclick del HTML ---
window.setNoticiasCategory = (cat) => {
  noticiasActiveCategory = cat || 'Todas';
  renderNoticiasFullView();
};

window.openNoticiaModal = (id) => openNoticiaModalById(id);
window.closeNoticiaModal = () => closeNoticiaModal();

window.stepNoticiaModal = (delta) => {
  if (!noticiasModalCurrentId || allNoticias.length === 0) return;
  const idx = allNoticias.findIndex(n => n.id === noticiasModalCurrentId);
  const nextIdx = idx + delta;
  if (nextIdx >= 0 && nextIdx < allNoticias.length) {
    openNoticiaModalById(allNoticias[nextIdx].id);
  }
};

window.shareCurrentNoticia = () => {
  const item = allNoticias.find(n => n.id === noticiasModalCurrentId);
  if (!item) return;
  shareContent({
    title: item.titulo,
    text: `📰 *${item.titulo}*\n${item.resumen || ''}`
  });
};

window.shareFarmaciaTurno = () => {
  if (!latestFarmaciaTurno) return;
  const f = latestFarmaciaTurno;
  const lines = [
    `💊 *Farmacia de Turno Hoy en Junín de los Andes*`,
    `🏥 ${f.nombre}`,
    `📍 ${f.direccion || 'Junín de los Andes'}`,
    `⏰ Turno: 08:30 AM a 08:30 AM`
  ];
  if (f.telefono) lines.push(`📞 Tel: ${f.telefono}`);
  shareContent({ title: 'Farmacia de Turno · InfoJunín', text: lines.join('\n') });
};

window.sharePasoFronterizo = () => {
  if (!latestPaso) return;
  const estado = computeEstadoPorHorario(latestPaso);
  const lines = [
    `🏔️ *Paso Mamuil Malal (Tromen)*`,
    `Estado actual: *${estado}*`,
    latestPaso.detalle ? latestPaso.detalle.split(/\r?\n/).slice(0, 3).join('\n') : ''
  ].filter(Boolean);
  shareContent({ title: 'Paso Mamuil Malal · InfoJunín', text: lines.join('\n') });
};

window.noticiasCarouselStep = (delta) => {
  const total = Math.min(5, allNoticias.length);
  if (total <= 1) return;
  noticiasCarouselIdx = (noticiasCarouselIdx + delta + total) % total;
  updateNoticiasCarouselSlide();
};

window.noticiasCarouselGo = (idx) => {
  const total = Math.min(5, allNoticias.length);
  if (idx < 0 || idx >= total) return;
  noticiasCarouselIdx = idx;
  updateNoticiasCarouselSlide();
};

window.clearIncidenciaGps = () => {
  incGpsCoords = null;
  renderIncidenciaGpsStatus('idle');
};

window.resetIncidenciaForm = () => {
  resetIncidenciaForm();
};

window.goToTab = (tabId) => {
  switchTab(tabId);
};

window.openQuickBusMode = () => {
  openQuickBusMode();
};

window.closeQuickBusMode = () => {
  closeQuickBusMode();
};

window.enableBusNotifications = async () => {
  const res = await busNotificationService.requestPermission();
  renderTransporteAlarmsBar();
  if (res === 'granted') {
    showBusToast('🔔 Notificaciones activadas', 'Te avisaremos cuando programes un colectivo o haya un desvío nuevo.', 'success');
    if (transporteData?.estado) {
      busNotificationService.notifyDetourIfNew(transporteData.estado);
    }
  } else if (res === 'denied') {
    showBusToast('Notificaciones bloqueadas', 'Igual podés usar recordatorios con sonido y aviso en pantalla.', 'info');
  } else {
    showBusToast('Avisos en pantalla activos', 'Este navegador usará sonido y aviso visual cuando llegue la hora.', 'info');
  }
};

window.toggleAlarmPicker = (alarmId) => {
  openAlarmPickerId = openAlarmPickerId === alarmId ? null : alarmId;
  renderTransporteNext();
  if (isQuickBusModeOpen) renderQuickBusOverlay();
};

window.scheduleBusAlarm = async (alarmId, leadMinutes) => {
  const dep = latestNextDeparturesMap.get(alarmId);
  if (!dep) return;

  if (busNotificationService.getPermissionStatus() === 'default') {
    await busNotificationService.requestPermission();
  }

  const argNow = getArgentinaNow();
  const diffMin = Math.max(0, dep.depMin - argNow.minutesOfDay);
  const alarm = busNotificationService.scheduleAlarm({
    id: alarmId,
    origenNombre: dep.origenNombre,
    destinoNombre: dep.destinoNombre,
    horaSalida: dep.horaSalida,
    cocheLabel: dep.cocheLabel,
    depInMs: diffMin * 60 * 1000,
    leadMinutes
  });

  openAlarmPickerId = null;
  renderTransporteAlarmsBar();
  renderTransporteNext();
  if (isQuickBusModeOpen) renderQuickBusOverlay();

  const triggerHHMM = formatAlarmTriggerTime(alarm.triggerAtMs);
  showBusToast(
    `🔔 Recordatorio activado (${triggerHHMM} hs)`,
    `Te avisamos antes del coche de las ${dep.horaSalida} hs desde ${dep.origenNombre} hacia ${dep.destinoNombre}.`,
    'success'
  );
};

window.cancelBusAlarm = (alarmId) => {
  busNotificationService.cancelAlarm(alarmId);
  renderTransporteAlarmsBar();
  renderTransporteNext();
  if (isQuickBusModeOpen) renderQuickBusOverlay();
  showBusToast('Recordatorio cancelado', '', 'info');
};

window.focusTransporteStop = async (stopId) => {
  closeQuickBusMode();
  if (currentTab !== 'transporte') {
    switchTab('transporte');
  }
  setTransporteSubtab('mapa');
  const map = await ensureTransporteMap();
  if (!map) return;

  setTimeout(() => {
    map.invalidateSize();
    const entry = transporteMapMarkers.get(stopId);
    if (entry) {
      map.setView([entry.parada.lat, entry.parada.lon], 16, { animate: false });
      entry.marker.openPopup();
    }
    const mapEl = document.getElementById('transporte-map');
    if (mapEl) {
      mapEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, 150);
};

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
