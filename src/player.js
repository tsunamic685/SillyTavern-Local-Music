import { LOOP_MODES, clampNumber } from './constants.js';
import { getStreamUrl } from './api.js';

/**
 * Format seconds as `m:ss` (or `h:mm:ss` when >= 1 hour).
 * @param {number} seconds
 * @returns {string}
 */
export function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const sStr = String(s).padStart(2, '0');
    if (h > 0) {
        return `${h}:${String(m).padStart(2, '0')}:${sStr}`;
    }
    return `${m}:${sStr}`;
}

/**
 * Fisher-Yates shuffle returning a new array.
 * @template T
 * @param {T[]} items
 * @returns {T[]}
 */
function shuffleArray(items) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

export class LocalMusicPlayer extends EventTarget {
    /**
     * @param {{ volume?: number, muted?: boolean, fadeMs?: number }} [options]
     */
    constructor(options = {}) {
        super();
        this.audio = new Audio();
        this.audio.preload = 'metadata';

        this.originalQueue = [];
        this.queue = [];
        this.currentIndex = -1;
        this.loopMode = LOOP_MODES.TRACK;
        this.shuffle = false;
        this.masterVolume = clampNumber(options.volume, 0, 1, 0.75);
        this.trackVolume = 1.0;
        this.muted = Boolean(options.muted);
        this.fadeMs = clampNumber(options.fadeMs, 0, 5000, 400);

        this.activeMessageId = null;
        this.activeCardKey = null;
        this.blockedByAutoplay = false;
        this.lastError = null;
        this._fadeRaf = null;

        this._applyAudioVolume();
        this._bindAudioEvents();
    }

    _bindAudioEvents() {
        this.audio.addEventListener('play', () => {
            this.blockedByAutoplay = false;
            this.lastError = null;
            this._emit('statechange');
        });
        this.audio.addEventListener('pause', () => {
            this._emit('statechange');
        });
        this.audio.addEventListener('ended', () => {
            this._handleTrackEnded();
        });
        this.audio.addEventListener('loadedmetadata', () => {
            this._emit('timeupdate');
            this._emit('statechange');
        });
        this.audio.addEventListener('timeupdate', () => {
            this._emit('timeupdate');
        });
        this.audio.addEventListener('error', () => {
            const mediaErr = this.audio.error;
            this.lastError = mediaErr?.message || 'Unable to play audio file';
            this._emit('error');
            this._emit('statechange');
        });
    }

    _emit(type) {
        this.dispatchEvent(new CustomEvent(type, { detail: this.getState() }));
    }

    _effectiveVolume() {
        if (this.muted) return 0;
        return clampNumber(this.masterVolume * this.trackVolume, 0, 1, 0);
    }

    _cancelFade() {
        if (this._fadeRaf !== null) {
            cancelAnimationFrame(this._fadeRaf);
            this._fadeRaf = null;
        }
    }

    _applyAudioVolume() {
        this._cancelFade();
        this.audio.muted = this.muted;
        this.audio.volume = this._effectiveVolume();
    }

    /**
     * Smoothly ramp audio volume from `from` to `to` over `durationMs`.
     * @param {number} from
     * @param {number} to
     * @param {number} durationMs
     * @returns {Promise<void>}
     */
    _fadeVolume(from, to, durationMs) {
        this._cancelFade();
        if (!durationMs || durationMs <= 0 || typeof requestAnimationFrame !== 'function') {
            this.audio.volume = clampNumber(to, 0, 1, 0);
            return Promise.resolve();
        }

        const start = performance.now();
        this.audio.volume = clampNumber(from, 0, 1, 0);

        return new Promise((resolve) => {
            const step = (now) => {
                const elapsed = now - start;
                const ratio = Math.min(1, elapsed / durationMs);
                this.audio.volume = clampNumber(from + (to - from) * ratio, 0, 1, 0);
                if (ratio < 1) {
                    this._fadeRaf = requestAnimationFrame(step);
                } else {
                    this._fadeRaf = null;
                    resolve();
                }
            };
            this._fadeRaf = requestAnimationFrame(step);
        });
    }

