export const MODULE_NAME = 'local_music';
export const PROMPT_KEY = 'local_music_dj';
export const PLUGIN_API_BASE = '/api/plugins/local-music';

// Matches SillyTavern's extension_prompt_types & extension_prompt_roles
export const PROMPT_POSITIONS = {
    NONE: -1,
    IN_PROMPT: 0,
    IN_CHAT: 1,
    BEFORE_PROMPT: 2,
};

export const PROMPT_ROLES = {
    SYSTEM: 0,
    USER: 1,
    ASSISTANT: 2,
};

export const LOOP_MODES = {
    NONE: 'none',
    TRACK: 'track',
    PLAYLIST: 'playlist',
};

export const PLAYER_PLACEMENTS = {
    RIGHT: 'right',
    LEFT: 'left',
    BOTTOM_RIGHT: 'bottom-right',
    BOTTOM_LEFT: 'bottom-left',
    INLINE: 'inline',
    BOTH: 'both',
    PANEL_ONLY: 'panel-only',
};

export const DEFAULT_PROMPT_TEMPLATE = `[Local Music Player Instructions]
You can control background music in SillyTavern by including a music tag in your response.

Available commands:
- Play a single track: [music play="filename" loop="true"]
- Play all tracks in a folder (recommended for mood playlists to save tokens): [music folder="folder_name" loop="playlist" shuffle="true"]
- Play a custom playlist (separate filenames or folder names with |): [music playlist="track1 | track2 | track3" loop="playlist" shuffle="false"]
- Optional attributes: loop="true|false|track|playlist|none", shuffle="true|false", volume="0.1-1.0"
- Stop or pause music: [music action="stop"] or [music action="pause"] or [music action="resume"]

Guidelines:
- Only use exact filenames or folder names from the list below; never invent names.
- Prefer [music folder="..."] when you want to play an entire mood/category folder instead of listing every track individually.
- Only include a music tag when starting, changing, or stopping the music fits the scene or mood. Do not repeat the tag if the current track already fits.
- Place the music tag on its own line at the end of your message.

{{current}}

{{folders}}

Available Music:
{{tracks}}`;

export const DEFAULT_SETTINGS = {
    enabled: true,
    folders: [],
    recursive: true,
    autoPlay: true,
    autoPlayOnSwipe: true,
    hideRawTags: true,
    playerPlacement: PLAYER_PLACEMENTS.RIGHT,
    widgetCollapsed: false,
    widgetPosition: null, // { x: number, y: number } when manually dragged
    stopOnChatChange: true,
    allowUserTags: true,
    volume: 0.75,
    muted: false,
    fadeMs: 400,
    defaultSingleLoop: LOOP_MODES.TRACK,
    defaultPlaylistLoop: LOOP_MODES.PLAYLIST,
    injectPrompt: true,
    promptPosition: PROMPT_POSITIONS.IN_CHAT,
    promptDepth: 1,
    promptRole: PROMPT_ROLES.SYSTEM,
    listFormat: 'relative', // 'relative' | 'filename'
    includeCurrentTrack: true,
    maxTracksInPrompt: 200,
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
};

/**
 * Return a fresh copy of settings merged with defaults.
 * @param {Partial<typeof DEFAULT_SETTINGS>} [saved]
 * @returns {typeof DEFAULT_SETTINGS}
 */
export function mergeSettings(saved) {
    const merged = {
        ...DEFAULT_SETTINGS,
        ...(saved && typeof saved === 'object' ? saved : {}),
    };
    merged.folders = Array.isArray(merged.folders)
        ? merged.folders.filter(f => typeof f === 'string' && f.trim().length > 0)
        : [];
    merged.volume = clampNumber(merged.volume, 0, 1, DEFAULT_SETTINGS.volume);
    merged.fadeMs = clampNumber(merged.fadeMs, 0, 5000, DEFAULT_SETTINGS.fadeMs);
    merged.promptDepth = Math.max(0, Math.floor(Number(merged.promptDepth) || 0));
    merged.maxTracksInPrompt = Math.max(0, Math.floor(Number(merged.maxTracksInPrompt) || 0));
    if (typeof merged.promptTemplate !== 'string' || !merged.promptTemplate.trim()) {
        merged.promptTemplate = DEFAULT_PROMPT_TEMPLATE;
    }
    if (!Object.values(PLAYER_PLACEMENTS).includes(merged.playerPlacement)) {
        merged.playerPlacement = DEFAULT_SETTINGS.playerPlacement;
    }
    if (merged.widgetPosition && (typeof merged.widgetPosition.x !== 'number' || typeof merged.widgetPosition.y !== 'number')) {
        merged.widgetPosition = null;
    }
    return merged;
}

/**
 * Clamp a numeric value.
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
export function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}
