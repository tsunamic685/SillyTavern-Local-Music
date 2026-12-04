import test from 'node:test';
import assert from 'node:assert/strict';

import { LOOP_MODES, MODULE_NAME, mergeSettings } from '../src/constants.js';
import { LocalMusicPlayer } from '../src/player.js';
import {
    createPlaybackSnapshot,
    persistChatPlaybackState,
    readChatPlayback,
    resolvePlaybackSnapshot,
    writeChatPlayback,
} from '../src/playback-state.js';

const LIBRARY = [
    { id: 'a', fileName: 'distant_thunder.wav', relativePath: 'ambient/distant_thunder.wav', displayName: 'distant_thunder' },
    { id: 'b', fileName: 'rainy_night.wav', relativePath: 'ambient/rainy_night.wav', displayName: 'rainy_night' },
    { id: 'c', fileName: 'tavern_lute.wav', relativePath: 'fantasy/tavern_lute.wav', displayName: 'tavern_lute' },
];

class MockAudio extends EventTarget {
    constructor({ blockAutoplay = false, duration = 200 } = {}) {
        super();
        this._src = '';
        this.preload = 'metadata';
        this.paused = true;
        this.ended = false;
        this.loop = false;
        this.muted = false;
        this.volume = 1;
        this.currentTime = 0;
        this.duration = NaN;
        this.readyState = 0;
        this.error = null;
        this._blockAutoplay = blockAutoplay;
        this._nextDuration = duration;
    }

    get src() {
        return this._src;
    }

    set src(value) {
        this._src = value;
        this.paused = true;
        this.ended = false;
        this.readyState = 0;
        this.duration = NaN;
        this.currentTime = 0;
    }

    removeAttribute(name) {
        if (name === 'src') {
            this._src = '';
        }
    }

    load() {
        this.paused = true;
        this.ended = false;
        this.readyState = 0;
        this.duration = NaN;
        this.currentTime = 0;
    }

    async play() {
        if (this._blockAutoplay) {
            const err = new Error('Autoplay prevented');
            err.name = 'NotAllowedError';
            throw err;
        }
        this.paused = false;
        this.dispatchEvent(new Event('play'));
    }

    pause() {
        const wasPlaying = !this.paused;
        this.paused = true;
        if (wasPlaying) {
            // Simulate browser's asynchronous pause event after pause() returns
            queueMicrotask(() => this.dispatchEvent(new Event('pause')));
        }
    }

    finishLoadingMetadata(duration = this._nextDuration) {
        this.duration = duration;
        this.readyState = 1;
        this.dispatchEvent(new Event('loadedmetadata'));
    }
}

test('createPlaybackSnapshot serializes active queue, position, and loop/shuffle settings', () => {
    assert.equal(createPlaybackSnapshot({ queue: [] }), null);

    const snapshot = createPlaybackSnapshot(
        {
            queue: [LIBRARY[1], LIBRARY[0]],
            currentTrack: LIBRARY[0],
            currentIndex: 1,
            currentTime: 14.27,
            isPlaying: true,
            loopMode: LOOP_MODES.PLAYLIST,
            shuffle: true,
            trackVolume: 0.8,
            activeMessageId: 4,
            activeCardKey: 'msg-4-cmd-0',
        },
        [LIBRARY[0], LIBRARY[1]],
    );

    assert.equal(snapshot.version, 1);
    assert.deepEqual(snapshot.queue, ['ambient/rainy_night.wav', 'ambient/distant_thunder.wav']);
    assert.deepEqual(snapshot.originalQueue, ['ambient/distant_thunder.wav', 'ambient/rainy_night.wav']);
    assert.equal(snapshot.currentTrackPath, 'ambient/distant_thunder.wav');
    assert.equal(snapshot.currentIndex, 1);
    assert.equal(snapshot.currentTime, 14.3);
    assert.equal(snapshot.wasPlaying, true);
    assert.equal(snapshot.loopMode, LOOP_MODES.PLAYLIST);
    assert.equal(snapshot.shuffle, true);
    assert.equal(snapshot.trackVolume, 0.8);
    assert.equal(snapshot.activeMessageId, 4);

    // Autoplay-blocked restore preserves wasPlaying: true even while audio.paused is true
    const blockedSnapshot = createPlaybackSnapshot({
        queue: [LIBRARY[0]],
        currentTrack: LIBRARY[0],
        currentIndex: 0,
        currentTime: 45,
        isPlaying: false,
        blockedByAutoplay: true,
        loopMode: LOOP_MODES.TRACK,
        shuffle: false,
        trackVolume: 1,
    });
    assert.equal(blockedSnapshot.wasPlaying, true);
});

