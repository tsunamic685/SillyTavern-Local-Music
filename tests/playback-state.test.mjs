import test from 'node:test';
import assert from 'node:assert/strict';

import { LOOP_MODES, MODULE_NAME } from '../src/constants.js';
import {
    createPlaybackSnapshot,
    readChatPlayback,
    resolvePlaybackSnapshot,
    writeChatPlayback,
} from '../src/playback-state.js';

const LIBRARY = [
    { id: 'a', fileName: 'distant_thunder.wav', relativePath: 'ambient/distant_thunder.wav', displayName: 'distant_thunder' },
    { id: 'b', fileName: 'rainy_night.wav', relativePath: 'ambient/rainy_night.wav', displayName: 'rainy_night' },
    { id: 'c', fileName: 'tavern_lute.wav', relativePath: 'fantasy/tavern_lute.wav', displayName: 'tavern_lute' },
];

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
