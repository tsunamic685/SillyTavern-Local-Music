import {
    MODULE_NAME,
    PLAYER_PLACEMENTS,
    PROMPT_KEY,
    PROMPT_POSITIONS,
    TRIGGER_MODES,
    mergeSettings,
} from './src/constants.js';
import {
    parseMusicCommands,
    resolveCommandTracks,
    resolveTrackOrFolder,
    stripMusicTags,
    stripTagsFromChatMessages,
} from './src/parser.js';
import { buildExtensionPrompt, buildPromptPreview } from './src/prompt-builder.js';
import { checkPluginHealth, scanMusicFolders } from './src/api.js';
import { LocalMusicPlayer } from './src/player.js';
import { renderMessageWidgets, syncAllInlineWidgets } from './src/inline-widget.js';
import { mountFloatingWidget } from './src/floating-widget.js';
import { mountSettingsUI } from './src/settings-ui.js';
import { getToolCallingSupport, syncFunctionToolRegistration } from './src/tool-handler.js';
import { createSeparateDjRunner } from './src/separate-dj.js';
import {
    createPlaybackSnapshot,
    readChatPlayback,
    resolvePlaybackSnapshot,
    writeChatPlayback,
} from './src/playback-state.js';

const getContext = () => globalThis.SillyTavern.getContext();

let settings = mergeSettings();
let libraryState = {
    connected: false,
    error: 'Connecting to server plugin...',
    folders: [],
    tracks: [],
    lastScannedAt: null,
};

let player = null;
let settingsUi = null;
let floatingWidget = null;
let separateDj = null;
let separateDjStatus = { busy: false, message: '', isError: false };
const pendingAutoPlayIds = new Set();
const pendingDjIds = new Set();

let activeChatId = null;
let hasScannedOnce = false;
let pendingRestoreAfterScan = false;
let suppressPlaybackSaveDepth = 0;
let lastTimeSaveAt = 0;

async function withSaveSuppressed(fn) {
    suppressPlaybackSaveDepth++;
    try {
        return await fn();
    } finally {
        suppressPlaybackSaveDepth = Math.max(0, suppressPlaybackSaveDepth - 1);
    }
}

const TIME_SAVE_THROTTLE_MS = 3000;

function shouldShowInlineWidgets() {
    return settings.playerPlacement === PLAYER_PLACEMENTS.INLINE
        || settings.playerPlacement === PLAYER_PLACEMENTS.BOTH;
}

function getActiveChatIdSafe() {
    const ctx = getContext();
    try {
        const id = typeof ctx.getCurrentChatId === 'function' ? ctx.getCurrentChatId() : ctx.chatId;
        return id ? String(id) : null;
    } catch {
        return null;
    }
}

function persistChatPlayback({ immediate = false, clear = false } = {}) {
    if (suppressPlaybackSaveDepth > 0 || !player) return;
    if (!clear && (!settings.enabled || !settings.rememberChatPlayback)) return;

    const ctx = getContext();
    const currentChatId = getActiveChatIdSafe();
    if (!currentChatId || !ctx.chatMetadata || typeof ctx.chatMetadata !== 'object') return;
    if (activeChatId && currentChatId !== activeChatId) return;

    const snapshot = clear ? null : createPlaybackSnapshot(player.getState(), player.originalQueue);
    const changed = writeChatPlayback(ctx.chatMetadata, snapshot);
    if (!changed && !snapshot) return;

    lastTimeSaveAt = Date.now();
    if (immediate && typeof ctx.saveMetadata === 'function') {
        ctx.saveMetadata().catch(err => console.warn('[Local Music] Failed to save chat metadata:', err));
    } else if (typeof ctx.saveMetadataDebounced === 'function') {
        ctx.saveMetadataDebounced();
    }
}

async function clearPlaylist({ fade = true } = {}) {
    if (!player) return;
    await withSaveSuppressed(() => player.clear({ fade }));
    persistChatPlayback({ immediate: true, clear: true });
}

