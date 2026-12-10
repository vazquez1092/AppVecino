import { radiosService } from './services/radiosService.js';
import { farmaciasService } from './services/farmaciasService.js';
import { telefonosService } from './services/telefonosService.js';
import { avisosService } from './services/avisosService.js';
import { comerciosService } from './services/comerciosService.js';
import { climaService } from './services/climaService.js';
import { fronteraService } from './services/fronteraService.js';
import { combustiblesService } from './services/combustiblesService.js';
import { audioPlayerService, PlayerState } from './services/audioPlayerService.js';

// --- Estado global reactivo en memoria ---
let currentTab = 'inicio';
let allRadios = [];
let allFarmacias = [];
let allTelefonos = [];
let allComercios = [];
let selectedRubro = 'Todos';
let latestClima = null;
let latestCombustibles = null;
let combustiblesFromCache = false;

// --- Inicialización de la Aplicación ---
document.addEventListener('DOMContentLoaded', () => {
  initDateAndNetwork();
  initNavigation();
  initCombustibleModal();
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

// --- Modal y Pill de Combustible en Tiempo Real ---
function formatPrecioARS(valor) {
  const num = Number(valor);
  if (!Number.isFinite(num)) return '-';
  return `$ ${Math.round(num).toLocaleString('es-AR')}`;
}

function initCombustibleModal() {
  const btnOpen = document.getElementById('header-combustible-btn');
  const modal = document.getElementById('combustible-modal');
  const btnClose = document.getElementById('btn-close-combustible');
  const btnRefresh = document.getElementById('btn-refresh-combustible');

  if (!btnOpen || !modal) return;

  const openModal = () => {
    modal.hidden = false;
    btnOpen.setAttribute('aria-expanded', 'true');
    renderCombustibleModal();
  };

  const closeModal = () => {
    modal.hidden = true;
    btnOpen.setAttribute('aria-expanded', 'false');
  };

  btnOpen.addEventListener('click', openModal);
  if (btnClose) btnClose.addEventListener('click', closeModal);

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.hidden) closeModal();
  });

  if (btnRefresh) {
    btnRefresh.addEventListener('click', async () => {
      btnRefresh.disabled = true;
      btnRefresh.textContent = '⏳';
      await loadCombustibles(true);
      btnRefresh.disabled = false;
      btnRefresh.textContent = '↻';
    });
  }
}

async function loadCombustibles(forceRefresh = false) {
  const textEl = document.getElementById('header-combustible-text');
  if (textEl && !latestCombustibles) {
    textEl.textContent = 'Nafta...';
  }

  const { data, fromCache } = await combustiblesService.getCombustibles(forceRefresh);
  latestCombustibles = data || null;
  combustiblesFromCache = Boolean(fromCache);

  renderHeaderCombustible();
  const modal = document.getElementById('combustible-modal');
  if (modal && !modal.hidden) {
    renderCombustibleModal();
  }
}

function renderHeaderCombustible() {
  const textEl = document.getElementById('header-combustible-text');
  const btn = document.getElementById('header-combustible-btn');
  if (!textEl || !btn) return;

  const dest = latestCombustibles?.destacado;
  if (dest && Number.isFinite(dest.min)) {
    const labelCorto = dest.key === 'super' ? 'Súper' : dest.nombre;
    textEl.innerHTML = `<span class="fuel-chip-label">${escapeHtml(labelCorto)}</span> <strong>${formatPrecioARS(dest.min)}</strong>`;
    btn.title = `${dest.nombre} desde ${formatPrecioARS(dest.min)} (${dest.estacionMin}) · Tocá para ver todas las estaciones de Junín de los Andes`;
  } else {
    textEl.textContent = 'Combustible';
    btn.title = 'Ver precios de combustible en Junín de los Andes';
  }
}

