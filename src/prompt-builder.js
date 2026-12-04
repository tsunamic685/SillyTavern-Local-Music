import {
    DEFAULT_PROMPT_TEMPLATE,
    DEFAULT_SEPARATE_PROMPT_TEMPLATE,
    DEFAULT_TOOL_PROMPT_TEMPLATE,
    TRIGGER_MODES,
} from './constants.js';
import { listLibraryFolders, stripMusicTags } from './parser.js';

/**
 * Return the settings property key for the given trigger mode's prompt template.
 * @param {string} triggerMode
 * @returns {'promptTemplate'|'toolPromptTemplate'|'separatePromptTemplate'}
 */
export function getTemplateKeyForMode(triggerMode) {
    if (triggerMode === TRIGGER_MODES.TOOL_CALL) return 'toolPromptTemplate';
    if (triggerMode === TRIGGER_MODES.SEPARATE) return 'separatePromptTemplate';
    return 'promptTemplate';
}

/**
 * Return the built-in default template for a given trigger mode.
 * @param {string} triggerMode
 * @returns {string}
 */
export function getDefaultTemplateForMode(triggerMode) {
    if (triggerMode === TRIGGER_MODES.TOOL_CALL) return DEFAULT_TOOL_PROMPT_TEMPLATE;
    if (triggerMode === TRIGGER_MODES.SEPARATE) return DEFAULT_SEPARATE_PROMPT_TEMPLATE;
    return DEFAULT_PROMPT_TEMPLATE;
}

/**
 * Format available folders for prompt injection so the AI can play whole folders in one tag.
 *
 * @param {Array<{ relativePath: string, folderName?: string }>} tracks
 * @param {number} [maxFolders=0]
 * @returns {string}
 */
export function formatFolderList(tracks, maxFolders = 0) {
    const folders = listLibraryFolders(tracks);
    if (folders.length === 0) return '';

    const cap = Number(maxFolders) || 0;
    const slice = cap > 0 && folders.length > cap ? folders.slice(0, cap) : folders;
    const lines = slice.map(f => `- ${f.path}/ (${f.trackCount} track${f.trackCount === 1 ? '' : 's'})`);
    if (slice.length < folders.length) {
        lines.push(`... (${folders.length - slice.length} more folders omitted)`);
    }
    return `Available Folders (use with [music folder="..."] to play all tracks in a folder):\n${lines.join('\n')}`;
}

/**
 * Format the track list for injection into the AI prompt.
 *
 * Modes:
 *  - `grouped`: mentions each folder/album name ONCE as a header with track count,
 *    followed by bare filenames underneath (best balance of album context & low tokens).
 *  - `relative`: full relative path per track.
 *  - `filename`: bare filename per track.
 *  - `folders`: folder names and counts only.
 *
 * @param {Array<{ fileName: string, relativePath: string, folderName?: string }>} tracks
 * @param {{ listFormat?: 'grouped'|'relative'|'filename'|'folders', maxTracksInPrompt?: number }} [options]
 * @returns {{ text: string, shownCount: number, totalCount: number, truncated: boolean }}
 */
