/**
 * Servicio de almacenamiento local seguro (localStorage).
 * Soporta persistencia de preferencias de usuario y caché con timestamps para modo offline.
 */
class StorageService {
  constructor(prefix = 'infojunin_') {
    this.prefix = prefix;
  }

  _getKey(key) {
    return `${this.prefix}${key}`;
  }

  /**
   * Guarda un valor serializado en JSON.
   */
  set(key, value) {
    try {
      const serialized = JSON.stringify(value);
      localStorage.setItem(this._getKey(key), serialized);
      return true;
    } catch (error) {
      console.warn(`[StorageService] Error guardando la clave "${key}":`, error);
      return false;
    }
  }

  /**
   * Obtiene un valor deserializado o el fallback por defecto.
   */
  get(key, defaultValue = null) {
    try {
      const item = localStorage.getItem(this._getKey(key));
      return item ? JSON.parse(item) : defaultValue;
    } catch (error) {
      console.warn(`[StorageService] Error leyendo la clave "${key}":`, error);
      return defaultValue;
    }
  }

  remove(key) {
    try {
      localStorage.removeItem(this._getKey(key));
    } catch (error) {
      console.warn(`[StorageService] Error eliminando la clave "${key}":`, error);
    }
  }

  // --- PREFERENCIAS DEL VECINO ---

  getFavoriteRadios() {
    return this.get('fav_radios', []);
  }

  toggleFavoriteRadio(radioId) {
    const favorites = new Set(this.getFavoriteRadios());
    if (favorites.has(radioId)) {
      favorites.delete(radioId);
    } else {
      favorites.add(radioId);
    }
    const updated = Array.from(favorites);
    this.set('fav_radios', updated);
    return updated;
  }

  isRadioFavorite(radioId) {
    const favorites = this.getFavoriteRadios();
    return favorites.includes(radioId);
  }

  // --- CACHÉ OFFLINE ---

  setCache(key, data) {
    this.set(`cache_${key}`, {
      data,
      timestamp: Date.now()
    });
  }

  getCache(key) {
    const cached = this.get(`cache_${key}`, null);
    return cached ? cached.data : null;
  }
}

export const storageService = new StorageService();
