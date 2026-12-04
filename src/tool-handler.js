import { TRIGGER_MODES } from './constants.js';
import { buildCommandFromToolArgs, resolveCommandTracks } from './parser.js';

export const TOOL_NAME = 'LocalMusicControl';

const TOOL_PARAMETERS = Object.freeze({
    $schema: 'http://json-schema.org/draft-04/schema#',
    type: 'object',
    properties: {
        action: {
            type: 'string',
            enum: ['play', 'queue', 'pause', 'resume', 'stop', 'next', 'prev'],
            description: 'Playback action to perform (use "play" to start music, "queue" to append, or "pause"/"resume"/"stop"/"next"/"prev").',
        },
        track: {
            type: 'string',
            description: 'Single track filename or relative path from the Available Music list.',
        },
        folder: {
            type: 'string',
            description: 'Folder name from Available Folders to play every track inside that folder (recommended for mood playlists).',
        },
        playlist: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ordered list of track filenames or folder names to play as a playlist.',
        },
        loop: {
            type: 'string',
            enum: ['none', 'track', 'playlist'],
            description: 'Loop mode: "track" (repeat one), "playlist" (repeat queue), or "none".',
        },
        shuffle: {
            type: 'boolean',
            description: 'Whether to shuffle playlist playback.',
        },
        volume: {
            type: 'number',
            description: 'Optional track volume multiplier from 0.0 to 1.0.',
        },
    },
    required: ['action'],
});

/**
 * Execute a parsed tool call against the library and player.
 * Purely injectable for easy unit testing.
 *
 * @param {Object} params
 * @param {Record<string, any>} params.args
 * @param {object} params.settings
 * @param {Array<object>} params.tracks
 * @param {(entries: Array<object>, messageId: number|null) => Promise<void>} params.executeEntries
 * @returns {Promise<string>}
 */
export async function handleMusicToolCall({ args, settings, tracks, executeEntries }) {
    const command = buildCommandFromToolArgs(args, {
        defaultSingleLoop: settings?.defaultSingleLoop,
        defaultPlaylistLoop: settings?.defaultPlaylistLoop,
    });

    if (!command) {
        return 'No valid music action, track, or folder was provided.';
    }

    if (['stop', 'pause', 'resume', 'next', 'prev'].includes(command.action)) {
        await executeEntries([{ command, resolved: [], unresolved: [] }], null);
        const labels = {
            stop: 'Stopped music playback.',
            pause: 'Paused music playback.',
            resume: 'Resumed music playback.',
            next: 'Skipped to the next track.',
            prev: 'Returned to the previous track.',
        };
        return labels[command.action] || `Executed music action: ${command.action}.`;
    }

    const entry = resolveCommandTracks(command, tracks);
    if (entry.resolved.length === 0) {
        return `Could not find any matching track or folder for: ${entry.unresolved.join(', ')}. Use exact names from Available Music / Available Folders.`;
    }

    await executeEntries([entry], null);

    const first = entry.resolved[0];
    const effectiveCmd = entry.command;
    const parts = [
        effectiveCmd.action === 'queue' ? `Queued ${entry.resolved.length} track(s)` : `Now playing "${first.relativePath}"`,
    ];
    if (entry.resolved.length > 1 && effectiveCmd.action !== 'queue') {
        parts.push(`(${entry.resolved.length} tracks in playlist, loop: ${effectiveCmd.loop}${effectiveCmd.shuffle ? ', shuffle: on' : ''})`);
    } else if (effectiveCmd.action !== 'queue') {
        parts.push(`(loop: ${effectiveCmd.loop})`);
    }
    if (entry.unresolved.length > 0) {
        parts.push(`Unmatched: ${entry.unresolved.join(', ')}`);
    }

    return `${parts.join(' ')}.`;
}

/**
 * Format a short status toast message for SillyTavern's tool calling UI.
 * @param {Record<string, any>} args
 * @returns {string}
 */
export function formatToolCallMessage(args) {
    if (!args || typeof args !== 'object') return 'Updating local music...';
    const action = String(args.action || 'play').toLowerCase();
    if (action === 'stop') return 'Stopping local music...';
    if (action === 'pause') return 'Pausing local music...';
    if (action === 'resume') return 'Resuming local music...';
    if (action === 'next') return 'Skipping to next track...';
    if (action === 'prev') return 'Going to previous track...';
    if (args.folder) return `Playing music folder "${args.folder}"...`;
    if (args.track) return `Playing track "${args.track}"...`;
    if (Array.isArray(args.playlist) && args.playlist.length > 0) {
        return `Playing playlist (${args.playlist.length} items)...`;
    }
    return 'Updating local music...';
}

/**
 * Register or unregister the LocalMusicControl function tool in SillyTavern
 * based on the current settings and library state.
 *
 * @param {Object} controller
 * @param {() => object} controller.getContext
 * @param {() => object} controller.getSettings
 * @param {() => Array<object>} controller.getTracks
 * @param {(entries: Array<object>, messageId: number|null) => Promise<void>} controller.executeEntries
 */
export function syncFunctionToolRegistration(controller) {
    const ctx = controller.getContext();
    if (!ctx || typeof ctx.registerFunctionTool !== 'function' || typeof ctx.unregisterFunctionTool !== 'function') {
        return;
    }

    const settings = controller.getSettings();
    const shouldEnable = Boolean(settings.enabled && settings.triggerMode === TRIGGER_MODES.TOOL_CALL);

    if (!shouldEnable) {
        ctx.unregisterFunctionTool(TOOL_NAME);
        return;
    }

    ctx.registerFunctionTool({
        name: TOOL_NAME,
        displayName: 'Local Music Control',
        description: 'Play, queue, pause, resume, skip, or stop local background music tracks and folders inside SillyTavern. Prefer passing a folder name to play an entire mood folder at once.',
        parameters: TOOL_PARAMETERS,
        stealth: false,
        shouldRegister: () => {
            const s = controller.getSettings();
            return Boolean(s.enabled && s.triggerMode === TRIGGER_MODES.TOOL_CALL && controller.getTracks().length > 0);
        },
        formatMessage: formatToolCallMessage,
        action: async (args) => handleMusicToolCall({
            args,
            settings: controller.getSettings(),
            tracks: controller.getTracks(),
            executeEntries: controller.executeEntries,
        }),
    });
}

/**
 * Inspect whether SillyTavern's current API connection supports tool calling.
 * @param {object} ctx
 * @returns {{ supported: boolean, active: boolean }}
 */
export function getToolCallingSupport(ctx) {
    try {
        const active = typeof ctx?.isToolCallingSupported === 'function'
            && Boolean(ctx.isToolCallingSupported());
        if (active) return { supported: true, active: true };

        // isToolCallingSupported() already folds in the Function Calling checkbox,
        // so inspect it separately to distinguish "disabled" from "unsupported".
        const isChatCompletion = ctx?.mainApi === 'openai';
        const functionCallingOn = Boolean(ctx?.chatCompletionSettings?.function_calling);
        return { supported: isChatCompletion && !functionCallingOn, active: false };
    } catch {
        return { supported: false, active: false };
    }
}