test('resolvePlaybackSnapshot restores tracks, skips missing files, and preserves current track index', () => {
    const snapshot = {
        queue: ['deleted/gone.mp3', 'ambient/rainy_night.wav', 'fantasy/tavern_lute.wav'],
        originalQueue: ['deleted/gone.mp3', 'ambient/rainy_night.wav', 'fantasy/tavern_lute.wav'],
        currentTrackPath: 'fantasy/tavern_lute.wav',
        currentIndex: 2,
        currentTime: 22.5,
        wasPlaying: false,
        loopMode: LOOP_MODES.PLAYLIST,
        shuffle: false,
        trackVolume: 0.6,
        activeMessageId: 2,
        activeCardKey: 'msg-2-cmd-0',
    };

    const restored = resolvePlaybackSnapshot(snapshot, LIBRARY);
    assert.ok(restored);
    assert.equal(restored.missingCount, 1);
    assert.deepEqual(restored.queue.map(t => t.id), ['b', 'c']);
    // Current track shifted from index 2 -> index 1 after skipping missing track
    assert.equal(restored.startIndex, 1);
    assert.equal(restored.startTime, 22.5);
    assert.equal(restored.autoPlay, false);
    assert.equal(restored.loopMode, LOOP_MODES.PLAYLIST);
    assert.equal(restored.trackVolume, 0.6);

    // Returns null if none of the saved tracks exist anymore
    assert.equal(resolvePlaybackSnapshot({ queue: ['missing/only.mp3'] }, LIBRARY), null);
});

test('resolvePlaybackSnapshot uses exact relativePath and does not swap same-named files from other folders', () => {
    const dupLibrary = [
        { id: 'town', fileName: 'theme.mp3', relativePath: 'town/theme.mp3', displayName: 'theme' },
        { id: 'c', fileName: 'tavern_lute.wav', relativePath: 'fantasy/tavern_lute.wav', displayName: 'tavern_lute' },
    ];

    // battle/theme.mp3 was deleted; town/theme.mp3 must NOT be silently substituted
    assert.equal(
        resolvePlaybackSnapshot({ queue: ['battle/theme.mp3'], currentTrackPath: 'battle/theme.mp3' }, dupLibrary),
        null,
    );

    // When the active track was deleted, it is counted as missing and startTime resets to 0 for the fallback track
    const partial = resolvePlaybackSnapshot(
        {
            queue: ['battle/theme.mp3', 'fantasy/tavern_lute.wav'],
            originalQueue: ['battle/theme.mp3', 'fantasy/tavern_lute.wav'],
            currentTrackPath: 'battle/theme.mp3',
            currentIndex: 0,
            currentTime: 75,
            wasPlaying: true,
        },
        dupLibrary,
    );
    assert.ok(partial);
    assert.equal(partial.missingCount, 1);
    assert.deepEqual(partial.queue.map(t => t.id), ['c']);
    assert.equal(partial.startIndex, 0);
    assert.equal(partial.startTime, 0);

    // Bare filename fallback still works when a snapshot entry has no directory separator
    const bare = resolvePlaybackSnapshot(
        { queue: ['theme.mp3'], currentTrackPath: 'theme.mp3', currentTime: 12 },
        dupLibrary,
    );
    assert.ok(bare);
    assert.deepEqual(bare.queue.map(t => t.id), ['town']);
    assert.equal(bare.startTime, 12);
});

test('readChatPlayback and writeChatPlayback store and clear metadata cleanly', () => {
    const metadata = {};
    assert.equal(readChatPlayback(metadata), null);

    const snapshot = createPlaybackSnapshot({
        queue: [LIBRARY[2]],
        currentTrack: LIBRARY[2],
        currentIndex: 0,
        currentTime: 5,
        isPlaying: true,
        loopMode: LOOP_MODES.TRACK,
        shuffle: false,
        trackVolume: 1,
    });

    assert.equal(writeChatPlayback(metadata, snapshot), true);
    assert.deepEqual(readChatPlayback(metadata), snapshot);
    assert.ok(MODULE_NAME in metadata);

    // Clearing removes the key and returns false if already cleared
    assert.equal(writeChatPlayback(metadata, null), true);
    assert.equal(readChatPlayback(metadata), null);
    assert.equal(MODULE_NAME in metadata, false);
    assert.equal(writeChatPlayback(metadata, null), false);
});

