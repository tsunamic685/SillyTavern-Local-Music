import { LOOP_MODES } from './constants.js';

/**
 * Matches:
 *  - [music ...] (canonical bracket syntax)
 *  - <music .../> or <music ...></music> (forgiving XML fallback)
 * Does not match inside markdown fenced code blocks when using helper below.
 */
const BRACKET_TAG_RE = /\[music(?:\s*:\s*([^\]]+)|\s+([^\]]+))\]/gi;
const XML_TAG_RE = /<music\b([^>]*?)(?:\/>|>(?:\s*<\/music>)?)/gi;
const CODE_FENCE_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;

/**
 * Replace smart quotes with plain ASCII quotes.
 * @param {string} str
 * @returns {string}
 */
function normalizeQuotes(str) {
    return String(str || '')
        .replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"')
        .replace(/[\u2018\u2019\u201A\u201B]/g, '\'');
}

/**
 * Parse key="value" / key='value' / key=value attributes from a tag body.
 * Also recognizes standalone keywords like `stop`, `pause`, `resume`, `next`, `prev`, `loop`, `shuffle`.
 * @param {string} rawBody
 * @returns {{ attrs: Record<string, string>, flags: string[] }}
 */
function parseTagAttributes(rawBody) {
    const normalized = normalizeQuotes(rawBody).trim();
    const attrs = {};
    const flags = [];

    // Extract key="value" | key='value' | key=unquoted
    const attrRe = /([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,;]+))/g;
    let remainder = normalized;
    let match;

    while ((match = attrRe.exec(normalized)) !== null) {
        const key = match[1].toLowerCase();
        const val = (match[2] ?? match[3] ?? match[4] ?? '').trim();
        attrs[key] = val;
        remainder = remainder.replace(match[0], ' ');
    }

    const tokens = remainder
        .split(/\s+/)
        .map(t => t.trim().toLowerCase())
        .filter(Boolean);

    for (const token of tokens) {
        flags.push(token);
    }

    return { attrs, flags };
}

/**
 * Split a playlist string into individual track queries.
 * Prefers `|` or `;` or newline; falls back to `,` only when no `|`/`;` is present
 * and splitting on `,` yields plausible items.
 * @param {string} raw
 * @returns {string[]}
 */