async function restoreChatPlaybackIfSaved() {
    const ctx = getContext();
    const currentChatId = getActiveChatIdSafe();
    activeChatId = currentChatId;

    if (!settings.enabled || !settings.rememberChatPlayback || !currentChatId) {
        return false;
    }

    const saved = readChatPlayback(ctx.chatMetadata);
    if (!saved) return false;

    if (!hasScannedOnce) {
        pendingRestoreAfterScan = true;
        return false;
    }

    const resolved = resolvePlaybackSnapshot(saved, libraryState.tracks);
    if (!resolved) return false;

    await withSaveSuppressed(() => player.restoreSnapshot(resolved));
    return true;
}

function loadSettings() {
    const ctx = getContext();
    const saved = ctx.extensionSettings?.[MODULE_NAME];
    settings = mergeSettings(saved);
    ctx.extensionSettings[MODULE_NAME] = settings;
}

function saveSettings() {
    const ctx = getContext();
    ctx.extensionSettings[MODULE_NAME] = settings;
    if (typeof ctx.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
    }
}

function getPromptPreview() {
    return buildPromptPreview({
        settings,
        tracks: libraryState.tracks,
        playbackState: player ? player.getState() : null,
    });
}

function updatePromptInjection() {
    const ctx = getContext();
    if (typeof ctx.setExtensionPrompt === 'function') {
        const promptText = buildExtensionPrompt({
            settings,
            tracks: libraryState.tracks,
            playbackState: player ? player.getState() : null,
        });
        if (!promptText) {
            ctx.setExtensionPrompt(PROMPT_KEY, '', PROMPT_POSITIONS.NONE, 0);
        } else {
            ctx.setExtensionPrompt(
                PROMPT_KEY,
                promptText,
                settings.promptPosition,
                settings.promptDepth,
                false,
                settings.promptRole,
            );
        }
    }

    syncFunctionToolRegistration({
        getContext,
        getSettings: () => settings,
        getTracks: () => libraryState.tracks,
        executeEntries: executeParsedEntries,
    });

    settingsUi?.syncPromptPreview?.();
}

function parseMessageEntries(text) {
    const commands = parseMusicCommands(text, {
        defaultSingleLoop: settings.defaultSingleLoop,
        defaultPlaylistLoop: settings.defaultPlaylistLoop,
    });
    return commands.map(command => resolveCommandTracks(command, libraryState.tracks));
}

async function executeParsedEntries(entries, messageId) {
    if (!player || !Array.isArray(entries) || entries.length === 0) return;

    for (let idx = 0; idx < entries.length; idx++) {
        const { command, resolved } = entries[idx];
        const cardKey = `msg-${messageId}-cmd-${idx}`;

        switch (command.action) {
            case 'play':
                if (resolved.length > 0) {
                    await player.playTracks(resolved, {
                        loopMode: command.loop,
                        shuffle: command.shuffle,
                        trackVolume: command.volume,
                        messageId,
                        cardKey,
                    });
                }
                break;
            case 'queue':
                if (resolved.length > 0) {
                    await player.enqueueTracks(resolved, {
                        loopMode: command.loop,
                        shuffle: command.shuffle,
                        trackVolume: command.volume,
                        messageId,
                        cardKey,
                    });
                }
                break;
            case 'pause':
                player.pause();
                break;
            case 'resume':
                await player.resume();
                break;
            case 'stop':
                await player.stop({ fade: true });
                break;
            case 'next':
                await player.next();
                break;
            case 'prev':
                await player.prev();
                break;
            default:
                break;
        }
    }
}

function shouldProcessMessage(msg) {
    if (!msg || typeof msg.mes !== 'string') return false;
    if (msg.is_system) return false;
    if (msg.is_user && !settings.allowUserTags) return false;
    return true;
}

function persistVolume(vol, muted) {
    settings = mergeSettings({ ...settings, volume: vol, muted });
    saveSettings();
}

async function processRenderedMessage(messageId, { allowAutoPlay = false } = {}) {
    const ctx = getContext();
    const id = Number(messageId);
    if (!Number.isInteger(id) || id < 0) return;

    const msg = ctx.chat?.[id];
    if (!settings.enabled || !shouldProcessMessage(msg)) {
        renderMessageWidgets({
            messageId: id,
            parsedCommands: [],
            enabled: false,
            player,
            onVolumePersist: persistVolume,
        });
        return;
    }

    const entries = parseMessageEntries(msg.mes);

    renderMessageWidgets({
        messageId: id,
        parsedCommands: entries,
        enabled: shouldShowInlineWidgets() && entries.length > 0,
        player,
        onVolumePersist: persistVolume,
    });

    if (allowAutoPlay && pendingAutoPlayIds.has(id)) {
        pendingAutoPlayIds.delete(id);
        const djRequested = pendingDjIds.delete(id);
        if (settings.autoPlay) {
            if (entries.length > 0) {
                await executeParsedEntries(entries, id);
            } else if (djRequested && !msg.is_user && settings.triggerMode === TRIGGER_MODES.SEPARATE && separateDj) {
                separateDj.run({ messageId: id });
            }
        }
    }
}

