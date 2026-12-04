import { DEFAULT_PROMPT_TEMPLATE } from './constants.js';

/**
 * Format the track list for injection into the AI prompt.
 *
 * @param {Array<{ fileName: string, relativePath: string }>} tracks
 * @param {{ listFormat?: 'relative'|'filename', maxTracksInPrompt?: number }} [options]
 * @returns {{ text: string, shownCount: number, totalCount: number, truncated: boolean }}
 */
export function formatTrackList(tracks, options = {}) {
    const list = Array.isArray(tracks) ? tracks : [];
    const format = options.listFormat === 'filename' ? 'filename' : 'relative';
    const maxTracks = Number(options.maxTracksInPrompt) || 0;

    if (list.length === 0) {
        return {
            text: '(No music files found)',
            shownCount: 0,
            totalCount: 0,
            truncated: false,
        };
    }

    const slice = maxTracks > 0 && list.length > maxTracks ? list.slice(0, maxTracks) : list;
    const truncated = slice.length < list.length;

    const lines = slice.map(track => {
        const label = format === 'filename' ? track.fileName : track.relativePath;
        return `- ${label}`;
    });

    if (truncated) {
        lines.push(`... (${list.length - slice.length} more tracks omitted)`);
    }

    return {
        text: lines.join('\n'),
        shownCount: slice.length,
        totalCount: list.length,
        truncated,
    };
}

/**
 * Format the currently playing track status line for prompt context.
 *
 * @param {{ isPlaying: boolean, currentTrack: object|null, queue: Array<object>, currentIndex: number, loopMode: string, shuffle: boolean }|null} playbackState
 * @param {{ listFormat?: 'relative'|'filename' }} [options]
 * @returns {string}
 */
export function formatCurrentPlayback(playbackState, options = {}) {
    if (!playbackState || !playbackState.currentTrack) {
        return 'Current music status: Nothing is currently playing.';
    }

    const format = options.listFormat === 'filename' ? 'filename' : 'relative';
    const trackLabel = format === 'filename'
        ? playbackState.currentTrack.fileName
        : playbackState.currentTrack.relativePath;

    const status = playbackState.isPlaying ? 'Playing' : 'Paused';
    const parts = [`Current music status: ${status} "${trackLabel}"`];

    if (Array.isArray(playbackState.queue) && playbackState.queue.length > 1) {
        parts.push(`(track ${playbackState.currentIndex + 1}/${playbackState.queue.length} in playlist)`);
    }
    if (playbackState.loopMode && playbackState.loopMode !== 'none') {
        parts.push(`[loop: ${playbackState.loopMode}]`);
    }
    if (playbackState.shuffle) {
        parts.push('[shuffle: on]');
    }

    return `${parts.join(' ')}.`;
}

/**
 * Build the complete prompt string to inject via SillyTavern's `setExtensionPrompt`.
 * Returns an empty string when injection is disabled or no tracks are indexed.
 *
 * @param {Object} params
 * @param {object} params.settings
 * @param {Array<object>} params.tracks
 * @param {object|null} [params.playbackState]
 * @returns {string}
 */
export function buildExtensionPrompt({ settings, tracks, playbackState = null }) {
    if (!settings?.enabled || !settings?.injectPrompt) {
        return '';
    }

    if (!Array.isArray(tracks) || tracks.length === 0) {
        return '';
    }

    const template = (typeof settings.promptTemplate === 'string' && settings.promptTemplate.trim())
        ? settings.promptTemplate
        : DEFAULT_PROMPT_TEMPLATE;

    const trackList = formatTrackList(tracks, {
        listFormat: settings.listFormat,
        maxTracksInPrompt: settings.maxTracksInPrompt,
    });

    const currentLine = settings.includeCurrentTrack
        ? formatCurrentPlayback(playbackState, { listFormat: settings.listFormat })
        : '';

    let output = template
        .replace(/\{\{\s*tracks\s*\}\}/gi, trackList.text)
        .replace(/\{\{\s*current\s*\}\}/gi, currentLine);

    // If user customized template without {{tracks}}, append track list cleanly
    if (!/\{\{\s*tracks\s*\}\}/i.test(template)) {
        output = `${output.trim()}\n\nAvailable Music:\n${trackList.text}`;
    }

    return output.replace(/\n{3,}/g, '\n\n').trim();
}