    /**
     * Snapshot of current player state for UI and prompt builder.
     */
    getState() {
        const currentTrack = this.currentIndex >= 0 && this.currentIndex < this.queue.length
            ? this.queue[this.currentIndex]
            : null;
        return {
            currentTrack,
            queue: this.queue.slice(),
            currentIndex: this.currentIndex,
            loopMode: this.loopMode,
            shuffle: this.shuffle,
            isPlaying: !this.audio.paused && !this.audio.ended && Boolean(currentTrack),
            isPaused: this.audio.paused && Boolean(currentTrack),
            currentTime: Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0,
            duration: Number.isFinite(this.audio.duration) ? this.audio.duration : 0,
            masterVolume: this.masterVolume,
            trackVolume: this.trackVolume,
            muted: this.muted,
            activeMessageId: this.activeMessageId,
            activeCardKey: this.activeCardKey,
            blockedByAutoplay: this.blockedByAutoplay,
            lastError: this.lastError,
        };
    }

    /**
     * Load and play a list of resolved tracks.
     *
     * @param {Array<object>} tracks
     * @param {{ loopMode?: string, shuffle?: boolean, trackVolume?: number|null, messageId?: number|null, cardKey?: string|null, startIndex?: number }} [options]
     */
    async playTracks(tracks, options = {}) {
        if (!Array.isArray(tracks) || tracks.length === 0) {
            return;
        }

        this.originalQueue = tracks.slice();
        this.shuffle = Boolean(options.shuffle);
        this.queue = this.shuffle && tracks.length > 1 ? shuffleArray(tracks) : tracks.slice();
        this.loopMode = options.loopMode || (tracks.length > 1 ? LOOP_MODES.PLAYLIST : LOOP_MODES.TRACK);
        this.trackVolume = options.trackVolume !== null && options.trackVolume !== undefined
            ? clampNumber(options.trackVolume, 0, 1, 1.0)
            : 1.0;

        if (options.messageId !== undefined) {
            this.activeMessageId = options.messageId;
        }
        if (options.cardKey !== undefined) {
            this.activeCardKey = options.cardKey;
        }

        const startIndex = clampNumber(options.startIndex, 0, this.queue.length - 1, 0);
        await this.playIndex(startIndex, { fadeIn: true });
    }

    /**
     * Append tracks to the end of the current queue (or start playing if idle).
     * @param {Array<object>} tracks
     * @param {object} [options]
     */
    async enqueueTracks(tracks, options = {}) {
        if (!Array.isArray(tracks) || tracks.length === 0) return;
        if (this.queue.length === 0 || this.currentIndex < 0) {
            await this.playTracks(tracks, options);
            return;
        }
        this.originalQueue.push(...tracks);
        this.queue.push(...tracks);
        this._emit('statechange');
    }

    /**
     * Play the track at a specific index in the current queue.
     * @param {number} index
     * @param {{ fadeIn?: boolean }} [options]
     */
    async playIndex(index, options = {}) {
        if (index < 0 || index >= this.queue.length) return;
        const track = this.queue[index];
        this.currentIndex = index;
        this.lastError = null;
        this.blockedByAutoplay = false;

        this._cancelFade();
        const url = getStreamUrl(track.id);
        this.audio.src = url;
        this.audio.currentTime = 0;
        this.audio.loop = this.loopMode === LOOP_MODES.TRACK;
        this.audio.muted = this.muted;

        const targetVol = this._effectiveVolume();
        if (options.fadeIn && this.fadeMs > 0 && targetVol > 0) {
            this.audio.volume = 0;
        } else {
            this.audio.volume = targetVol;
        }

        this._emit('statechange');

        try {
            await this.audio.play();
            if (options.fadeIn && this.fadeMs > 0 && targetVol > 0) {
                this._fadeVolume(0, targetVol, this.fadeMs);
            }
        } catch (err) {
            if (err?.name === 'NotAllowedError') {
                this.blockedByAutoplay = true;
                this.lastError = 'Browser blocked autoplay — click Play to start audio.';
            } else if (err?.name !== 'AbortError') {
                this.lastError = err?.message || 'Playback failed';
            }
            this._emit('statechange');
        }
    }

    async resume() {
        if (this.currentIndex < 0 || this.queue.length === 0) return;
        this.lastError = null;
        this.blockedByAutoplay = false;
        this._applyAudioVolume();
        try {
            await this.audio.play();
        } catch (err) {
            if (err?.name === 'NotAllowedError') {
                this.blockedByAutoplay = true;
                this.lastError = 'Browser blocked autoplay — click Play to start audio.';
            } else if (err?.name !== 'AbortError') {
                this.lastError = err?.message || 'Playback failed';
            }
        }
        this._emit('statechange');
    }

    pause() {
        this._cancelFade();
        this.audio.pause();
        this._emit('statechange');
    }

    async togglePlayPause() {
        if (this.currentIndex < 0 || this.queue.length === 0) return;
        if (this.audio.paused) {
            await this.resume();
        } else {
            this.pause();
        }
    }

