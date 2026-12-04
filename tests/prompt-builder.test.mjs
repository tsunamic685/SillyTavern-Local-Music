import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SETTINGS, mergeSettings } from '../src/constants.js';
import { buildExtensionPrompt, formatCurrentPlayback, formatTrackList } from '../src/prompt-builder.js';

const TRACKS = [
    { id: '1', fileName: 'tavern.mp3', relativePath: 'fantasy/tavern.mp3', displayName: 'tavern' },
    { id: '2', fileName: 'rain.ogg', relativePath: 'ambient/rain.ogg', displayName: 'rain' },
    { id: '3', fileName: 'boss.flac', relativePath: 'combat/boss.flac', displayName: 'boss' },
];

test('returns empty string when disabled, prompt injection off, or no tracks', () => {
    assert.equal(buildExtensionPrompt({ settings: mergeSettings({ enabled: false }), tracks: TRACKS }), '');
    assert.equal(buildExtensionPrompt({ settings: mergeSettings({ injectPrompt: false }), tracks: TRACKS }), '');
    assert.equal(buildExtensionPrompt({ settings: mergeSettings(), tracks: [] }), '');
});

test('uses grouped-by-folder format by default and injects current playback status', () => {
    const albumTracks = [
        ...TRACKS,
        { id: '4', fileName: 'thunder.ogg', relativePath: 'ambient/thunder.ogg', displayName: 'thunder' },
    ];
    const prompt = buildExtensionPrompt({
        settings: mergeSettings(),
        tracks: albumTracks,
        playbackState: {
            isPlaying: true,
            currentTrack: TRACKS[0],
            queue: [TRACKS[0], TRACKS[1]],
            currentIndex: 0,
            loopMode: 'playlist',
            shuffle: false,
        },
    });
    // Folder name mentioned once as header, bare filenames listed beneath
    assert.ok(prompt.includes('[ambient] (2 tracks):'));
    assert.ok(prompt.includes('- rain.ogg'));
    assert.ok(prompt.includes('- thunder.ogg'));
    assert.ok(prompt.includes('[fantasy] (1 track):'));
    assert.ok(prompt.includes('- tavern.mp3'));
    // Avoids repeating relative path prefixes on each track and avoids duplicate Available Folders block
    assert.ok(!prompt.includes('- ambient/rain.ogg'));
    assert.ok(!prompt.includes('Available Folders'));
    assert.ok(prompt.includes('Playing "fantasy/tavern.mp3"'));
    assert.ok(prompt.includes('(track 1/2 in playlist)'));
    assert.ok(prompt.includes('[loop: playlist]'));
});

test('grouped format qualifies duplicate filenames across folders while keeping unique names short', () => {
    const dupTracks = [
        { id: '1', fileName: 'intro.mp3', relativePath: 'album_a/intro.mp3', displayName: 'intro' },
        { id: '2', fileName: 'tavern.mp3', relativePath: 'album_a/tavern.mp3', displayName: 'tavern' },
        { id: '3', fileName: 'Intro.mp3', relativePath: 'album_b/Intro.mp3', displayName: 'Intro' },
        { id: '4', fileName: 'finale.mp3', relativePath: 'album_b/finale.mp3', displayName: 'finale' },
    ];
    const list = formatTrackList(dupTracks, { listFormat: 'grouped' });
    assert.ok(list.text.includes('[album_a] (2 tracks):'));
    assert.ok(list.text.includes('- album_a/intro.mp3'));
    assert.ok(list.text.includes('- tavern.mp3'));
    assert.ok(!list.text.includes('- album_a/tavern.mp3'));
    assert.ok(list.text.includes('[album_b] (2 tracks):'));
    assert.ok(list.text.includes('- album_b/Intro.mp3'));
    assert.ok(list.text.includes('- finale.mp3'));
    assert.ok(!list.text.includes('- album_b/finale.mp3'));
});

test('supports filename-only format and maxTracksInPrompt cap', () => {
    const list = formatTrackList(TRACKS, { listFormat: 'filename', maxTracksInPrompt: 2 });
    assert.equal(list.shownCount, 2);
    assert.equal(list.totalCount, 3);
    assert.equal(list.truncated, true);
    assert.ok(list.text.includes('- tavern.mp3'));
    assert.ok(list.text.includes('- rain.ogg'));
    assert.ok(!list.text.includes('boss.flac'));
    assert.ok(list.text.includes('1 more tracks omitted'));
});

test('appends track list if custom template omits {{tracks}}', () => {
    const settings = mergeSettings({
        promptTemplate: 'Pick a song from the list below using [music play="..."].',
        includeCurrentTrack: false,
    });
    const prompt = buildExtensionPrompt({ settings, tracks: TRACKS });
    assert.ok(prompt.includes('Available Music:'));
    assert.ok(prompt.includes('[combat] (1 track):'));
    assert.ok(prompt.includes('- boss.flac'));
    assert.ok(!prompt.includes('Current music status'));
});

test('formatCurrentPlayback handles idle state', () => {
    assert.equal(formatCurrentPlayback(null), 'Current music status: Nothing is currently playing.');
    assert.equal(DEFAULT_SETTINGS.injectPrompt, true);
});

test('includes Available Folders in relative mode and supports folders-only mode', () => {
    const relativePrompt = buildExtensionPrompt({
        settings: mergeSettings({ listFormat: 'relative' }),
        tracks: TRACKS,
    });
    assert.ok(relativePrompt.includes('Available Folders'));
    assert.ok(relativePrompt.includes('- ambient/ (1 track)'));
    assert.ok(relativePrompt.includes('- fantasy/tavern.mp3'));
    assert.ok(relativePrompt.includes('[music folder='));

    const foldersOnlyPrompt = buildExtensionPrompt({
        settings: mergeSettings({ listFormat: 'folders' }),
        tracks: TRACKS,
    });
    assert.ok(foldersOnlyPrompt.includes('- fantasy/ (1 track)'));
    assert.ok(!foldersOnlyPrompt.includes('tavern.mp3'));
    assert.ok(!foldersOnlyPrompt.includes('Available Folders'));

    // Folder section respects maxTracksInPrompt cap in relative/filename modes
    const cappedPrompt = buildExtensionPrompt({
        settings: mergeSettings({ listFormat: 'relative', maxTracksInPrompt: 2 }),
        tracks: TRACKS,
    });
    assert.ok(cappedPrompt.includes('1 more folders omitted'));
});
