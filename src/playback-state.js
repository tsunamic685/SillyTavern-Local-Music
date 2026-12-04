import { LOOP_MODES, MODULE_NAME, clampNumber } from './constants.js';
import { resolveTrack } from './parser.js';

const SNAPSHOT_VERSION = 1;

/**
 * Serialize the current player state into a compact, portable JSON snapshot
 * suitable for storing in SillyTavern's `chatMetadata`.
 * Returns `null` when nothing is loaded in the queue.
 *
 * @param {object} playerState Snapshot from `LocalMusicPlayer.getState()`
 * @param {Array<object>} [originalQueue] Optional unshuffled queue order
 * @returns {object|null}
 */
export function createPlaybackSnapshot(playerState, originalQueue = null) {
    if (!playerState || !Array.isArray(playerState.queue) || playerState.queue.length === 0) {
        return null;
    }

    const queuePaths = playerState.queue
        .map(t => t?.relativePath || t?.fileName)
        .filter(Boolean);
    if (queuePaths.length === 0) return null;

    const origPaths = Array.isArray(originalQueue) && originalQueue.length > 0
        ? originalQueue.map(t => t?.relativePath || t?.fileName).filter(Boolean)
        : queuePaths.slice();

    const currentTrackPath = playerState.currentTrack?.relativePath
        || playerState.currentTrack?.fileName
        || queuePaths[0];

    return {
        version: SNAPSHOT_VERSION,
        queue: queuePaths,
        originalQueue: origPaths,
        currentTrackPath,
        currentIndex: Math.max(0, Math.min(queuePaths.length - 1, Number(playerState.currentIndex) || 0)),
        currentTime: Number.isFinite(playerState.currentTime) && playerState.currentTime > 0
            ? Math.round(playerState.currentTime * 10) / 10
            : 0,
        wasPlaying: Boolean(playerState.isPlaying),
        loopMode: Object.values(LOOP_MODES).includes(playerState.loopMode)
            ? playerState.loopMode
            : LOOP_MODES.TRACK,
        shuffle: Boolean(playerState.shuffle),
        trackVolume: clampNumber(playerState.trackVolume, 0, 1, 1.0),
        activeMessageId: Number.isInteger(playerState.activeMessageId) ? playerState.activeMessageId : null,
        activeCardKey: typeof playerState.activeCardKey === 'string' ? playerState.activeCardKey : null,
        savedAt: Date.now(),
    };
}

/**
 * Resolve a saved playback snapshot against the currently scanned track library.
 * Missing tracks are skipped cleanly; returns `null` if no tracks from the snapshot exist.
 *
 * @param {object|null|undefined} snapshot
 * @param {Array<object>} libraryTracks
 * @returns {{
 *   queue: Array<object>,
 *   originalQueue: Array<object>,
 *   startIndex: number,
 *   startTime: number,
 *   autoPlay: boolean,
 *   loopMode: string,
 *   shuffle: boolean,
 *   trackVolume: number,
 *   messageId: number|null,
 *   cardKey: string|null,
 *   missingCount: number,
 * }|null}
 */
export function resolvePlaybackSnapshot(snapshot, libraryTracks) {
    if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.queue) || snapshot.queue.length === 0) {
        return null;
    }
    if (!Array.isArray(libraryTracks) || libraryTracks.length === 0) {
        return null;
    }

    const resolvedQueue = [];
    const seenIds = new Set();
    let missingCount = 0;

    for (const qPath of snapshot.queue) {
        const match = resolveTrack(qPath, libraryTracks);
        if (match) {
            if (!seenIds.has(match.id)) {
                seenIds.add(match.id);
                resolvedQueue.push(match);
            }
        } else {
            missingCount++;
        }
    }

    if (resolvedQueue.length === 0) {
        return null;
    }

    const resolvedOriginal = [];
    const seenOrig = new Set();
    const rawOrig = Array.isArray(snapshot.originalQueue) && snapshot.originalQueue.length > 0
        ? snapshot.originalQueue
        : snapshot.queue;
    for (const oPath of rawOrig) {
        const match = resolveTrack(oPath, libraryTracks);
        if (match && !seenOrig.has(match.id)) {
            seenOrig.add(match.id);
            resolvedOriginal.push(match);
        }
    }

    // Prefer finding the exact saved currentTrackPath; fall back to clamped currentIndex
    let startIndex = 0;
    if (snapshot.currentTrackPath) {
        const currentMatch = resolveTrack(snapshot.currentTrackPath, resolvedQueue);
        if (currentMatch) {
            startIndex = resolvedQueue.indexOf(currentMatch);
        } else {
            startIndex = Math.max(0, Math.min(resolvedQueue.length - 1, Number(snapshot.currentIndex) || 0));
        }
    } else {
        startIndex = Math.max(0, Math.min(resolvedQueue.length - 1, Number(snapshot.currentIndex) || 0));
    }

    const loopMode = Object.values(LOOP_MODES).includes(snapshot.loopMode)
        ? snapshot.loopMode
        : (resolvedQueue.length > 1 ? LOOP_MODES.PLAYLIST : LOOP_MODES.TRACK);

    return {
        queue: resolvedQueue,
        originalQueue: resolvedOriginal.length > 0 ? resolvedOriginal : resolvedQueue.slice(),
        startIndex,
        startTime: Number.isFinite(snapshot.currentTime) && snapshot.currentTime > 0 ? snapshot.currentTime : 0,
        autoPlay: Boolean(snapshot.wasPlaying),
        loopMode,
        shuffle: Boolean(snapshot.shuffle),
        trackVolume: clampNumber(snapshot.trackVolume, 0, 1, 1.0),
        messageId: Number.isInteger(snapshot.activeMessageId) ? snapshot.activeMessageId : null,
        cardKey: typeof snapshot.activeCardKey === 'string' ? snapshot.activeCardKey : null,
        missingCount,
    };
}

/**
 * Read saved playback snapshot from a chat's metadata object.
 * @param {object|null|undefined} chatMetadata
 * @returns {object|null}
 */
export function readChatPlayback(chatMetadata) {
    if (!chatMetadata || typeof chatMetadata !== 'object') return null;
    const saved = chatMetadata[MODULE_NAME];
    if (!saved || typeof saved !== 'object' || !Array.isArray(saved.queue)) return null;
    return saved;
}

/**
 * Write or remove the playback snapshot on a chat's metadata object.
 * Returns true if metadata changed.
 *
 * @param {object|null|undefined} chatMetadata
 * @param {object|null} snapshot
 * @returns {boolean}
 */
export function writeChatPlayback(chatMetadata, snapshot) {
    if (!chatMetadata || typeof chatMetadata !== 'object') return false;
    if (!snapshot) {
        if (MODULE_NAME in chatMetadata) {
            delete chatMetadata[MODULE_NAME];
            return true;
        }
        return false;
    }
    chatMetadata[MODULE_NAME] = snapshot;
    return true;
}
