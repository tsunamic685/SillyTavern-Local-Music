import test from 'node:test';
import assert from 'node:assert/strict';

import { LOOP_MODES, TRIGGER_MODES, mergeSettings } from '../src/constants.js';
import { buildCommandFromToolArgs } from '../src/parser.js';
import { buildExtensionPrompt, buildPromptPreview, buildSeparateResponsePrompt } from '../src/prompt-builder.js';
import { TOOL_NAME, formatToolCallMessage, getToolCallingSupport, handleMusicToolCall, syncFunctionToolRegistration } from '../src/tool-handler.js';
import { createSeparateDjRunner } from '../src/separate-dj.js';

const TRACKS = [
    { id: '1', fileName: 'tavern.wav', relativePath: 'fantasy/tavern.wav', displayName: 'tavern' },
    { id: '2', fileName: 'rain.wav', relativePath: 'ambient/rain.wav', displayName: 'rain' },
    { id: '3', fileName: 'thunder.wav', relativePath: 'ambient/thunder.wav', displayName: 'thunder' },
];

test('buildCommandFromToolArgs normalizes track, folder, playlist, and stop actions', () => {
    const folderCmd = buildCommandFromToolArgs({ action: 'play', folder: 'ambient', shuffle: true, volume: 0.7 });
    assert.equal(folderCmd.action, 'play');
    assert.deepEqual(folderCmd.folders, ['ambient']);
    assert.equal(folderCmd.loop, LOOP_MODES.PLAYLIST);
    assert.equal(folderCmd.shuffle, true);
    assert.equal(folderCmd.volume, 0.7);

    const playlistCmd = buildCommandFromToolArgs({ playlist: ['fantasy/tavern.wav', 'ambient/rain.wav'], loop: 'playlist' });
    assert.equal(playlistCmd.action, 'play');
    assert.deepEqual(playlistCmd.tracks, ['fantasy/tavern.wav', 'ambient/rain.wav']);
    assert.equal(playlistCmd.loop, LOOP_MODES.PLAYLIST);

    const stopCmd = buildCommandFromToolArgs({ action: 'stop' });
    assert.equal(stopCmd.action, 'stop');
    assert.equal(buildCommandFromToolArgs({ action: 'play' }), null);
});

test('handleMusicToolCall executes resolved folder playback and reports unmatched queries', async () => {
    const executed = [];
    const executeEntries = async (entries) => {
        executed.push(...entries);
    };

    const okMsg = await handleMusicToolCall({
        args: { action: 'play', folder: 'ambient', loop: 'playlist', shuffle: true },
        settings: mergeSettings(),
        tracks: TRACKS,
        executeEntries,
    });
    assert.equal(executed.length, 1);
    assert.deepEqual(executed[0].resolved.map(t => t.id), ['2', '3']);
    assert.ok(okMsg.includes('ambient/rain.wav'));
    assert.ok(okMsg.includes('2 tracks in playlist'));

    const missingMsg = await handleMusicToolCall({
        args: { action: 'play', track: 'nonexistent.mp3' },
        settings: mergeSettings(),
        tracks: TRACKS,
        executeEntries,
    });
    assert.ok(missingMsg.includes('Could not find'));
    assert.equal(formatToolCallMessage({ action: 'play', folder: 'ambient' }), 'Playing music folder "ambient"...');

    // Bare folder name passed via `track` upgrades loop to playlist and reports upgraded loop mode
    const upgradedMsg = await handleMusicToolCall({
        args: { action: 'play', track: 'ambient' },
        settings: mergeSettings(),
        tracks: TRACKS,
        executeEntries,
    });
    assert.ok(upgradedMsg.includes('loop: playlist'));
});

test('syncFunctionToolRegistration registers in tool_call mode and unregisters in inline/separate modes', () => {
    const calls = [];
    const mockCtx = {
        registerFunctionTool: (def) => calls.push(['register', def.name, def.shouldRegister()]),
        unregisterFunctionTool: (name) => calls.push(['unregister', name]),
    };

    syncFunctionToolRegistration({
        getContext: () => mockCtx,
        getSettings: () => mergeSettings({ triggerMode: TRIGGER_MODES.TOOL_CALL }),
        getTracks: () => TRACKS,
        executeEntries: async () => {},
    });
    assert.deepEqual(calls[0], ['register', TOOL_NAME, true]);

    syncFunctionToolRegistration({
        getContext: () => mockCtx,
        getSettings: () => mergeSettings({ triggerMode: TRIGGER_MODES.SEPARATE }),
        getTracks: () => TRACKS,
        executeEntries: async () => {},
    });
    assert.deepEqual(calls[1], ['unregister', TOOL_NAME]);
});

