/**
 * Estados del reproductor de audio
 */
export const PlayerState = {
  IDLE: 'idle',
  LOADING: 'loading',
  PLAYING: 'playing',
  PAUSED: 'paused',
  ERROR: 'error'
};

const MEDIA_ERROR_NAMES = {
  1: 'MEDIA_ERR_ABORTED',
  2: 'MEDIA_ERR_NETWORK',
  3: 'MEDIA_ERR_DECODE',
  4: 'MEDIA_ERR_SRC_NOT_SUPPORTED'
};

/**
 * Controlador singleton de audio HTML5.
 * Soporta Shoutcast/Icecast sin CORS estricto, diagnóstico de audio.error
 * y fallback automático de variantes de URL (ej. /; -> sin /; -> /stream).
 */
class AudioPlayerService {
  constructor() {
    this.audio = typeof Audio !== 'undefined' ? new Audio() : null;
    if (this.audio) {
      this.audio.preload = 'none';
      // No forzar crossOrigin = 'anonymous' para evitar bloqueos CORS en Shoutcast/Icecast
      this.audio.removeAttribute('crossorigin');
    }

    this.currentRadio = null;
    this.state = PlayerState.IDLE;

    this.listeners = new Set();

    this.retryCount = 0;
    this.maxRetries = 3;
    this.retryTimeout = null;

    this.urlVariants = [];
    this.variantIndex = 0;

    if (this.audio) {
      this._bindAudioEvents();
    }
  }

  _bindAudioEvents() {
    this.audio.addEventListener('loadstart', () => this._setState(PlayerState.LOADING));
    this.audio.addEventListener('waiting', () => this._setState(PlayerState.LOADING));
    this.audio.addEventListener('playing', () => {
      this.retryCount = 0;
      this._setState(PlayerState.PLAYING);
    });
    this.audio.addEventListener('pause', () => {
      if (this.state !== PlayerState.LOADING && this.state !== PlayerState.ERROR) {
        this._setState(PlayerState.PAUSED);
      }
    });
    this.audio.addEventListener('error', (e) => this._handleStreamError(e));
  }

  _setState(newState) {
    this.state = newState;
    this._notify();
  }

  _notify() {
    const payload = {
      state: this.state,
      currentRadio: this.currentRadio,
      isPlaying: this.state === PlayerState.PLAYING,
      isLoading: this.state === PlayerState.LOADING
    };
    this.listeners.forEach(callback => callback(payload));
  }

  /**
   * Genera variantes limpias si la URL termina en /; (común en Shoutcast)
   */
  _buildUrlVariants(baseUrl) {
    const variants = [baseUrl];
    if (baseUrl.endsWith('/;')) {
      const clean = baseUrl.slice(0, -2);
      variants.push(clean, `${clean}/stream`);
    }
    return [...new Set(variants)];
  }

  _getAudioErrorDetails() {
    const mediaError = this.audio?.error;
    if (!mediaError) return null;

    return {
      code: mediaError.code,
      name: MEDIA_ERROR_NAMES[mediaError.code] || 'MEDIA_ERR_UNKNOWN',
      message: mediaError.message || ''
    };
  }

  _handleStreamError(err) {
    const audioErr = this._getAudioErrorDetails();
    const activeUrl = this.urlVariants[this.variantIndex] || this.currentRadio?.stream_url;

    console.warn(
      `[AudioPlayerService] Error en "${this.currentRadio?.nombre || 'Radio'}" (${activeUrl}):`,
      audioErr
        ? `${audioErr.name} (código ${audioErr.code})${audioErr.message ? ` - ${audioErr.message}` : ''}`
        : err?.message || err
    );

    // Si hay otra variante de URL (ej. sin /; o con /stream), probarla antes de contar reintentos
    if (this.variantIndex + 1 < this.urlVariants.length && this.currentRadio) {
      this.variantIndex++;
      const nextUrl = this.urlVariants[this.variantIndex];
      this._setState(PlayerState.LOADING);
      console.log(`[AudioPlayerService] Probando variante de URL: ${nextUrl}`);
      this._loadAndPlay(nextUrl);
      return;
    }

    if (this.retryCount < this.maxRetries && this.currentRadio) {
      this.retryCount++;
      this.variantIndex = 0;
      this._setState(PlayerState.LOADING);
      console.log(`[AudioPlayerService] Reintentando conexión (${this.retryCount}/${this.maxRetries}) en 3s...`);

      clearTimeout(this.retryTimeout);
      this.retryTimeout = setTimeout(() => {
        if (this.currentRadio) {
          this._loadAndPlay(this.urlVariants[0] || this.currentRadio.stream_url);
        }
      }, 3000);
    } else {
      this._setState(PlayerState.ERROR);
    }
  }

  _loadAndPlay(url) {
    if (!this.audio) return;

    // Nunca agregar parámetros ?_t= a URLs de streaming.
    // Shoutcast/Icecast (URLs con /; o puertos :8000/:8008) devuelven HTML
    // en lugar de audio si reciben query strings inesperados, lo que genera
    // NotSupportedError / MEDIA_ERR_SRC_NOT_SUPPORTED en Chrome.
    // La URL se usa exactamente como viene de Supabase.
    this.audio.removeAttribute('crossorigin');
    this.audio.preload = 'none';
    this.audio.src = url;
    this.audio.load();

    const playPromise = this.audio.play();
    if (playPromise !== undefined) {
      playPromise.catch(error => {
        if (error.name === 'NotAllowedError') {
          console.warn('[AudioPlayerService] Autoplay bloqueado por el navegador.');
          this._setState(PlayerState.PAUSED);
        } else {
          this._handleStreamError(error);
        }
      });
    }
  }

  play(radio) {
    if (!radio || !radio.stream_url) {
      console.error('[AudioPlayerService] Radio o stream_url inválido');
      return;
    }

    clearTimeout(this.retryTimeout);

    if (this.currentRadio?.id === radio.id && this.state === PlayerState.PAUSED) {
      this.audio.play();
      return;
    }

    this.currentRadio = radio;
    this.retryCount = 0;
    this.urlVariants = this._buildUrlVariants(radio.stream_url);
    this.variantIndex = 0;
    this._loadAndPlay(this.urlVariants[0]);
  }

  togglePlay(radio = null) {
    if (radio && (!this.currentRadio || this.currentRadio.id !== radio.id)) {
      this.play(radio);
      return;
    }

    if (this.state === PlayerState.PLAYING) {
      this.audio.pause();
    } else if (this.state === PlayerState.PAUSED && this.currentRadio) {
      this.audio.play();
    } else if (radio) {
      this.play(radio);
    }
  }

  stop() {
    clearTimeout(this.retryTimeout);
    if (this.audio) {
      this.audio.pause();
      this.audio.src = '';
    }
    this.currentRadio = null;
    this.urlVariants = [];
    this.variantIndex = 0;
    this._setState(PlayerState.IDLE);
  }

  subscribe(callback) {
    this.listeners.add(callback);
    callback({
      state: this.state,
      currentRadio: this.currentRadio,
      isPlaying: this.state === PlayerState.PLAYING,
      isLoading: this.state === PlayerState.LOADING
    });

    return () => {
      this.listeners.delete(callback);
    };
  }

  getStatus() {
    return {
      state: this.state,
      currentRadio: this.currentRadio
    };
  }
}

export const audioPlayerService = new AudioPlayerService();