function renderAllVisibleChatWidgets({ rerenderText = false } = {}) {
    const ctx = getContext();
    const chat = ctx.chat || [];
    const mesElements = document.querySelectorAll('#chat .mes[mesid]');

    for (const el of mesElements) {
        const id = Number(el.getAttribute('mesid'));
        if (!Number.isInteger(id) || id < 0 || !chat[id]) continue;
        if (rerenderText && typeof ctx.updateMessageBlock === 'function') {
            ctx.updateMessageBlock(id, chat[id], { rerenderMessage: true });
        }
        processRenderedMessage(id, { allowAutoPlay: false });
    }
}

async function rescanLibrary() {
    const health = await checkPluginHealth();
    if (!health.connected) {
        libraryState = {
            connected: false,
            error: health.error || 'Server plugin not connected',
            folders: [],
            tracks: [],
            lastScannedAt: null,
        };
        updatePromptInjection();
        settingsUi?.sync();
        renderAllVisibleChatWidgets();
        return;
    }

    const scanRes = await scanMusicFolders({
        folders: settings.folders,
        recursive: settings.recursive,
    });

    if (!scanRes.ok) {
        libraryState = {
            connected: true,
            error: scanRes.error,
            folders: [],
            tracks: [],
            lastScannedAt: null,
        };
    } else {
        libraryState = {
            connected: true,
            error: null,
            folders: scanRes.folders,
            tracks: scanRes.tracks,
            lastScannedAt: scanRes.lastScannedAt,
        };
    }

    hasScannedOnce = true;
    updatePromptInjection();
    settingsUi?.sync();
    renderAllVisibleChatWidgets();

    if (pendingRestoreAfterScan) {
        pendingRestoreAfterScan = false;
        await restoreChatPlaybackIfSaved();
    }
}

async function updateSettings(patch, { rescan = false, rerenderChat = false } = {}) {
    settings = mergeSettings({ ...settings, ...patch });
    saveSettings();

    if (player) {
        player.setFadeMs(settings.fadeMs);
    }

    if (!settings.enabled) {
        separateDj?.cancel();
        if (player) {
            await withSaveSuppressed(() => player.clear({ fade: false }));
        }
    }

    if (rescan) {
        await rescanLibrary();
    } else {
        updatePromptInjection();
        settingsUi?.sync();
    }

    floatingWidget?.sync();

    if (rerenderChat) {
        renderAllVisibleChatWidgets({ rerenderText: true });
    }
}

function registerMessageFormatterHook() {
    const ctx = getContext();
    const formatter = ctx.messageFormatter;
    if (!formatter || typeof formatter.addHook !== 'function') {
        return;
    }

    formatter.addHook(
        (mes, meta) => {
            if (!settings.enabled || !settings.hideRawTags) return mes;
            if (meta?.isSystem || meta?.isReasoning) return mes;
            if (meta?.isUser && !settings.allowUserTags) return mes;
            return stripMusicTags(mes);
        },
        {
            stage: formatter.stage.BEFORE_REGEX,
            order: formatter.order.EARLY,
        },
    );
}

function registerGenerateInterceptor() {
    globalThis.localMusicGenerateInterceptor = async (chat, _contextSize, _abort, type) => {
        if (!settings.enabled || !settings.stripTagsFromPrompt) return;
        // On Continue, leave the last message intact so its prefill and saved text keep any tag
        stripTagsFromChatMessages(chat, {
            includeUser: settings.allowUserTags,
            skipLast: type === 'continue',
        });
    };
}

