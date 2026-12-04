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
        const isPlaylist = tracks.length > 1 || tracks.some(t => /\/\*?$/.test(t));
        return {
            raw: rawTag,
            action: 'play',
            tracks,
            folders: [],
            loop: parseLoopMode(undefined, isPlaylist, defaults),
            rawLoop: undefined,
            loopDefaults: defaults,
            shuffle: false,
            volume: null,
        };
    }

    const { attrs, flags } = parseTagAttributes(attrBody || '');
    const explicitAction = (attrs.action || '').toLowerCase();

    const rawPlay = attrs.play || attrs.track || attrs.file || attrs.song || '';
    const rawPlaylist = attrs.playlist || attrs.tracks || attrs.queue || attrs.songs || '';
    const rawFolder = attrs.folder || attrs.folders || attrs.dir || attrs.directory || '';

    let action = explicitAction;
    if (!action) {
        if (flags.includes('stop')) action = 'stop';
        else if (flags.includes('pause')) action = 'pause';
        else if (flags.includes('resume')) action = 'resume';
        else if (flags.includes('next') || flags.includes('skip')) action = 'next';
        else if (flags.includes('prev') || flags.includes('previous')) action = 'prev';
        else if (rawPlay || rawPlaylist || rawFolder) action = 'play';
    }

    if (action === 'previous') action = 'prev';
    if (action === 'skip') action = 'next';

    if (['stop', 'pause', 'resume', 'next', 'prev'].includes(action)) {
        return {
            raw: rawTag,
            action,
            tracks: [],
            folders: [],
            loop: LOOP_MODES.NONE,
            rawLoop: undefined,
            loopDefaults: defaults,
            shuffle: false,
            volume: parseVolume(attrs.volume),
        };
    }

    const trackQueries = [
        ...splitTrackList(rawPlay),
        ...splitTrackList(rawPlaylist),
    ];
    const folderQueries = splitTrackList(rawFolder);

    if (trackQueries.length === 0 && folderQueries.length === 0) {
        return null;
    }

    const isPlaylist = trackQueries.length + folderQueries.length > 1
        || Boolean(rawPlaylist)
        || folderQueries.length > 0
        || trackQueries.some(t => /\/\*?$/.test(t));
    const loopAttr = attrs.loop !== undefined ? attrs.loop : (flags.includes('loop') ? 'true' : undefined);
    const shuffleAttr = attrs.shuffle !== undefined ? attrs.shuffle : (flags.includes('shuffle') ? 'true' : undefined);

    return {
        raw: rawTag,
        action: action === 'queue' ? 'queue' : 'play',
        tracks: trackQueries,
        folders: folderQueries,
        loop: parseLoopMode(loopAttr, isPlaylist, defaults),
        rawLoop: loopAttr,
        loopDefaults: defaults,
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
 * Strip music command tags from a cloned chat message array before prompt assembly
 * (used by SillyTavern's `generate_interceptor` so past `[music ...]` tags don't
 * accumulate tokens in outgoing LLM context while leaving saved chat history intact).
 *
 * @param {Array<{ mes?: string, is_system?: boolean, is_user?: boolean }>} chatMessages
 * @param {{ includeUser?: boolean, skipLast?: boolean }} [options]
 * @returns {number} Number of messages modified
 */
export function stripTagsFromChatMessages(chatMessages, { includeUser = true, skipLast = false } = {}) {
    if (!Array.isArray(chatMessages)) return 0;
    const end = skipLast ? Math.max(0, chatMessages.length - 1) : chatMessages.length;
    let modified = 0;
    for (let i = 0; i < end; i++) {
        const msg = chatMessages[i];
        if (!msg || typeof msg.mes !== 'string' || msg.is_system) continue;
        if (msg.is_user && !includeUser) continue;
        const cleaned = stripMusicTags(msg.mes);
        if (cleaned !== msg.mes) {
            msg.mes = cleaned;
            modified++;
        }
    }
    return modified;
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
 * Extract the relative directory path of a track (empty string if at root).
 * @param {{ relativePath?: string }} track
 * @returns {string}
 */
function getTrackDir(track) {
    const rel = String(track?.relativePath || '').replace(/\\/g, '/');
    const idx = rel.lastIndexOf('/');
    return idx >= 0 ? rel.slice(0, idx) : '';
}

/**
 * Normalize a folder query/name for comparison.
 * @param {string} name
 * @returns {string}
 */
function normalizeFolderKey(name) {
    return String(name || '')
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+\*?$/g, '')
        .toLowerCase()
        .replace(/[_\-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

const libraryFoldersCache = new WeakMap();

/**
 * List distinct folder paths present in the track library along with the
 * effective track counts that resolving each folder would queue (including subfolders).
 * Computed in a single O(tracks * depth) pass and cached per tracks array reference.
 *
 * @param {Array<{ relativePath: string, folderName?: string }>} tracks
 * @returns {Array<{ path: string, trackCount: number }>}
 */
export function listLibraryFolders(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return [];
    const cached = libraryFoldersCache.get(tracks);
    if (cached) return cached;

    const keys = new Set();
    const counts = new Map();

    for (const track of tracks) {
        const dir = getTrackDir(track);
        if (dir) {
            keys.add(dir);
        } else if (track.folderName) {
            keys.add(track.folderName);
        }

        const contributes = new Set();
        const parts = dir ? dir.toLowerCase().split('/') : [];
        for (let i = 1; i <= parts.length; i++) {
            contributes.add(parts.slice(0, i).join('/'));
        }
        if (track.folderName) {
            contributes.add(String(track.folderName).toLowerCase());
        }
        for (const key of contributes) {
            counts.set(key, (counts.get(key) || 0) + 1);
        }
    }

    const result = Array.from(keys)
        .map(dirPath => ({ path: dirPath, trackCount: counts.get(dirPath.toLowerCase()) || 0 }))
        .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));

    libraryFoldersCache.set(tracks, result);
    return result;
}

function normalizeFolderQuery(query) {
    return String(query || '')
        .trim()
        .replace(/^["']|["']$/g, '')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+|\/+\*?$/g, '')
        .toLowerCase();
}

function isLibraryFolderName(query, tracks) {
    const key = normalizeFolderQuery(query);
    if (!key) return false;
    return listLibraryFolders(tracks).some((f) => {
        const p = f.path.toLowerCase();
        return p === key || p.endsWith(`/${key}`);
    });
}

/**
 * Resolve a play/playlist query to tracks: an explicit or exact library folder name first,
 * then a single track match, then a fuzzy folder match.
 *
 * @param {string} query
 * @param {Array<object>} tracks
 * @returns {Array<object>}
 */
export function resolveTrackOrFolder(query, tracks) {
    const explicitFolder = /\/\*?$/.test(String(query || '').trim());
    if (explicitFolder || isLibraryFolderName(query, tracks)) {
        return resolveFolderTracks(query, tracks);
    }
    const track = resolveTrack(query, tracks);
    return track ? [track] : resolveFolderTracks(query, tracks);
}

/**
 * Resolve a folder name/path query to all matching tracks inside that folder (recursively).
 *
 * @param {string} query
 * @param {Array<{ id: string, fileName: string, relativePath: string, displayName: string, folderName?: string }>} tracks
 * @returns {Array<object>}
 */
export function resolveFolderTracks(query, tracks) {
    if (!query || !Array.isArray(tracks) || tracks.length === 0) return [];

    const clean = String(query)
        .trim()
        .replace(/^["']|["']$/g, '')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+|\/+\*?$/g, '');
    if (!clean) return [];
    const lower = clean.toLowerCase();

    const dirMatches = (predicate) => tracks.filter((t) => {
        const dir = getTrackDir(t);
        return predicate(dir, t);
    });

    // 1. Exact relative directory path or parent prefix match (e.g. "combat" or "OSTs/combat")
    let matched = dirMatches(dir => dir === clean || dir.startsWith(`${clean}/`));
    if (matched.length > 0) return matched;

    // 2. Case-insensitive relative directory path or prefix match
    matched = dirMatches((dir) => {
        const dLower = dir.toLowerCase();
        return dLower === lower || dLower.startsWith(`${lower}/`);
    });
    if (matched.length > 0) return matched;

    // 3. Case-insensitive suffix or segment match on directory path (e.g. "combat" inside "OSTs/combat")
    matched = dirMatches((dir) => {
        const dLower = dir.toLowerCase();
        if (dLower.endsWith(`/${lower}`)) return true;
        return dLower.split('/').includes(lower);
    });
    if (matched.length > 0) return matched;

    // 4. Case-insensitive root folderName match (e.g. "Music" plays everything inside /home/claude/Music)
    matched = tracks.filter(t => String(t.folderName || '').toLowerCase() === lower);
    if (matched.length > 0) return matched;

    // 5. Normalized match (underscores/hyphens/spaces unified) on full dir, segment, or root folderName
    const normQuery = normalizeFolderKey(clean);
    if (normQuery) {
        matched = dirMatches((dir, t) => {
            if (normalizeFolderKey(dir) === normQuery) return true;
            if (dir.split('/').some(seg => normalizeFolderKey(seg) === normQuery)) return true;
            if (t.folderName && normalizeFolderKey(t.folderName) === normQuery) return true;
            return false;
        });
        if (matched.length > 0) return matched;

        // 6. Unambiguous substring match across distinct folder paths
        if (normQuery.length >= 3) {
            const folders = listLibraryFolders(tracks);
            const candidates = folders.filter(f => normalizeFolderKey(f.path).includes(normQuery));
            if (candidates.length === 1) {
                const target = candidates[0].path.toLowerCase();
                return dirMatches((dir, t) => {
                    const dLower = dir.toLowerCase();
                    return dLower === target
                        || dLower.startsWith(`${target}/`)
                        || (!dir && String(t.folderName || '').toLowerCase() === target);
                });
            }
        }
    }

    return [];
}

/**
 * Resolve all track and folder queries in a parsed command (deduplicating tracks in order).
 * @param {object} command
 * @param {Array<object>} libraryTracks
 * @returns {{ command: object, resolved: Array<object>, unresolved: string[] }}
 */
export function resolveCommandTracks(command, libraryTracks) {
    const resolved = [];
    const seenIds = new Set();
    const unresolved = [];

    const addTracks = (list) => {
        for (const t of list) {
            if (!seenIds.has(t.id)) {
                seenIds.add(t.id);
                resolved.push(t);
            }
        }
    };

    // Explicit folder="..." queries
    for (const folderQuery of command.folders || []) {
        const matches = resolveFolderTracks(folderQuery, libraryTracks);
        if (matches.length > 0) {
            addTracks(matches);
        } else {
            unresolved.push(folderQuery);
        }
    }

    // Track (or folder) queries from play="..." / playlist="..."
    for (const query of command.tracks || []) {
        const matches = resolveTrackOrFolder(query, libraryTracks);
        if (matches.length > 0) {
            addTracks(matches);
        } else {
            unresolved.push(query);
        }
    }

    // If a bare folder name in play=/shorthand resolved to multiple tracks,
    // upgrade implicit or boolean loop="true" from track-loop to playlist-loop.
    const TRACK_LOOP_WORDS = ['track', 'one', 'single', 'song'];
    const explicitTrackLoop = TRACK_LOOP_WORDS.includes(String(command.rawLoop ?? '').trim().toLowerCase());
    let finalCommand = command;
    if (resolved.length > 1 && command.loop === LOOP_MODES.TRACK && !explicitTrackLoop) {
        finalCommand = {
            ...command,
            loop: parseLoopMode(command.rawLoop, true, command.loopDefaults || {}),
        };
    }

    return { command: finalCommand, resolved, unresolved };
}

/**
 * Convert structured JSON arguments from a native function/tool call into
 * a normalized music command compatible with `resolveCommandTracks`.
 *
 * @param {Record<string, any>} rawArgs
 * @param {{ defaultSingleLoop?: string, defaultPlaylistLoop?: string }} [defaults]
 * @returns {{ raw: string, action: string, tracks: string[], folders: string[], loop: string, shuffle: boolean, volume: number|null }|null}
 */
export function buildCommandFromToolArgs(rawArgs, defaults = {}) {
    if (!rawArgs || typeof rawArgs !== 'object') return null;

    let action = String(rawArgs.action || '').trim().toLowerCase();
    if (action === 'previous') action = 'prev';
    if (action === 'skip') action = 'next';

    const tracks = [];
    const folders = [];

    const pushStrings = (dest, val) => {
        if (Array.isArray(val)) {
            for (const item of val) {
                if (typeof item === 'string' && item.trim()) {
                    dest.push(...splitTrackList(item));
                }
            }
        } else if (typeof val === 'string' && val.trim()) {
            dest.push(...splitTrackList(val));
        }
    };

    pushStrings(tracks, rawArgs.track);
    pushStrings(tracks, rawArgs.play);
    pushStrings(tracks, rawArgs.file);
    pushStrings(tracks, rawArgs.playlist);
    pushStrings(tracks, rawArgs.tracks);

    pushStrings(folders, rawArgs.folder);
    pushStrings(folders, rawArgs.folders);
    pushStrings(folders, rawArgs.dir);

    if (!action) {
        action = (tracks.length > 0 || folders.length > 0) ? 'play' : '';
    }

    if (['stop', 'pause', 'resume', 'next', 'prev'].includes(action)) {
        return {
            raw: JSON.stringify(rawArgs),
            action,
            tracks: [],
            folders: [],
            loop: LOOP_MODES.NONE,
            shuffle: false,
            volume: parseVolume(rawArgs.volume),
        };
    }

    if (tracks.length === 0 && folders.length === 0) {
        return null;
    }

    const isPlaylist = tracks.length + folders.length > 1
        || Array.isArray(rawArgs.playlist)
        || folders.length > 0
        || tracks.some(t => /\/\*?$/.test(t));

    return {
        raw: JSON.stringify(rawArgs),
        action: action === 'queue' ? 'queue' : 'play',
        tracks,
        folders,
        loop: parseLoopMode(rawArgs.loop, isPlaylist, defaults),
        rawLoop: rawArgs.loop,
        loopDefaults: defaults,
        shuffle: typeof rawArgs.shuffle === 'boolean' ? rawArgs.shuffle : parseBool(rawArgs.shuffle, false),
        volume: parseVolume(rawArgs.volume),
    };
}
