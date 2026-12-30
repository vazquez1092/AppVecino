/**
 * bus3dMapService.js
 * Mapa 3D Isométrico estilo ciudad miniatura (MapLibre GL JS + OpenFreeMap 3D)
 * con calles reales, nombres, río Chimehuín, espacios verdes, edificios 3D
 * y seguimiento animado en vivo del Coche A y Coche B de Junín de los Andes.
 */

const MAPLIBRE_JS = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js';
const MAPLIBRE_CSS = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css';
const OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

let maplibreLoadPromise = null;

function ensureMapLibreLoaded() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (maplibreLoadPromise) return maplibreLoadPromise;

  maplibreLoadPromise = new Promise((resolve, reject) => {
    if (!document.getElementById('maplibre-gl-css')) {
      const link = document.createElement('link');
      link.id = 'maplibre-gl-css';
      link.rel = 'stylesheet';
      link.href = MAPLIBRE_CSS;
      document.head.appendChild(link);
    }

    const script = document.createElement('script');
    script.src = MAPLIBRE_JS;
    script.async = true;
    script.onload = () => resolve(window.maplibregl);
    script.onerror = () => reject(new Error('No se pudo cargar el motor de mapa 3D.'));
    document.head.appendChild(script);
  });

  return maplibreLoadPromise;
}

class Bus3DMapController {
  constructor() {
    this.map = null;
    this.busMarker = null;
    this.busMarkerEl = null;
    this.styleReady = false;
    this.lastCenter = null;
  }

  async init(containerId, initialTracking) {
    const maplibregl = await ensureMapLibreLoaded();
    const center = initialTracking
      ? [initialTracking.lon, initialTracking.lat]
      : [-71.0725, -39.9465];
    this.lastCenter = center;

    if (this.map) {
      this.map.resize();
      this.update(initialTracking, true);
      return;
    }

    this.styleReady = false;
    this.map = new maplibregl.Map({
      container: containerId,
      style: OPENFREEMAP_STYLE,
      center,
      zoom: 16.1,
      pitch: 60,
      bearing: -28,
      antialias: true,
      maxPitch: 70
    });

    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');

    this.map.on('load', () => {
      this.styleReady = true;
      this._applyIsometricCityTheme();
      this._setupRouteLayers();
      if (initialTracking) {
        this.update(initialTracking, true);
      }
    });
  }

  /**
   * Realza el estilo de maqueta 3D isométrica (edificios en tonos pastel/terracota,
   * parques bien verdes y calles nítidas).
   */
  _applyIsometricCityTheme() {
    if (!this.map) return;
    try {
      const layers = this.map.getStyle()?.layers || [];
      for (const layer of layers) {
        if (layer.type === 'fill-extrusion' && layer.id.toLowerCase().includes('building')) {
          this.map.setPaintProperty(layer.id, 'fill-extrusion-color', [
            'interpolate',
            ['linear'],
            ['coalesce', ['get', 'render_height'], 6],
            0, '#F6EFE6',
            6, '#E8C5A5',
            10, '#D98E73',
            16, '#CBD5E1'
          ]);
          this.map.setPaintProperty(layer.id, 'fill-extrusion-opacity', 0.92);
        }
      }
    } catch (_) {
      // Si algún estilo remoto cambia nombres de capas, mantener defaults
    }
  }

  _setupRouteLayers() {
    if (!this.map) return;

    if (!this.map.getSource('bus-route')) {
      this.map.addSource('bus-route', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      });

      // Halo luminoso del recorrido
      this.map.addLayer({
        id: 'bus-route-glow',
        type: 'line',
        source: 'bus-route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#38BDF8',
          'line-width': 11,
          'line-opacity': 0.32
        }
      });

      // Línea principal del recorrido
      this.map.addLayer({
        id: 'bus-route-line',
        type: 'line',
        source: 'bus-route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#0F4C81',
          'line-width': 5.5,
          'line-opacity': 0.95
        }
      });
    }

    if (!this.map.getSource('bus-stops')) {
      this.map.addSource('bus-stops', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      });

      this.map.addLayer({
        id: 'bus-stops-dots',
        type: 'circle',
        source: 'bus-stops',
        paint: {
          'circle-radius': 5,
          'circle-color': '#FFFFFF',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#0F4C81'
        }
      });
    }
  }

  update(tracking, flyToBus = false) {
    if (!this.map || !tracking) return;
    const isIda = tracking.direction === 'ida';
    const primaryColor = isIda ? '#0F4C81' : '#0F766E';
    const glowColor = isIda ? '#38BDF8' : '#2DD4BF';
    const coords = [tracking.lon, tracking.lat];
    this.lastCenter = coords;

    if (this.styleReady) {
      const routeCoords = (tracking.routeStops || []).map(s => [s.lon, s.lat]);
      const routeSrc = this.map.getSource('bus-route');
      if (routeSrc && routeCoords.length >= 2) {
        routeSrc.setData({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: routeCoords }
        });
        this.map.setPaintProperty('bus-route-line', 'line-color', primaryColor);
        this.map.setPaintProperty('bus-route-glow', 'line-color', glowColor);
      }

      const stopsSrc = this.map.getSource('bus-stops');
      if (stopsSrc && Array.isArray(tracking.routeStops)) {
        stopsSrc.setData({
          type: 'FeatureCollection',
          features: tracking.routeStops.map(s => ({
            type: 'Feature',
            properties: { nombre: s.nombre },
            geometry: { type: 'Point', coordinates: [s.lon, s.lat] }
          }))
        });
        this.map.setPaintProperty('bus-stops-dots', 'circle-stroke-color', primaryColor);
      }
    }

    // Crear o actualizar el marcador 3D animado del colectivo
    if (!this.busMarker) {
      const el = document.createElement('div');
      el.className = 'bus3d-marker-wrap';
      el.innerHTML = `
        <div class="bus3d-marker-label"></div>
        <div class="bus3d-marker-pin">
          <span class="bus3d-marker-pulse"></span>
          <span class="bus3d-marker-icon">🚌</span>
        </div>
      `;
      this.busMarkerEl = el;
      this.busMarker = new window.maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat(coords)
        .addTo(this.map);
    } else {
      this.busMarker.setLngLat(coords);
    }

    if (this.busMarkerEl) {
      this.busMarkerEl.classList.toggle('is-vuelta', !isIda);
      const lbl = this.busMarkerEl.querySelector('.bus3d-marker-label');
      if (lbl) {
        lbl.textContent = `${tracking.cocheLabel || (isIda ? 'Coche B' : 'Coche A')} · ${tracking.countdown}`;
      }
    }

    if (flyToBus) {
      this.map.flyTo({
        center: coords,
        zoom: 16.2,
        pitch: 60,
        bearing: isIda ? -25 : 155,
        duration: 900,
        essential: true
      });
    }
  }

  recenter() {
    if (this.map && this.lastCenter) {
      this.map.flyTo({
        center: this.lastCenter,
        zoom: 16.2,
        pitch: 60,
        duration: 700
      });
    }
  }

  resize() {
    if (this.map) this.map.resize();
  }
}

export const bus3dMapService = new Bus3DMapController();