    async stop({ fade = false } = {}) {
        if (fade && !this.audio.paused && this.fadeMs > 0 && this.audio.volume > 0) {
            await this._fadeVolume(this.audio.volume, 0, Math.min(this.fadeMs, 400));
        } else {
            this._cancelFade();
        }
        this.audio.pause();
        this.audio.removeAttribute('src');
        this.audio.load();
        this.queue = [];
        this.originalQueue = [];
        this.currentIndex = -1;
        this.activeMessageId = null;
        this.activeCardKey = null;
        this.blockedByAutoplay = false;
        this.lastError = null;
        this._applyAudioVolume();
        this._emit('statechange');
    }

    async next() {
        if (this.queue.length === 0) return;
        if (this.currentIndex + 1 < this.queue.length) {
            await this.playIndex(this.currentIndex + 1, { fadeIn: false });
        } else if (this.loopMode === LOOP_MODES.PLAYLIST || this.queue.length === 1) {
            await this.playIndex(0, { fadeIn: false });
        }
    }

    async prev() {
        if (this.queue.length === 0) return;
        // If more than 3 seconds into the track, restart current track first
        if (this.audio.currentTime > 3) {
            this.audio.currentTime = 0;
            this._emit('timeupdate');
            return;
        }
        if (this.currentIndex > 0) {
            await this.playIndex(this.currentIndex - 1, { fadeIn: false });
        } else if (this.loopMode === LOOP_MODES.PLAYLIST) {
            await this.playIndex(this.queue.length - 1, { fadeIn: false });
        } else {
            this.audio.currentTime = 0;
            this._emit('timeupdate');
        }
    }

    _handleTrackEnded() {
        if (this.loopMode === LOOP_MODES.TRACK) {
            this.audio.currentTime = 0;
            this.audio.play().catch(() => {});
            return;
        }
        if (this.currentIndex + 1 < this.queue.length) {
            this.playIndex(this.currentIndex + 1, { fadeIn: false });
            return;
        }
        if (this.loopMode === LOOP_MODES.PLAYLIST && this.queue.length > 0) {
            if (this.shuffle && this.queue.length > 1) {
                this.queue = shuffleArray(this.originalQueue);
            }
            this.playIndex(0, { fadeIn: false });
            return;
        }
        this._emit('statechange');
    }

    seek(seconds) {
        if (!Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return;
        this.audio.currentTime = clampNumber(seconds, 0, this.audio.duration, 0);
        this._emit('timeupdate');
    }

    seekFraction(fraction) {
        if (!Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return;
        this.seek(clampNumber(fraction, 0, 1, 0) * this.audio.duration);
    }

    setMasterVolume(vol) {
        this.masterVolume = clampNumber(vol, 0, 1, this.masterVolume);
        if (this.masterVolume > 0 && this.muted) {
            this.muted = false;
        }
        this._applyAudioVolume();
        this._emit('statechange');
    }

    setMuted(muted) {
        this.muted = Boolean(muted);
        this._applyAudioVolume();
        this._emit('statechange');
    }

    toggleMute() {
        this.setMuted(!this.muted);
    }

    setFadeMs(ms) {
        this.fadeMs = clampNumber(ms, 0, 5000, 400);
    }

    setLoopMode(mode) {
        if (!Object.values(LOOP_MODES).includes(mode)) return;
        this.loopMode = mode;
        this.audio.loop = mode === LOOP_MODES.TRACK;
        this._emit('statechange');
    }

    cycleLoopMode() {
        const order = this.queue.length > 1
            ? [LOOP_MODES.NONE, LOOP_MODES.PLAYLIST, LOOP_MODES.TRACK]
            : [LOOP_MODES.NONE, LOOP_MODES.TRACK];
        const idx = order.indexOf(this.loopMode);
        const nextMode = order[(idx + 1) % order.length];
        this.setLoopMode(nextMode);
    }

    toggleShuffle() {
        this.shuffle = !this.shuffle;
        if (this.originalQueue.length > 1) {
            const current = this.queue[this.currentIndex];
            if (this.shuffle) {
                const rest = this.originalQueue.filter(t => t !== current);
                this.queue = current ? [current, ...shuffleArray(rest)] : shuffleArray(this.originalQueue);
                this.currentIndex = current ? 0 : this.currentIndex;
            } else {
                this.queue = this.originalQueue.slice();
                this.currentIndex = current ? Math.max(0, this.queue.indexOf(current)) : 0;
            }
        }
        this._emit('statechange');
    }
}