export function formatTrackList(tracks, options = {}) {
    const list = Array.isArray(tracks) ? tracks : [];
    const format = ['grouped', 'filename', 'folders', 'relative'].includes(options.listFormat)
        ? options.listFormat
        : 'grouped';
    const maxTracks = Number(options.maxTracksInPrompt) || 0;

    if (list.length === 0) {
        return {
            text: '(No music files found)',
            shownCount: 0,
            totalCount: 0,
            truncated: false,
        };
    }

    if (format === 'folders') {
        const folders = listLibraryFolders(list);
        const slice = maxTracks > 0 && folders.length > maxTracks ? folders.slice(0, maxTracks) : folders;
        const truncated = slice.length < folders.length;
        const lines = slice.map(f => `- ${f.path}/ (${f.trackCount} track${f.trackCount === 1 ? '' : 's'})`);
        if (truncated) {
            lines.push(`... (${folders.length - slice.length} more folders omitted)`);
        }
        return {
            text: lines.join('\n'),
            shownCount: slice.length,
            totalCount: folders.length,
            truncated,
        };
    }

    const slice = maxTracks > 0 && list.length > maxTracks ? list.slice(0, maxTracks) : list;
    const truncated = slice.length < list.length;

    if (format === 'grouped') {
        const nameCounts = new Map();
        for (const t of list) {
            const key = String(t.fileName || '').toLowerCase();
            nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
        }

        const groups = new Map();
        for (const track of slice) {
            const rel = String(track.relativePath || '').replace(/\\/g, '/');
            const slashIdx = rel.lastIndexOf('/');
            const folderLabel = slashIdx >= 0
                ? rel.slice(0, slashIdx)
                : (track.folderName || 'Music');
            if (!groups.has(folderLabel)) {
                groups.set(folderLabel, []);
            }
            const ambiguous = (nameCounts.get(String(track.fileName || '').toLowerCase()) || 0) > 1;
            groups.get(folderLabel).push(ambiguous && rel ? rel : track.fileName);
        }

        const blocks = [];
        for (const [folderLabel, files] of groups.entries()) {
            const header = `[${folderLabel}] (${files.length} track${files.length === 1 ? '' : 's'}):`;
            const items = files.map(f => `- ${f}`);
            blocks.push(`${header}\n${items.join('\n')}`);
        }
        if (truncated) {
            blocks.push(`... (${list.length - slice.length} more tracks omitted)`);
        }
        return {
            text: blocks.join('\n\n'),
            shownCount: slice.length,
            totalCount: list.length,
            truncated,
        };
    }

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
 * Render a template string with `{{tracks}}`, `{{folders}}`, and `{{current}}`.
 *
 * @param {Object} params
 * @param {string} params.template
 * @param {object} params.settings
 * @param {Array<object>} params.tracks
 * @param {object|null} [params.playbackState]
 * @returns {string}
 */
function renderTemplate({ template, settings, tracks, playbackState = null }) {
    const trackList = formatTrackList(tracks, {
        listFormat: settings.listFormat,
        maxTracksInPrompt: settings.maxTracksInPrompt,
    });

    // Avoid repeating the folder list twice when folders are already headers (`grouped`) or the whole list (`folders`)
    const folderSection = (settings.listFormat === 'folders' || settings.listFormat === 'grouped')
        ? ''
        : formatFolderList(tracks, Number(settings.maxTracksInPrompt) || 0);

    const currentLine = settings.includeCurrentTrack
        ? formatCurrentPlayback(playbackState, { listFormat: settings.listFormat })
        : '';

    let output = template
        .replace(/\{\{\s*tracks\s*\}\}/gi, trackList.text)
        .replace(/\{\{\s*folders\s*\}\}/gi, folderSection)
        .replace(/\{\{\s*current\s*\}\}/gi, currentLine);

    // If user customized template without {{tracks}}, append track list cleanly
    if (!/\{\{\s*tracks\s*\}\}/i.test(template)) {
        output = `${output.trim()}\n\nAvailable Music:\n${trackList.text}`;
    }

    return output.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Build the complete prompt string to inject via SillyTavern's `setExtensionPrompt`.
 * Returns an empty string when injection is disabled, no tracks are indexed, or
 * trigger mode is `separate_response` (which keeps the main chat prompt clean).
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

    if (settings.triggerMode === TRIGGER_MODES.SEPARATE) {
        return '';
    }

    if (!Array.isArray(tracks) || tracks.length === 0) {
        return '';
    }

    const mode = settings.triggerMode || TRIGGER_MODES.INLINE;
    const key = getTemplateKeyForMode(mode);
    const fallback = getDefaultTemplateForMode(mode);
    const template = (typeof settings[key] === 'string' && settings[key].trim())
        ? settings[key]
        : fallback;

    return renderTemplate({ template, settings, tracks, playbackState });
}

/**
 * Build the system & user prompts for a separate background AI DJ response.
 *
 * @param {Object} params
 * @param {object} params.settings
 * @param {Array<object>} params.tracks
 * @param {object|null} [params.playbackState]
 * @param {Array<{ name?: string, is_user?: boolean, is_system?: boolean, mes?: string }>} [params.recentMessages]
 * @returns {{ systemPrompt: string, userPrompt: string }}
 */
export function buildSeparateResponsePrompt({ settings, tracks, playbackState = null, recentMessages = [] }) {
    if (!Array.isArray(tracks) || tracks.length === 0) {
        return { systemPrompt: '', userPrompt: '' };
    }

    const template = (typeof settings?.separatePromptTemplate === 'string' && settings.separatePromptTemplate.trim())
        ? settings.separatePromptTemplate
        : DEFAULT_SEPARATE_PROMPT_TEMPLATE;

    const systemPrompt = renderTemplate({ template, settings, tracks, playbackState });

    const count = Math.max(1, Number(settings?.separateContextMessages) || 4);
    const valid = (Array.isArray(recentMessages) ? recentMessages : [])
        .filter(m => m && !m.is_system && typeof m.mes === 'string' && m.mes.trim().length > 0)
        .slice(-count);

    const excerpt = valid
        .map((m) => {
            const speaker = m.name || (m.is_user ? 'User' : 'Assistant');
            const body = stripMusicTags(m.mes).trim();
            return `${speaker}: ${body}`;
        })
        .filter(Boolean)
        .join('\n\n');

    const userPrompt = excerpt
        ? `Recent conversation:\n\n${excerpt}\n\nRespond with a single [music ...] command tag or NONE:`
        : 'Respond with a single [music ...] command tag to set the mood, or NONE:';

    return { systemPrompt, userPrompt };
}

/**
 * Build a human-readable preview of the prompt used by the active trigger mode.
 * @param {Object} params
 * @param {object} params.settings
 * @param {Array<object>} params.tracks
 * @param {object|null} [params.playbackState]
 * @returns {string}
 */
export function buildPromptPreview({ settings, tracks, playbackState = null }) {
    if (!settings?.enabled || !Array.isArray(tracks) || tracks.length === 0) {
        return '';
    }
    if (settings.triggerMode === TRIGGER_MODES.SEPARATE) {
        return buildSeparateResponsePrompt({ settings, tracks, playbackState, recentMessages: [] }).systemPrompt;
    }
    return buildExtensionPrompt({ settings, tracks, playbackState });
}