test('persistChatPlaybackState leaves saved metadata intact when queue is empty unless clear is explicit', async () => {
    const existing = createPlaybackSnapshot({
        queue: [LIBRARY[0]],
        currentTrack: LIBRARY[0],
        currentIndex: 0,
        currentTime: 90,
        isPlaying: false,
        loopMode: LOOP_MODES.TRACK,
        shuffle: false,
        trackVolume: 1,
    });
    const chatMetadata = { [MODULE_NAME]: existing };
    let debouncedSaves = 0;
    let immediateSaves = 0;
    const ctx = {
        chatMetadata,
        saveMetadataDebounced: () => { debouncedSaves++; },
        saveMetadata: async () => { immediateSaves++; },
    };
    const settings = mergeSettings();
    const audio = new MockAudio({ duration: 180 });
    const player = new LocalMusicPlayer({ audio, fadeMs: 0 });

    // Empty-queue statechange (e.g. volume nudge before scan) must NOT wipe saved snapshot
    const savedEmpty = persistChatPlaybackState({
        player,
        settings,
        ctx,
        currentChatId: 'chat-a',
        activeChatId: 'chat-a',
    });
    assert.equal(savedEmpty, false);
    assert.deepEqual(readChatPlayback(chatMetadata), existing);
    assert.equal(debouncedSaves, 0);

    // Async pause event firing after suppressed player.clear() must NOT wipe the target chat's snapshot
    let suppressed = false;
    player.addEventListener('statechange', () => {
        persistChatPlaybackState({
            player,
            settings,
            ctx,
            currentChatId: 'chat-a',
            activeChatId: 'chat-a',
            suppressed,
        });
    });
    suppressed = true;
    await player.playTracks([LIBRARY[1]], { autoPlay: true });
    await player.clear({ fade: false });
    suppressed = false;
    // Flush the queued async 'pause' event after suppression ends
    await Promise.resolve();
    assert.deepEqual(readChatPlayback(chatMetadata), existing);
    assert.equal(debouncedSaves, 0);

    // Pending initial scan restore or chat mismatch must NOT overwrite saved metadata
    suppressed = true;
    await player.playTracks([LIBRARY[2]], { autoPlay: true });
    suppressed = false;
    assert.equal(
        persistChatPlaybackState({
            player,
            settings,
            ctx,
            currentChatId: 'chat-a',
            activeChatId: 'chat-a',
            pendingRestore: true,
        }),
        false,
    );
    assert.equal(
        persistChatPlaybackState({
            player,
            settings,
            ctx,
            currentChatId: 'chat-b',
            activeChatId: 'chat-a',
        }),
        false,
    );
    assert.deepEqual(readChatPlayback(chatMetadata), existing);

    // Explicit clear removes saved snapshot and saves immediately
    const cleared = persistChatPlaybackState({
        player,
        settings,
        ctx,
        currentChatId: 'chat-a',
        activeChatId: 'chat-a',
        immediate: true,
        clear: true,
    });
    assert.equal(cleared, true);
    assert.equal(readChatPlayback(chatMetadata), null);
    assert.equal(immediateSaves, 1);
});

