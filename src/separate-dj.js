import { DEFAULT_SETTINGS } from './constants.js';
import { parseMusicCommands, resolveCommandTracks } from './parser.js';
import { buildSeparateResponsePrompt } from './prompt-builder.js';

/**
 * Strip reasoning blocks (`<think>...</think>`, `<thought>...</thought>`, `<reasoning>...</reasoning>`)
 * including any truncated unclosed trailing reasoning block, so thinking text cannot trigger music tags.
 * @param {string} text
 * @returns {string}
 */
function stripReasoningBlocks(text) {
    return String(text || '')
        .replace(/<(think|thought|reasoning)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<(think|thought|reasoning)\b[^>]*>[\s\S]*$/gi, '')
        .trim();
}

/**
 * Create a coordinator for separate background AI music-selection requests.
 * Guards against overlapping / stale responses so only the latest scene turn applies.
 *
 * @param {Object} controller
 * @param {() => object} controller.getContext
 * @param {() => object} controller.getSettings
 * @param {() => Array<object>} controller.getTracks
 * @param {() => object|null} controller.getPlaybackState
 * @param {(entries: Array<object>, messageId: number|null) => Promise<void>} controller.executeEntries
 * @param {(status: { busy: boolean, message: string, isError?: boolean }) => void} [controller.onStatus]
 */
export function createSeparateDjRunner(controller) {
    let requestSeq = 0;
    let inFlight = false;

    /**
     * Trigger a separate background AI request to pick/change/stop music based on recent chat messages.
     * @param {{ messageId?: number|null }} [options]
     * @returns {Promise<{ ok: boolean, skipped?: boolean, action?: string, summary?: string, error?: string }>}
     */
    async function run({ messageId = null } = {}) {
        const ctx = controller.getContext();
        const settings = controller.getSettings();
        const tracks = controller.getTracks();

        if (!settings?.enabled) {
            return { ok: false, skipped: true, error: 'Extension is disabled.' };
        }
        if (!Array.isArray(tracks) || tracks.length === 0) {
            return { ok: false, skipped: true, error: 'No audio tracks are indexed.' };
        }
        if (typeof ctx?.generateRaw !== 'function') {
            const error = 'SillyTavern generateRaw API is unavailable.';
            controller.onStatus?.({ busy: false, message: error, isError: true });
            return { ok: false, error };
        }

        const seq = ++requestSeq;
        inFlight = true;
        controller.onStatus?.({ busy: true, message: 'AI DJ is choosing music...' });

        try {
            const { systemPrompt, userPrompt } = buildSeparateResponsePrompt({
                settings,
                tracks,
                playbackState: controller.getPlaybackState(),
                recentMessages: ctx.chat || [],
            });

            const maxTokens = Number(settings.separateMaxTokens);
            const responseLength = maxTokens === 0
                ? null
                : (Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : DEFAULT_SETTINGS.separateMaxTokens);

            const rawReply = await ctx.generateRaw({
                prompt: userPrompt,
                systemPrompt,
                responseLength,
                trimNames: true,
            });

            // Ignore if a newer request superseded this one
            if (seq !== requestSeq) {
                return { ok: true, skipped: true, summary: 'Superseded by newer message.' };
            }

            const replyText = stripReasoningBlocks(rawReply);
            if (!replyText || /^none\b/i.test(replyText)) {
                controller.onStatus?.({ busy: false, message: 'AI DJ kept current music.' });
                return { ok: true, action: 'none', summary: 'Kept current music unchanged.' };
            }

            const commands = parseMusicCommands(replyText, {
                defaultSingleLoop: settings.defaultSingleLoop,
                defaultPlaylistLoop: settings.defaultPlaylistLoop,
            });

            if (commands.length === 0) {
                controller.onStatus?.({ busy: false, message: 'AI DJ made no music change.' });
                return { ok: true, action: 'none', summary: 'No music command returned.' };
            }

            const entries = commands.map(cmd => resolveCommandTracks(cmd, tracks));
            const actionable = entries.filter(e =>
                ['stop', 'pause', 'resume', 'next', 'prev'].includes(e.command.action) || e.resolved.length > 0,
            );

            if (actionable.length === 0) {
                const missing = entries.flatMap(e => e.unresolved).join(', ');
                const msg = missing ? `AI DJ picked unknown track/folder: ${missing}` : 'AI DJ response could not be resolved.';
                controller.onStatus?.({ busy: false, message: msg, isError: true });
                return { ok: false, error: msg };
            }

            await controller.executeEntries(actionable, messageId);

            const last = actionable[actionable.length - 1];
            const summary = last.resolved.length > 0
                ? `AI DJ playing ${last.resolved[0].relativePath}${last.resolved.length > 1 ? ` (+${last.resolved.length - 1} more)` : ''}`
                : `AI DJ: ${last.command.action}`;

            controller.onStatus?.({ busy: false, message: summary });
            return { ok: true, action: last.command.action, summary };
        } catch (err) {
            if (seq !== requestSeq) {
                return { ok: false, skipped: true };
            }
            const msg = err?.message || 'Separate AI music request failed (is an API connected?)';
            console.warn('[Local Music] Separate AI DJ request failed:', err);
            controller.onStatus?.({ busy: false, message: msg, isError: true });
            return { ok: false, error: msg };
        } finally {
            if (seq === requestSeq) {
                inFlight = false;
            }
        }
    }

    /**
     * Invalidate any in-flight request so its reply is discarded (e.g., on chat change or disable).
     */
    function cancel() {
        requestSeq++;
        if (inFlight) {
            inFlight = false;
            controller.onStatus?.({ busy: false, message: '' });
        }
    }

    return {
        run,
        cancel,
        isBusy: () => inFlight,
    };
}
