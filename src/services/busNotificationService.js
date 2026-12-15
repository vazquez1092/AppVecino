/**
 * busNotificationService.js
 * Gestiona recordatorios y notificaciones de próximas salidas del Colectivo Urbano:
 * - Persiste alarmas activas en localStorage
 * - Usa ServiceWorkerRegistration.showNotification (ideal para Android PWA) con fallback a Notification API
 * - Emite aviso sonoro suave (Web Audio API), vibración y callback in-app para máxima compatibilidad (incluido iOS)
 */
import { storageService } from './storageService.js';

const ALARMS_KEY = 'bus_reminders_v1';
const LAST_DETOUR_KEY = 'bus_last_notified_detour';

function loadAlarms() {
  const list = storageService.get(ALARMS_KEY, []);
  if (!Array.isArray(list)) return [];
  const now = Date.now();
  // Limpiar alarmas vencidas hace más de 5 minutos
  const valid = list.filter(a => a && typeof a.triggerAtMs === 'number' && a.triggerAtMs > now - 5 * 60 * 1000 && !a.fired);
  if (valid.length !== list.length) {
    storageService.set(ALARMS_KEY, valid);
  }
  return valid;
}

function saveAlarms(list) {
  storageService.set(ALARMS_KEY, list);
}

export function playBusChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [587.33, 880]; // D5 -> A5 (suave y claro)
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.38);
    });
  } catch (_) {
    // Ignorar si el navegador bloquea audio sin gesto reciente
  }
}

async function showSystemNotification(title, body, tag = 'infojunin-bus') {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false;
  }

  const options = {
    body,
    icon: './icons/icon-192.svg',
    badge: './icons/icon-192.svg',
    tag,
    renotify: true,
    vibrate: [220, 120, 220],
    data: { url: './index.html?tab=transporte' }
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    }
  } catch (_) {
    // Fallback a Notification directa
  }

  try {
    new Notification(title, options);
    return true;
  } catch (_) {
    return false;
  }
}

export const busNotificationService = {
  getPermissionStatus() {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission; // 'default' | 'granted' | 'denied'
  },

  async requestPermission() {
    if (typeof Notification === 'undefined') return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    try {
      const res = await Notification.requestPermission();
      return res;
    } catch (_) {
      return 'denied';
    }
  },

  getActiveAlarms() {
    return loadAlarms().sort((a, b) => a.triggerAtMs - b.triggerAtMs);
  },

  hasAlarm(id) {
    return loadAlarms().some(a => a.id === id);
  },

  scheduleAlarm({ id, origenNombre, destinoNombre, horaSalida, cocheLabel, depInMs, leadMinutes = 5 }) {
    const now = Date.now();
    const leadMs = Math.max(0, leadMinutes) * 60 * 1000;
    const departureAtMs = now + Math.max(0, depInMs);
    let triggerAtMs = departureAtMs - leadMs;
    let effectiveLead = leadMinutes;

    // Si faltan menos minutos que la anticipación elegida, avisar en 5 segundos o al instante
    if (triggerAtMs <= now + 3000) {
      effectiveLead = Math.max(0, Math.round(depInMs / 60000));
      triggerAtMs = now + 2000;
    }

    const alarm = {
      id,
      origenNombre,
      destinoNombre,
      horaSalida,
      cocheLabel: cocheLabel || null,
      departureAtMs,
      triggerAtMs,
      leadMinutes: effectiveLead,
      fired: false
    };

    const current = loadAlarms().filter(a => a.id !== id);
    current.push(alarm);
    saveAlarms(current);
    return alarm;
  },

  cancelAlarm(id) {
    const next = loadAlarms().filter(a => a.id !== id);
    saveAlarms(next);
    return next;
  },

  cancelAllAlarms() {
    saveAlarms([]);
  },

  async checkDueAlarms(onInAppAlert) {
    const alarms = loadAlarms();
    if (alarms.length === 0) return false;

    const now = Date.now();
    let changed = false;
    const remaining = [];

    for (const alarm of alarms) {
      if (alarm.triggerAtMs <= now) {
        changed = true;
        const leadTxt = alarm.leadMinutes > 0
          ? `Sale en ${alarm.leadMinutes} min (${alarm.horaSalida} hs)`
          : `Sale ahora (${alarm.horaSalida} hs)`;
        const title = `🚌 ${leadTxt} · hacia ${alarm.destinoNombre}`;
        const body = `Desde ${alarm.origenNombre}${alarm.cocheLabel ? ` (${alarm.cocheLabel})` : ''}. ¡Preparate para salir a la parada!`;

        if (typeof navigator.vibrate === 'function') {
          try { navigator.vibrate([220, 120, 220]); } catch (_) {}
        }
        playBusChime();
        await showSystemNotification(title, body, `bus-${alarm.id}`);

        if (typeof onInAppAlert === 'function') {
          onInAppAlert({ title, body, alarm });
        }
      } else {
        remaining.push(alarm);
      }
    }

    if (changed) {
      saveAlarms(remaining);
    }
    return changed;
  },

  async notifyDetourIfNew(estado) {
    if (!estado || !estado.tipo || estado.tipo === 'normal' || !estado.mensaje) return;
    if (this.getPermissionStatus() !== 'granted') return;

    const signature = `${estado.tipo}:${estado.mensaje}`;
    const lastNotified = storageService.get(LAST_DETOUR_KEY, '');
    if (lastNotified === signature) return;

    const titleMap = {
      desvio: '🚧 Desvío en Colectivo Urbano',
      demoras: '⏳ Demoras en Colectivo Urbano',
      suspendido: '🚫 Colectivo Urbano suspendido'
    };

    const sent = await showSystemNotification(
      titleMap[estado.tipo] || '🚌 Aviso de Colectivo Urbano',
      estado.mensaje,
      'infojunin-bus-detour'
    );
    if (sent) {
      storageService.set(LAST_DETOUR_KEY, signature);
    }
  }
};