test('paused restore and autoplay-blocked restore preserve currentTime and wasPlaying across async loadedmetadata', async () => {
    const settings = mergeSettings();

    // Case 1: Paused restore at 90s
    {
        const audio = new MockAudio({ duration: 200 });
        const player = new LocalMusicPlayer({ audio, fadeMs: 0 });
        const initialSnapshot = createPlaybackSnapshot({
            queue: [LIBRARY[1]],
            currentTrack: LIBRARY[1],
            currentIndex: 0,
            currentTime: 90,
            isPlaying: false,
            loopMode: LOOP_MODES.TRACK,
            shuffle: false,
            trackVolume: 1,
        });
        const ctx = {
            chatMetadata: { [MODULE_NAME]: initialSnapshot },
            saveMetadataDebounced: () => {},
        };

        let suppressed = false;
        let lastTimeSaveAt = 0;
        const persist = () => {
            if (persistChatPlaybackState({
                player,
                settings,
                ctx,
                currentChatId: 'chat-a',
                activeChatId: 'chat-a',
                suppressed,
            })) {
                lastTimeSaveAt = Date.now();
            }
        };

        player.addEventListener('statechange', persist);
        player.addEventListener('seek', persist);
        player.addEventListener('timeupdate', () => {
            if (Date.now() - lastTimeSaveAt >= 3000) persist();
        });

        // Restore inside suppression (mirrors index.js)
        suppressed = true;
        const resolved = resolvePlaybackSnapshot(initialSnapshot, LIBRARY);
        await player.restoreSnapshot(resolved);
        suppressed = false;

        // Pending seek is active before loadedmetadata -> nudging volume must not save 0:00
        assert.equal(player.hasPendingSeek, true);
        player.setMasterVolume(0.5);
        assert.equal(readChatPlayback(ctx.chatMetadata).currentTime, 90);

        // Metadata finishes loading AFTER suppression has ended
        const seenStateTimes = [];
        player.addEventListener('statechange', (e) => seenStateTimes.push(e.detail.currentTime));
        audio.finishLoadingMetadata(200);

        assert.equal(player.hasPendingSeek, false);
        assert.equal(audio.currentTime, 90);
        assert.deepEqual(seenStateTimes, [90]);
        assert.equal(readChatPlayback(ctx.chatMetadata).currentTime, 90);
        assert.equal(readChatPlayback(ctx.chatMetadata).wasPlaying, false);
    }

    // Case 2: Playing restore blocked by browser autoplay (NotAllowedError) at 90s
    {
        const audio = new MockAudio({ blockAutoplay: true, duration: 200 });
        const player = new LocalMusicPlayer({ audio, fadeMs: 0 });
        const initialSnapshot = createPlaybackSnapshot({
            queue: [LIBRARY[0]],
            currentTrack: LIBRARY[0],
            currentIndex: 0,
            currentTime: 90,
            isPlaying: true,
            loopMode: LOOP_MODES.TRACK,
            shuffle: false,
            trackVolume: 1,
        });
        const ctx = {
            chatMetadata: { [MODULE_NAME]: initialSnapshot },
            saveMetadataDebounced: () => {},
        };

        let suppressed = false;
        const persist = () => persistChatPlaybackState({
            player,
            settings,
            ctx,
            currentChatId: 'chat-b',
            activeChatId: 'chat-b',
            suppressed,
        });

        player.addEventListener('statechange', persist);
        player.addEventListener('seek', persist);

        suppressed = true;
        const resolved = resolvePlaybackSnapshot(initialSnapshot, LIBRARY);
        await player.restoreSnapshot(resolved);
        suppressed = false;

        assert.equal(player.blockedByAutoplay, true);
        assert.equal(player.hasPendingSeek, true);

        audio.finishLoadingMetadata(200);

        assert.equal(player.hasPendingSeek, false);
        assert.equal(audio.currentTime, 90);
        assert.equal(readChatPlayback(ctx.chatMetadata).currentTime, 90);
        assert.equal(readChatPlayback(ctx.chatMetadata).wasPlaying, true);

        // Explicitly pausing an autoplay-blocked player clears blockedByAutoplay -> wasPlaying: false
        player.pause();
        assert.equal(player.blockedByAutoplay, false);
        assert.equal(readChatPlayback(ctx.chatMetadata).wasPlaying, false);
    }
});

test('interrupting clear({ fade: true }) with playTracks resolves cleanly without wiping the new queue', async () => {
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    let nextRafId = 1;
    const rafCallbacks = new Map();
    globalThis.requestAnimationFrame = (cb) => {
        const id = nextRafId++;
        rafCallbacks.set(id, cb);
        return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
        rafCallbacks.delete(id);
    };

    try {
        const audio = new MockAudio({ duration: 120 });
        const player = new LocalMusicPlayer({ audio, fadeMs: 300 });
        await player.playTracks([LIBRARY[0]], { autoPlay: true });
        audio.volume = 0.75;

        // Start a fading clear (suspends on RAF)
        const clearPromise = player.clear({ fade: true });
        assert.equal(rafCallbacks.size, 1);

        // Before the fade finishes, start playing another track
        await player.playTracks([LIBRARY[2]], { autoPlay: true });

        // The interrupted clear() must resolve cleanly (false) and NOT wipe the new queue
        const clearCompleted = await clearPromise;
        assert.equal(clearCompleted, false);
        assert.deepEqual(player.queue.map(t => t.id), ['c']);
        assert.equal(player.currentIndex, 0);
    } finally {
        globalThis.requestAnimationFrame = origRaf;
        globalThis.cancelAnimationFrame = origCancelRaf;
    }
});

test('player.prev() rewind emits seek and clears pending seek', async () => {
    const audio = new MockAudio({ duration: 180 });
    const player = new LocalMusicPlayer({ audio, fadeMs: 0 });
    await player.playTracks([LIBRARY[0]], { autoPlay: false, startTime: 40 });
    audio.finishLoadingMetadata(180);
    assert.equal(audio.currentTime, 40);

    let seekCount = 0;
    player.addEventListener('seek', () => { seekCount++; });

    await player.prev();
    assert.equal(audio.currentTime, 0);
    assert.equal(seekCount, 1);
    assert.equal(player.hasPendingSeek, false);
});