function registerSlashCommands() {
    const ctx = getContext();
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, ARGUMENT_TYPE } = ctx;
    if (!SlashCommandParser || !SlashCommand) return;

    try {
        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'music-play',
            helpString: 'Play a track, folder name, or |-separated playlist from your scanned Local Music folders.',
            unnamedArgumentList: [
                SlashCommandArgument.fromProps({
                    description: 'Track filename, folder name, or |-separated list',
                    typeList: [ARGUMENT_TYPE.STRING],
                    isRequired: true,
                }),
            ],
            callback: async (_args, value) => {
                const raw = String(value || '').trim();
                if (!raw) return 'Provide a track filename or folder name to play.';
                const queries = raw.split('|').map(s => s.trim()).filter(Boolean);
                const resolved = [];
                const seen = new Set();
                for (const q of queries) {
                    for (const t of resolveTrackOrFolder(q, libraryState.tracks)) {
                        if (!seen.has(t.id)) {
                            seen.add(t.id);
                            resolved.push(t);
                        }
                    }
                }
                if (resolved.length === 0) {
                    return `No matching track or folder found for "${raw}".`;
                }
                await player.playTracks(resolved, {
                    loopMode: resolved.length > 1 ? settings.defaultPlaylistLoop : settings.defaultSingleLoop,
                    shuffle: false,
                    messageId: null,
                    cardKey: null,
                });
                return `Playing (${resolved.length}): ${resolved.map(t => t.relativePath).join(', ')}`;
            },
        }));

        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'music-stop',
            helpString: 'Stop Local Music playback (keeps queue loaded).',
            callback: async () => {
                await player.stop({ fade: true });
                return 'Stopped music playback.';
            },
        }));

        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'music-clear',
            helpString: 'Stop playback, clear the playlist queue, and clear saved playback for this chat.',
            callback: async () => {
                await clearPlaylist({ fade: true });
                return 'Cleared music playlist.';
            },
        }));

        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'music-pause',
            helpString: 'Toggle pause/resume on Local Music playback.',
            callback: async () => {
                await player.togglePlayPause();
                return player.getState().isPlaying ? 'Resumed music playback.' : 'Paused music playback.';
            },
        }));

        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'music-rescan',
            helpString: 'Rescan configured Local Music folders.',
            callback: async () => {
                await rescanLibrary();
                return `Scanned ${libraryState.tracks.length} track(s).`;
            },
        }));

        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'music-auto',
            helpString: 'Ask the AI in a separate quiet background call to pick music for the current scene.',
            callback: async () => {
                if (!separateDj) return 'Local Music is not initialized.';
                const res = await separateDj.run();
                return res.summary || res.error || 'Done.';
            },
        }));
    } catch (err) {
        console.warn('[Local Music] Failed to register slash commands:', err);
    }
}

function registerEvents() {
    const ctx = getContext();
    const { eventSource, eventTypes } = ctx;
    if (!eventSource || !eventTypes) return;

    eventSource.on(eventTypes.MESSAGE_RECEIVED, (messageId, type) => {
        if (!settings.enabled) return;
        // Avoid auto-playing on initial greeting load when user hasn't triggered a reply
        if (type === 'first_message') return;
        const id = Number(messageId);
        if (Number.isInteger(id)) {
            pendingAutoPlayIds.add(id);
            pendingDjIds.add(id);
        }
    });

    eventSource.on(eventTypes.MESSAGE_SENT, (messageId) => {
        if (!settings.enabled || !settings.allowUserTags) return;
        const id = Number(messageId);
        if (Number.isInteger(id)) {
            pendingAutoPlayIds.add(id);
        }
    });

    eventSource.on(eventTypes.CHARACTER_MESSAGE_RENDERED, (messageId) => {
        processRenderedMessage(messageId, { allowAutoPlay: true });
    });

    eventSource.on(eventTypes.USER_MESSAGE_RENDERED, (messageId) => {
        processRenderedMessage(messageId, { allowAutoPlay: true });
    });

    eventSource.on(eventTypes.MESSAGE_SWIPED, (messageId) => {
        const id = Number(messageId);
        const currentChat = getContext().chat || [];
        const isLast = id === currentChat.length - 1;
        if (settings.enabled && settings.autoPlay && settings.autoPlayOnSwipe && isLast) {
            pendingAutoPlayIds.add(id);
        }
        // SillyTavern updates DOM synchronously or on next tick after swipe
        setTimeout(() => processRenderedMessage(id, { allowAutoPlay: true }), 0);
    });

    eventSource.on(eventTypes.MESSAGE_EDITED, (messageId) => {
        setTimeout(() => processRenderedMessage(messageId, { allowAutoPlay: false }), 0);
    });

    eventSource.on(eventTypes.MESSAGE_UPDATED, (messageId) => {
        setTimeout(() => processRenderedMessage(messageId, { allowAutoPlay: false }), 0);
    });

    eventSource.on(eventTypes.MORE_MESSAGES_LOADED, () => {
        setTimeout(() => renderAllVisibleChatWidgets(), 0);
    });

    eventSource.on(eventTypes.CHAT_CHANGED, async () => {
        pendingAutoPlayIds.clear();
        pendingDjIds.clear();
        separateDj?.cancel();

        await withSaveSuppressed(async () => {
            const restored = await restoreChatPlaybackIfSaved();
            if (!restored && settings.stopOnChatChange && player) {
                await player.clear({ fade: false });
            }
        });
        setTimeout(() => renderAllVisibleChatWidgets(), 0);
    });

    if (eventTypes.GENERATION_STARTED) {
        eventSource.on(eventTypes.GENERATION_STARTED, () => {
            updatePromptInjection();
        });
    }

    for (const evName of ['CHATCOMPLETION_SOURCE_CHANGED', 'CHATCOMPLETION_MODEL_CHANGED', 'SETTINGS_UPDATED']) {
        if (eventTypes[evName]) {
            eventSource.on(eventTypes[evName], () => {
                settingsUi?.syncModeStatus?.();
            });
        }
    }
}