function renderCombustibleModal() {
  const body = document.getElementById('combustible-modal-body');
  if (!body) return;

  if (!latestCombustibles || !Array.isArray(latestCombustibles.estaciones) || latestCombustibles.estaciones.length === 0) {
    body.innerHTML = `
      <div class="fuel-empty">
        <p>No se pudieron cargar los precios en surtidor en este momento.</p>
        <p style="font-size:12px;color:var(--color-text-muted);margin-top:4px;">Verificá tu conexión o tocá actualizar (↻) para reintentar.</p>
      </div>
    `;
    return;
  }

  const { resumen = [], estaciones = [], actualizado_en, fuente } = latestCombustibles;
  const fechaTexto = formatFechaArgentina(actualizado_en);

  const formatVigencia = (f) => {
    if (!f) return '';
    const d = new Date(f);
    if (Number.isNaN(d.getTime())) return String(f).slice(0, 10);
    return d.toLocaleDateString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  };

  const resumenHtml = resumen.length > 0
    ? `
      <div class="fuel-summary-grid">
        ${resumen.slice(0, 4).map(item => `
          <div class="fuel-summary-pill">
            <span class="fuel-summary-name">${escapeHtml(item.nombre)}</span>
            <strong class="fuel-summary-price">${formatPrecioARS(item.min)}</strong>
            <span class="fuel-summary-station">Desde · ${escapeHtml(item.estacionMin)}</span>
          </div>
        `).join('')}
      </div>
    `
    : '';

  const estacionesHtml = estaciones.map(est => {
    const vig = formatVigencia(est.fechaVigencia);
    return `
      <div class="fuel-station-card">
        <div class="fuel-station-head">
          <div>
            <span class="fuel-brand-badge">${escapeHtml(est.bandera)}</span>
            <h4 class="fuel-station-name">${escapeHtml(est.nombre)}</h4>
            <p class="fuel-station-addr">📍 ${escapeHtml(est.direccion)}${vig ? ` · Vigente desde ${escapeHtml(vig)}` : ''}</p>
          </div>
        </div>
        <div class="fuel-prices-grid">
          ${est.precios.map(p => `
            <div class="fuel-price-row">
              <div>
                <div class="fuel-prod-name">${escapeHtml(p.nombre)}</div>
                ${p.productoOriginal ? `<div style="font-size:10.5px;color:var(--color-text-muted);opacity:0.8;">${escapeHtml(p.productoOriginal)}</div>` : ''}
              </div>
              <strong class="fuel-prod-val">${formatPrecioARS(p.precio)}</strong>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');

  body.innerHTML = `
    ${resumenHtml}
    <div class="fuel-stations-list">
      ${estacionesHtml}
    </div>
    <div class="fuel-modal-footer">
      <span>Consultado: ${escapeHtml(fechaTexto)}${combustiblesFromCache ? ' · Caché' : ''}</span>
      <span>Fuente: ${escapeHtml(fuente || 'Naftas.com.ar · Secretaría de Energía')}</span>
    </div>
  `;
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
  // Carga no bloqueante de combustibles en tiempo real para el header
  loadCombustibles();

  const [climaRes, pasoRes] = await Promise.all([
    climaService.getClima(),
    fronteraService.getEstadoPaso('mamuil_malal'),
    renderFarmaciaTurno(),
    loadRadios(),
    loadTelefonos(),
    loadComercios()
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

// --- RENDERIZADO: Guía Comercial con Filtro por Rubro ---
async function loadComercios() {
  const container = document.getElementById('comercios-list');
  const rubrosFilterContainer = document.getElementById('comercios-rubros');

  const { data: comercios } = await comerciosService.getComercios();
  allComercios = comercios || [];

  if (rubrosFilterContainer) {
    const rubros = ['Todos', ...new Set(allComercios.map(c => c.rubro).filter(Boolean))];
    rubrosFilterContainer.innerHTML = rubros.map(r => `
      <button class="rubro-chip ${r === selectedRubro ? 'active' : ''}" onclick="window.filterRubro('${r}')" style="
        border:1px solid var(--color-border);
        background:${r === selectedRubro ? 'var(--color-primary)' : 'var(--color-surface)'};
        color:${r === selectedRubro ? '#fff' : 'var(--color-text-main)'};
        border-radius:var(--radius-full);
        padding:6px 14px;
        font-size:12px;
        font-weight:700;
        cursor:pointer;
        white-space:nowrap;
      ">${r}</button>
    `).join('');
  }

  renderComerciosList();
}

function renderComerciosList() {
  const container = document.getElementById('comercios-list');
  if (!container) return;

  const filtrados = selectedRubro === 'Todos' 
    ? allComercios 
    : allComercios.filter(c => c.rubro === selectedRubro);

  if (filtrados.length === 0) {
    container.innerHTML = `<p style="font-size:13px;color:var(--color-text-muted);padding:10px;">No hay comercios en este rubro.</p>`;
    return;
  }

  container.innerHTML = filtrados.map(c => `
    <div class="card ${c.destacado ? 'card-destacado' : ''}" style="${c.destacado ? 'border: 1.5px solid #F59E0B;' : ''}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div>
          <span style="font-size:11px;font-weight:700;color:var(--color-text-muted);text-transform:uppercase;">${c.rubro}</span>
          <h4 style="font-size:16px;font-weight:800;color:var(--color-text-main);">${c.nombre}</h4>
        </div>
        ${c.destacado ? `<span style="background:#FEF3C7;color:#D97706;font-size:10px;font-weight:800;padding:2px 8px;border-radius:var(--radius-full);">DESTACADO</span>` : ''}
      </div>
      ${c.descripcion ? `<p style="font-size:13px;color:#475569;margin-top:6px;">${c.descripcion}</p>` : ''}
      ${c.direccion ? `<p style="font-size:12px;color:var(--color-text-muted);margin-top:4px;">📍 ${c.direccion}</p>` : ''}
      
      <div class="action-grid" style="margin-top:10px;">
        ${c.telefono ? `<a href="tel:${c.telefono}" class="btn-action btn-action-call">📞 Llamar</a>` : ''}
        ${c.whatsapp ? `<a href="https://wa.me/${c.whatsapp}" target="_blank" rel="noopener" class="btn-action btn-action-wsp">💬 WhatsApp</a>` : ''}
        ${c.instagram ? `<a href="https://instagram.com/${c.instagram.replace('@', '')}" target="_blank" rel="noopener" class="btn-action btn-action-maps">📸 Instagram</a>` : ''}
      </div>
    </div>
  `).join('');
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

window.filterRubro = (rubro) => {
  selectedRubro = rubro;
  loadComercios();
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