test('per-mode prompt builders match inline, tool_call, and separate_response behavior', () => {
    const toolSettings = mergeSettings({ triggerMode: TRIGGER_MODES.TOOL_CALL });
    const toolPrompt = buildExtensionPrompt({ settings: toolSettings, tracks: TRACKS });
    assert.ok(toolPrompt.includes('LocalMusicControl'));
    assert.ok(toolPrompt.includes('[ambient] (2 tracks):'));

    const sepSettings = mergeSettings({ triggerMode: TRIGGER_MODES.SEPARATE, separateContextMessages: 2 });
    // Separate mode keeps main chat prompt completely clean
    assert.equal(buildExtensionPrompt({ settings: sepSettings, tracks: TRACKS }), '');
    // Preview still renders the separate DJ system prompt
    assert.ok(buildPromptPreview({ settings: sepSettings, tracks: TRACKS }).includes('NONE'));

    const { systemPrompt, userPrompt } = buildSeparateResponsePrompt({
        settings: sepSettings,
        tracks: TRACKS,
        recentMessages: [
            { name: 'System', is_system: true, mes: 'ignored' },
            { name: 'Hero', is_user: true, mes: 'We enter the tavern.' },
            { name: 'Bard', is_user: false, mes: 'Storm clouds gather outside. [music stop]' },
        ],
    });
    assert.ok(systemPrompt.includes('background music director'));
    assert.ok(userPrompt.includes('Hero: We enter the tavern.'));
    assert.ok(userPrompt.includes('Bard: Storm clouds gather outside.'));
    assert.ok(!userPrompt.includes('[music stop]'));
    assert.ok(!userPrompt.includes('System:'));
});

test('createSeparateDjRunner plays resolved command, ignores NONE, and drops stale responses', async () => {
    const executed = [];
    const statuses = [];
    let replyValue = '[music folder="ambient" loop="playlist"]';

    const runner = createSeparateDjRunner({
        getContext: () => ({
            chat: [{ name: 'Bard', is_user: false, mes: 'Rain begins to fall.' }],
            generateRaw: async () => replyValue,
        }),
        getSettings: () => mergeSettings({ triggerMode: TRIGGER_MODES.SEPARATE }),
        getTracks: () => TRACKS,
        getPlaybackState: () => null,
        executeEntries: async (entries) => executed.push(...entries),
        onStatus: (s) => statuses.push(s),
    });

    const r1 = await runner.run({ messageId: 1 });
    assert.equal(r1.ok, true);
    assert.equal(r1.action, 'play');
    assert.equal(executed.length, 1);
    assert.deepEqual(executed[0].resolved.map(t => t.id), ['2', '3']);

    // NONE keeps playback unchanged
    replyValue = 'NONE';
    const r2 = await runner.run({ messageId: 2 });
    assert.equal(r2.ok, true);
    assert.equal(r2.action, 'none');
    assert.equal(executed.length, 1);

    // Concurrent calls: earlier slow call is discarded when a newer call completes
    let resolveSlow;
    let callCount = 0;
    const raceExecuted = [];
    const raceRunner = createSeparateDjRunner({
        getContext: () => ({
            chat: [{ name: 'Bard', is_user: false, mes: 'Scene shifts.' }],
            generateRaw: () => {
                callCount++;
                if (callCount === 1) {
                    return new Promise((resolve) => {
                        resolveSlow = () => resolve('[music play="fantasy/tavern.wav"]');
                    });
                }
                return Promise.resolve('[music action="stop"]');
            },
        }),
        getSettings: () => mergeSettings({ triggerMode: TRIGGER_MODES.SEPARATE }),
        getTracks: () => TRACKS,
        getPlaybackState: () => null,
        executeEntries: async (entries) => raceExecuted.push(...entries),
    });

    const pSlow = raceRunner.run({ messageId: 1 });
    const pFast = raceRunner.run({ messageId: 2 });
    await pFast;
    resolveSlow();
    const slowRes = await pSlow;

    assert.equal(slowRes.skipped, true);
    assert.equal(raceExecuted.length, 1);
    assert.equal(raceExecuted[0].command.action, 'stop');
});