async function init() {
    loadSettings();

    player = new LocalMusicPlayer({
        volume: settings.volume,
        muted: settings.muted,
        fadeMs: settings.fadeMs,
    });

    player.addEventListener('statechange', () => {
        syncAllInlineWidgets();
        floatingWidget?.sync();
        settingsUi?.syncPlayer();
        updatePromptInjection();
        persistChatPlayback();
    });

    player.addEventListener('timeupdate', () => {
        syncAllInlineWidgets();
        floatingWidget?.syncTime();
        settingsUi?.syncTime();
        if (Date.now() - lastTimeSaveAt >= TIME_SAVE_THROTTLE_MS) {
            persistChatPlayback();
        }
    });

    player.addEventListener('seek', () => {
        persistChatPlayback();
    });

    const flushPlaybackOnLeave = () => {
        if (player && player.queue.length > 0) {
            persistChatPlayback({ immediate: true });
        }
    };
    window.addEventListener('pagehide', flushPlaybackOnLeave);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            flushPlaybackOnLeave();
        }
    });

    registerMessageFormatterHook();
    registerGenerateInterceptor();
    registerEvents();
    registerSlashCommands();

    separateDj = createSeparateDjRunner({
        getContext,
        getSettings: () => settings,
        getTracks: () => libraryState.tracks,
        getPlaybackState: () => (player ? player.getState() : null),
        executeEntries: executeParsedEntries,
        onStatus: (status) => {
            separateDjStatus = status;
            settingsUi?.syncModeStatus?.();
        },
    });

    floatingWidget = mountFloatingWidget({
        getSettings: () => settings,
        updateSettings,
        clearPlaylist,
        player,
    });

    settingsUi = mountSettingsUI({
        getSettings: () => settings,
        updateSettings,
        rescan: rescanLibrary,
        clearPlaylist,
        getLibraryState: () => libraryState,
        getPromptPreview,
        getToolCallingSupport: () => getToolCallingSupport(getContext()),
        getSeparateDjStatus: () => separateDjStatus,
        triggerSeparateDj: () => separateDj.run(),
        player,
    });

    activeChatId = getActiveChatIdSafe();
    await rescanLibrary();
    if (settings.enabled && settings.hideRawTags) {
        renderAllVisibleChatWidgets({ rerenderText: true });
    }
    if (player.queue.length === 0) {
        await restoreChatPlaybackIfSaved();
    }
}

// SillyTavern loads extensions inside jQuery ready or module load
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        init().catch(err => console.error('[Local Music] Initialization failed:', err));
    });
} else {
    init().catch(err => console.error('[Local Music] Initialization failed:', err));
}
