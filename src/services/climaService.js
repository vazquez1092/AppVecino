/**
 * climaService.js
 * Consulta el clima en tiempo real de Junín de los Andes vía Open-Meteo (sin API key),
 * cachea 15 minutos en localStorage y genera alertas meteorológicas automáticas.
 */
import { storageService } from './storageService.js';

const CACHE_KEY = 'clima_junin';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutos
const OPEN_METEO_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=-39.9504&longitude=-71.0694&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_gusts_10m_max&forecast_days=7&timezone=America%2FArgentina%2FBuenos_Aires';

const WEATHER_LABELS = {
  0: { label: 'Despejado', icon: '☀️' },
  1: { label: 'Mayormente despejado', icon: '🌤️' },
  2: { label: 'Parcialmente nublado', icon: '⛅' },
  3: { label: 'Nublado', icon: '☁️' },
  45: { label: 'Niebla', icon: '🌫️' },
  48: { label: 'Niebla con escarcha', icon: '🌫️' },
  51: { label: 'Llovizna leve', icon: '🌦️' },
  53: { label: 'Llovizna moderada', icon: '🌦️' },
  55: { label: 'Llovizna intensa', icon: '🌧️' },
  61: { label: 'Lluvia leve', icon: '🌧️' },
  63: { label: 'Lluvia moderada', icon: '🌧️' },
  65: { label: 'Lluvia fuerte', icon: '⛈️' },
  71: { label: 'Nieve leve', icon: '🌨️' },
  73: { label: 'Nieve moderada', icon: '❄️' },
  75: { label: 'Nieve intensa', icon: '❄️' },
  77: { label: 'Granizo / Agua nieve', icon: '🌨️' },
  80: { label: 'Chaparrones leves', icon: '🌦️' },
  81: { label: 'Chaparrones moderados', icon: '🌧️' },
  82: { label: 'Chaparrones fuertes', icon: '⛈️' },
  85: { label: 'Nevadas débiles', icon: '🌨️' },
  86: { label: 'Nevadas fuertes', icon: '❄️' },
  95: { label: 'Tormenta eléctrica', icon: '⛈️' },
  96: { label: 'Tormenta con granizo', icon: '⛈️' },
  99: { label: 'Tormenta fuerte con granizo', icon: '⛈️' }
};

function decodeWeather(code) {
  return WEATHER_LABELS[code] || { label: 'Variable', icon: '🌡️' };
}

export const climaService = {
  /**
   * Obtiene el clima actual y pronóstico diario, usando caché de 15 min si es válida.
   */
  async getClima() {
    const cachedEnvelope = storageService.get(`cache_${CACHE_KEY}`, null);
    if (
      cachedEnvelope &&
      cachedEnvelope.data &&
      Array.isArray(cachedEnvelope.data.forecast) &&
      cachedEnvelope.data.forecast.length > 0 &&
      (Date.now() - cachedEnvelope.timestamp < CACHE_TTL_MS)
    ) {
      return { data: cachedEnvelope.data, fromCache: true };
    }

    try {
      const response = await fetch(OPEN_METEO_URL);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const raw = await response.json();

      const current = raw.current || {};
      const daily = raw.daily || {};
      const weatherInfo = decodeWeather(current.weather_code);
      const dailyTimes = Array.isArray(daily.time) ? daily.time : [];

      // Próximos 5 días (excluyendo hoy que ya se muestra arriba)
      const forecast = dailyTimes.slice(1, 6).map((dateStr, idx) => {
        const i = idx + 1;
        const code = daily.weather_code?.[i] ?? 0;
        const info = decodeWeather(code);
        return {
          date: dateStr,
          weatherCode: code,
          weatherLabel: info.label,
          weatherIcon: info.icon,
          tempMax: daily.temperature_2m_max?.[i] !== undefined ? Math.round(daily.temperature_2m_max[i]) : null,
          tempMin: daily.temperature_2m_min?.[i] !== undefined ? Math.round(daily.temperature_2m_min[i]) : null,
          precipSum: Number(daily.precipitation_sum?.[i] ?? 0)
        };
      });

      const formatted = {
        temp: Math.round(current.temperature_2m ?? 0),
        apparentTemp: Math.round(current.apparent_temperature ?? current.temperature_2m ?? 0),
        windSpeed: Math.round(current.wind_speed_10m ?? 0),
        windGusts: Math.round(current.wind_gusts_10m ?? 0),
        precipitation: Number(current.precipitation ?? 0),
        weatherCode: current.weather_code ?? 0,
        weatherLabel: weatherInfo.label,
        weatherIcon: weatherInfo.icon,
        tempMax: daily.temperature_2m_max?.[0] !== undefined ? Math.round(daily.temperature_2m_max[0]) : null,
        tempMin: daily.temperature_2m_min?.[0] !== undefined ? Math.round(daily.temperature_2m_min[0]) : null,
        dailyPrecipSum: Number(daily.precipitation_sum?.[0] ?? 0),
        dailyMaxGusts: Math.round(daily.wind_gusts_10m_max?.[0] ?? 0),
        forecast,
        updatedAt: new Date().toISOString()
      };

      storageService.setCache(CACHE_KEY, formatted);
      return { data: formatted, fromCache: false };
    } catch (err) {
      console.warn('[ClimaService] Error consultando Open-Meteo. Usando caché:', err.message);
      const fallback = storageService.getCache(CACHE_KEY);
      return { data: fallback, fromCache: true };
    }
  },

  /**
   * Genera tarjetas de alerta meteorológica automática según umbrales locales.
   */
  buildAutoAlerts(clima) {
    if (!clima) return [];
    const alerts = [];

    if (clima.windSpeed > 45 || clima.windGusts > 60) {
      alerts.push({
        id: 'auto-clima-viento',
        tipo: 'Alerta',
        titulo: `Alerta por Viento Fuerte (${clima.windSpeed} km/h, ráfagas ${clima.windGusts} km/h)`,
        contenido: 'Se registran vientos intensos en Junín de los Andes. Precaución al circular en rutas y zonas arboladas.',
        isAuto: true
      });
    }

    if (clima.temp < 0) {
      alerts.push({
        id: 'auto-clima-helada',
        tipo: 'Alerta',
        titulo: `Alerta por Helada (${clima.temp} °C)`,
        contenido: 'Temperatura bajo cero: posible calzada resbaladiza y hielo en rutas de acceso.',
        isAuto: true
      });
    }

    const snowOrHeavyRainCodes = [65, 71, 73, 75, 77, 82, 85, 86, 95, 96, 99];
    if (snowOrHeavyRainCodes.includes(clima.weatherCode) || clima.dailyPrecipSum >= 15) {
      alerts.push({
        id: 'auto-clima-precip',
        tipo: 'Alerta',
        titulo: `Alerta Meteorológica: ${clima.weatherLabel}`,
        contenido: 'Condiciones adversas de lluvia intensa o nieve en la región cordillerana. Circular con precaución.',
        isAuto: true
      });
    }

    return alerts;
  }
};