test('separateDj cancel() discards in-flight reply and disabled extension blocks run()', async () => {
    let finishReply;
    const executed = [];
    const runner = createSeparateDjRunner({
        getContext: () => ({
            chat: [{ name: 'Bard', is_user: false, mes: 'In chat A.' }],
            generateRaw: () => new Promise((resolve) => {
                finishReply = () => resolve('[music play="fantasy/tavern.wav"]');
            }),
        }),
        getSettings: () => mergeSettings({ triggerMode: TRIGGER_MODES.SEPARATE }),
        getTracks: () => TRACKS,
        getPlaybackState: () => null,
        executeEntries: async (entries) => executed.push(...entries),
    });

    const pending = runner.run({ messageId: 1 });
    assert.equal(runner.isBusy(), true);
    runner.cancel();
    assert.equal(runner.isBusy(), false);
    finishReply();
    const res = await pending;
    assert.equal(res.skipped, true);
    assert.equal(executed.length, 0);

    // Disabled extension blocks run()
    const disabledRunner = createSeparateDjRunner({
        getContext: () => ({ chat: [], generateRaw: async () => '[music play="fantasy/tavern.wav"]' }),
        getSettings: () => mergeSettings({ enabled: false }),
        getTracks: () => TRACKS,
        getPlaybackState: () => null,
        executeEntries: async (entries) => executed.push(...entries),
    });
    const disabledRes = await disabledRunner.run();
    assert.equal(disabledRes.ok, false);
    assert.equal(disabledRes.skipped, true);
    assert.equal(executed.length, 0);
});

test('getToolCallingSupport distinguishes active, disabled checkbox, and unsupported API', () => {
    assert.deepEqual(
        getToolCallingSupport({ isToolCallingSupported: () => true }),
        { supported: true, active: true },
    );
    assert.deepEqual(
        getToolCallingSupport({
            isToolCallingSupported: () => false,
            mainApi: 'openai',
            chatCompletionSettings: { function_calling: false },
        }),
        { supported: true, active: false },
    );
    assert.deepEqual(
        getToolCallingSupport({
            isToolCallingSupported: () => false,
            mainApi: 'kobold',
            chatCompletionSettings: { function_calling: false },
        }),
        { supported: false, active: false },
    );
});

test('separate DJ raises default max tokens for reasoning models, supports 0 (ST default), and ignores thinking blocks', async () => {
    // Default and legacy 120-token migration
    assert.equal(mergeSettings().separateMaxTokens, 4096);
    assert.equal(mergeSettings({ separateMaxTokens: 120 }).separateMaxTokens, 4096);
    assert.equal(mergeSettings({ separateMaxTokens: 0 }).separateMaxTokens, 0);
    assert.equal(mergeSettings({ separateMaxTokens: 8192 }).separateMaxTokens, 8192);
    assert.equal(mergeSettings({ separateMaxTokens: 99999 }).separateMaxTokens, 32768);

    const seenLengths = [];
    const executed = [];
    let reply = '<think>Maybe [music play="fantasy/tavern.wav"]? Actually keep current.</think>\nNONE';
    let currentSettings = mergeSettings({ triggerMode: TRIGGER_MODES.SEPARATE });

    const runner = createSeparateDjRunner({
        getContext: () => ({
            chat: [{ name: 'Bard', is_user: false, mes: 'The fire crackles softly.' }],
            generateRaw: async (opts) => {
                seenLengths.push(opts.responseLength);
                return reply;
            },
        }),
        getSettings: () => currentSettings,
        getTracks: () => TRACKS,
        getPlaybackState: () => null,
        executeEntries: async (entries) => executed.push(...entries),
    });

    // Reasoning block mentioning a track followed by NONE must NOT play the track
    const rNone = await runner.run();
    assert.equal(rNone.ok, true);
    assert.equal(rNone.action, 'none');
    assert.equal(executed.length, 0);
    assert.equal(seenLengths[0], 4096);

    // Reasoning block followed by actual command plays only the final command
    reply = '<think>Not [music play="ambient/rain.wav"], tavern fits better.</think>\n[music play="fantasy/tavern.wav"]';
    currentSettings = mergeSettings({ triggerMode: TRIGGER_MODES.SEPARATE, separateMaxTokens: 0 });
    const rPlay = await runner.run();
    assert.equal(rPlay.ok, true);
    assert.equal(rPlay.action, 'play');
    assert.equal(executed.length, 1);
    assert.deepEqual(executed[0].resolved.map(t => t.id), ['1']);
    assert.equal(seenLengths[1], null);
});