function splitTrackList(raw) {
    if (!raw || typeof raw !== 'string') return [];
    const trimmed = raw.trim();
    if (!trimmed) return [];

    if (/[|;\n]/.test(trimmed)) {
        return trimmed
            .split(/[|;\n]+/)
            .map(s => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean);
    }

    return [trimmed.replace(/^["']|["']$/g, '')];
}

/**
 * Parse a loop attribute into a normalized loop mode.
 * @param {string|undefined} rawLoop
 * @param {boolean} isPlaylist
 * @param {{ defaultSingleLoop?: string, defaultPlaylistLoop?: string }} [defaults]
 * @returns {'none'|'track'|'playlist'}
 */
function parseLoopMode(rawLoop, isPlaylist, defaults = {}) {
    const fallbackSingle = defaults.defaultSingleLoop || LOOP_MODES.TRACK;
    const fallbackPlaylist = defaults.defaultPlaylistLoop || LOOP_MODES.PLAYLIST;

    if (rawLoop === undefined || rawLoop === null || rawLoop === '') {
        return isPlaylist ? fallbackPlaylist : fallbackSingle;
    }

    const v = String(rawLoop).trim().toLowerCase();
    if (['false', '0', 'no', 'off', 'none', 'once'].includes(v)) {
        return LOOP_MODES.NONE;
    }
    if (['track', 'one', 'single', 'song'].includes(v)) {
        return LOOP_MODES.TRACK;
    }
    if (['playlist', 'all', 'queue', 'list'].includes(v)) {
        return LOOP_MODES.PLAYLIST;
    }
    if (['true', '1', 'yes', 'on'].includes(v)) {
        return isPlaylist ? LOOP_MODES.PLAYLIST : LOOP_MODES.TRACK;
    }

    return isPlaylist ? fallbackPlaylist : fallbackSingle;
}

/**
 * Parse a boolean attribute.
 * @param {string|undefined} raw
 * @param {boolean} fallback
 * @returns {boolean}
 */
function parseBool(raw, fallback = false) {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const v = String(raw).trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(v)) return true;
    if (['false', '0', 'no', 'off'].includes(v)) return false;
    return fallback;
}

/**
 * Parse optional volume attribute (`0.5`, `50%`, `80`).
 * @param {string|undefined} raw
 * @returns {number|null}
 */
function parseVolume(raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    const trimmed = String(raw).trim();
    if (trimmed.endsWith('%')) {
        const pct = Number(trimmed.slice(0, -1));
        if (Number.isFinite(pct)) {
            return Math.min(1, Math.max(0, pct / 100));
        }
        return null;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return null;
    if (n > 1 && n <= 100) {
        return Math.min(1, Math.max(0, n / 100));
    }
    return Math.min(1, Math.max(0, n));
}

/**
 * Parse a single tag body into a structured music command.
 * @param {string} rawTag
 * @param {string|undefined} colonShorthand
 * @param {string|undefined} attrBody
 * @param {{ defaultSingleLoop?: string, defaultPlaylistLoop?: string }} [defaults]
 * @returns {object|null}
 */
function buildCommand(rawTag, colonShorthand, attrBody, defaults = {}) {
    // Handle shorthand `[music: song.mp3]` or `[music: song1.mp3 | song2.mp3]` or `[music: stop]`
    if (colonShorthand !== undefined) {
        const clean = normalizeQuotes(colonShorthand).trim();
        if (!clean) return null;

        // If shorthand actually contains key=value attributes, parse as attributes
        if (/[a-zA-Z_][\w-]*\s*=/.test(clean)) {
            return buildCommand(rawTag, undefined, clean, defaults);
        }

        const lower = clean.toLowerCase();
        if (['stop', 'pause', 'resume', 'next', 'prev', 'previous'].includes(lower)) {
            return {
                raw: rawTag,
                action: lower === 'previous' ? 'prev' : lower,
                tracks: [],
                loop: LOOP_MODES.NONE,
                shuffle: false,
                volume: null,
            };
        }

        const tracks = splitTrackList(clean);
        if (tracks.length === 0) return null;
        const isPlaylist = tracks.length > 1;
        return {
            raw: rawTag,
            action: 'play',
            tracks,
            loop: parseLoopMode(undefined, isPlaylist, defaults),
            shuffle: false,
            volume: null,
        };
    }

    const { attrs, flags } = parseTagAttributes(attrBody || '');
    const explicitAction = (attrs.action || '').toLowerCase();

    const rawPlay = attrs.play || attrs.track || attrs.file || attrs.song || '';
    const rawPlaylist = attrs.playlist || attrs.tracks || attrs.queue || attrs.songs || '';

    let action = explicitAction;
    if (!action) {
        if (flags.includes('stop')) action = 'stop';
        else if (flags.includes('pause')) action = 'pause';
        else if (flags.includes('resume')) action = 'resume';
        else if (flags.includes('next') || flags.includes('skip')) action = 'next';
        else if (flags.includes('prev') || flags.includes('previous')) action = 'prev';
        else if (rawPlay || rawPlaylist) action = 'play';
    }

    if (action === 'previous') action = 'prev';
    if (action === 'skip') action = 'next';

    if (['stop', 'pause', 'resume', 'next', 'prev'].includes(action)) {
        return {
            raw: rawTag,
            action,
            tracks: [],
            loop: LOOP_MODES.NONE,
            shuffle: false,
            volume: parseVolume(attrs.volume),
        };
    }

    const trackQueries = [
        ...splitTrackList(rawPlay),
        ...splitTrackList(rawPlaylist),
    ];

    if (trackQueries.length === 0) {
        return null;
    }

    const isPlaylist = trackQueries.length > 1 || Boolean(rawPlaylist);
    const loopAttr = attrs.loop !== undefined ? attrs.loop : (flags.includes('loop') ? 'true' : undefined);
    const shuffleAttr = attrs.shuffle !== undefined ? attrs.shuffle : (flags.includes('shuffle') ? 'true' : undefined);

    return {
        raw: rawTag,
        action: action === 'queue' ? 'queue' : 'play',
        tracks: trackQueries,
        loop: parseLoopMode(loopAttr, isPlaylist, defaults),
        shuffle: parseBool(shuffleAttr, false),
        volume: parseVolume(attrs.volume),
    };
}

/**
 * Find character index ranges of fenced code blocks so we ignore examples inside ```...```.
 * @param {string} text
 * @returns {Array<[number, number]>}
 */
function getCodeFenceRanges(text) {
    const ranges = [];
    CODE_FENCE_RE.lastIndex = 0;
    let m;
    while ((m = CODE_FENCE_RE.exec(text)) !== null) {
        ranges.push([m.index, m.index + m[0].length]);
    }
    return ranges;
}

/**
 * @param {number} index
 * @param {Array<[number, number]>} ranges
 * @returns {boolean}
 */
function isInsideRanges(index, ranges) {
    for (const [start, end] of ranges) {
        if (index >= start && index < end) return true;
    }
    return false;
}

/**
 * Parse all music commands from a message string in order of appearance.
 *
 * @param {string} text
 * @param {{ defaultSingleLoop?: string, defaultPlaylistLoop?: string }} [defaults]
 * @returns {Array<{ raw: string, index: number, action: string, tracks: string[], loop: string, shuffle: boolean, volume: number|null }>}
 */
export function parseMusicCommands(text, defaults = {}) {
    if (typeof text !== 'string' || !text) return [];

    const codeRanges = getCodeFenceRanges(text);
    const matches = [];

    BRACKET_TAG_RE.lastIndex = 0;
    let m;
    while ((m = BRACKET_TAG_RE.exec(text)) !== null) {
        if (isInsideRanges(m.index, codeRanges)) continue;
        const cmd = buildCommand(m[0], m[1], m[2], defaults);
        if (cmd) {
            matches.push({ ...cmd, index: m.index });
        }
    }

    XML_TAG_RE.lastIndex = 0;
    while ((m = XML_TAG_RE.exec(text)) !== null) {
        if (isInsideRanges(m.index, codeRanges)) continue;
        const cmd = buildCommand(m[0], undefined, m[1], defaults);
        if (cmd) {
            matches.push({ ...cmd, index: m.index });
        }
    }

    matches.sort((a, b) => a.index - b.index);
    return matches;
}

/**
 * Strip music command tags from message text for clean display, preserving
 * fenced code blocks and collapsing orphaned blank lines.
 * @param {string} text
 * @returns {string}
 */
export function stripMusicTags(text) {
    if (typeof text !== 'string' || !text) return text || '';

    const codeRanges = getCodeFenceRanges(text);
    if (codeRanges.length === 0) {
        return cleanAfterStrip(
            text.replace(BRACKET_TAG_RE, '').replace(XML_TAG_RE, ''),
        );
    }

    // Only strip outside code fences
    let result = '';
    let cursor = 0;
    for (const [start, end] of codeRanges) {
        const segment = text.slice(cursor, start);
        result += segment.replace(BRACKET_TAG_RE, '').replace(XML_TAG_RE, '');
        result += text.slice(start, end);
        cursor = end;
    }
    result += text.slice(cursor).replace(BRACKET_TAG_RE, '').replace(XML_TAG_RE, '');
    return cleanAfterStrip(result);
}

/**
 * Tidy whitespace left behind when removing a standalone tag line.
 * @param {string} text
 * @returns {string}
 */
function cleanAfterStrip(text) {
    return text
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * Normalize a filename/stem for fuzzy comparison.
 * @param {string} name
 * @returns {string}
 */
function normalizeTrackKey(name) {
    return String(name || '')
        .replace(/\\/g, '/')
        .replace(/\.[^./]+$/, '') // remove extension
        .toLowerCase()
        .replace(/[_\-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Resolve an AI-provided track filename/path against the scanned track library.
 *
 * @param {string} query
 * @param {Array<{ id: string, fileName: string, relativePath: string, displayName: string }>} tracks
 * @returns {object|null}
 */
export function resolveTrack(query, tracks) {
    if (!query || !Array.isArray(tracks) || tracks.length === 0) return null;

    const clean = String(query).trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!clean) return null;
    const lower = clean.toLowerCase();
    const baseClean = clean.split('/').pop() || clean;
    const baseLower = baseClean.toLowerCase();

    // 1. Exact relativePath
    for (const t of tracks) {
        if (t.relativePath === clean) return t;
    }
    // 2. Exact fileName
    for (const t of tracks) {
        if (t.fileName === clean || t.fileName === baseClean) return t;
    }
    // 3. Case-insensitive relativePath
    for (const t of tracks) {
        if (t.relativePath.toLowerCase() === lower) return t;
    }
    // 4. Case-insensitive fileName
    for (const t of tracks) {
        if (t.fileName.toLowerCase() === lower || t.fileName.toLowerCase() === baseLower) return t;
    }
    // 5. Case-insensitive stem (without extension)
    const queryStem = baseLower.replace(/\.[^./]+$/, '');
    for (const t of tracks) {
        if (t.displayName.toLowerCase() === queryStem) return t;
    }
    // 6. Normalized stem (underscores/hyphens/spaces unified)
    const normalizedQuery = normalizeTrackKey(baseClean);
    if (normalizedQuery) {
        for (const t of tracks) {
            if (normalizeTrackKey(t.fileName) === normalizedQuery) return t;
        }
    }
    // 7. Suffix match on relativePath (e.g. "fantasy/tavern.mp3" inside "Music/fantasy/tavern.mp3")
    for (const t of tracks) {
        if (t.relativePath.toLowerCase().endsWith(`/${lower}`)) return t;
    }
    // 8. Unambiguous substring match on normalized stem (only if query is >= 4 chars and matches exactly one track)
    if (normalizedQuery.length >= 4) {
        const candidates = tracks.filter(t => normalizeTrackKey(t.fileName).includes(normalizedQuery));
        if (candidates.length === 1) {
            return candidates[0];
        }
    }

    return null;
}

/**
 * Resolve all track queries in a parsed command.
 * @param {object} command
 * @param {Array<object>} libraryTracks
 * @returns {{ command: object, resolved: Array<object>, unresolved: string[] }}
 */
export function resolveCommandTracks(command, libraryTracks) {
    const resolved = [];
    const unresolved = [];

    for (const query of command.tracks || []) {
        const match = resolveTrack(query, libraryTracks);
        if (match) {
            resolved.push(match);
        } else {
            unresolved.push(query);
        }
    }

    return { command, resolved, unresolved };
}
