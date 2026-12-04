import test from 'node:test';
import assert from 'node:assert/strict';

import {
    listLibraryFolders,
    parseMusicCommands,
    resolveCommandTracks,
    resolveFolderTracks,
    resolveTrack,
    resolveTrackOrFolder,
    stripMusicTags,
    stripTagsFromChatMessages,
} from '../src/parser.js';
import { LOOP_MODES } from '../src/constants.js';

const SAMPLE_LIBRARY = [
    { id: '1', fileName: 'tavern_lute.mp3', relativePath: 'fantasy/tavern_lute.mp3', displayName: 'tavern_lute' },
    { id: '2', fileName: 'Rainy Night.ogg', relativePath: 'ambient/Rainy Night.ogg', displayName: 'Rainy Night' },
    { id: '3', fileName: 'boss-battle.flac', relativePath: 'combat/boss-battle.flac', displayName: 'boss-battle' },
    { id: '4', fileName: 'calm_theme_1.mp3', relativePath: 'ambient/calm_theme_1.mp3', displayName: 'calm_theme_1' },
    { id: '5', fileName: 'calm_theme_2.mp3', relativePath: 'ambient/calm_theme_2.mp3', displayName: 'calm_theme_2' },
];

test('parses single track command with loop and volume', () => {
    const msg = 'The bard tunes his instrument.\n[music play="fantasy/tavern_lute.mp3" loop="true" volume="0.65"]';
    const cmds = parseMusicCommands(msg);
    assert.equal(cmds.length, 1);
    assert.equal(cmds[0].action, 'play');
    assert.deepEqual(cmds[0].tracks, ['fantasy/tavern_lute.mp3']);
    assert.equal(cmds[0].loop, LOOP_MODES.TRACK);
    assert.equal(cmds[0].shuffle, false);
    assert.equal(cmds[0].volume, 0.65);
});

test('parses playlist command with pipe delimiter, loop, shuffle, and percentage volume', () => {
    const msg = 'A storm rolls in.\n[MUSIC playlist="ambient/Rainy Night.ogg | fantasy/tavern_lute.mp3" loop="playlist" shuffle="true" volume="80%"]';
    const cmds = parseMusicCommands(msg);
    assert.equal(cmds.length, 1);
    assert.equal(cmds[0].action, 'play');
    assert.deepEqual(cmds[0].tracks, ['ambient/Rainy Night.ogg', 'fantasy/tavern_lute.mp3']);
    assert.equal(cmds[0].loop, LOOP_MODES.PLAYLIST);
    assert.equal(cmds[0].shuffle, true);
    assert.equal(cmds[0].volume, 0.8);
});

test('parses action commands (stop, pause, resume, next, prev)', () => {
    assert.equal(parseMusicCommands('[music action="stop"]')[0].action, 'stop');
    assert.equal(parseMusicCommands('[music stop]')[0].action, 'stop');
    assert.equal(parseMusicCommands('[music pause]')[0].action, 'pause');
    assert.equal(parseMusicCommands('[music action="resume"]')[0].action, 'resume');
    assert.equal(parseMusicCommands('[music next]')[0].action, 'next');
    assert.equal(parseMusicCommands('[music previous]')[0].action, 'prev');
});

test('parses forgiving XML tags, shorthand colons, and smart quotes', () => {
    const xml = parseMusicCommands('<music play=“boss-battle.flac” loop=“false” />');
    assert.equal(xml.length, 1);
    assert.deepEqual(xml[0].tracks, ['boss-battle.flac']);
    assert.equal(xml[0].loop, LOOP_MODES.NONE);

    const shorthand = parseMusicCommands('[music: tavern_lute.mp3 | Rainy Night.ogg]');
    assert.equal(shorthand.length, 1);
    assert.deepEqual(shorthand[0].tracks, ['tavern_lute.mp3', 'Rainy Night.ogg']);
    assert.equal(shorthand[0].loop, LOOP_MODES.PLAYLIST);
});

test('ignores music tags inside fenced code blocks', () => {
    const text = 'Example:\n```\n[music play="tavern_lute.mp3"]\n```\nActual cue:\n[music play="boss-battle.flac" loop="track"]';
    const cmds = parseMusicCommands(text);
    assert.equal(cmds.length, 1);
    assert.deepEqual(cmds[0].tracks, ['boss-battle.flac']);
});

test('stripMusicTags removes tags cleanly while keeping prose and code blocks intact', () => {
    const text = 'She opens the tavern door.\n\n[music play="tavern_lute.mp3" loop="true"]\n\nWarm firelight spills out.\n```\n[music stop]\n```';
    const stripped = stripMusicTags(text);
    assert.ok(!stripped.includes('tavern_lute.mp3'));
    assert.ok(stripped.includes('She opens the tavern door.'));
    assert.ok(stripped.includes('Warm firelight spills out.'));
    assert.ok(stripped.includes('[music stop]'));
});

test('stripTagsFromChatMessages strips tags from outgoing chat history while respecting system/user flags', () => {
    const messages = [
        { is_system: true, is_user: false, mes: 'System note [music stop]' },
        { is_system: false, is_user: true, mes: 'Play tavern music [music play="tavern.mp3"]' },
        { is_system: false, is_user: false, mes: 'The bard strums a chord.\n[music folder="fantasy" loop="playlist"]' },
        { is_system: false, is_user: false, mes: 'No music tag here.' },
    ];
    const modified = stripTagsFromChatMessages(messages, { includeUser: false });
    assert.equal(modified, 1);
    assert.ok(messages[0].mes.includes('[music stop]'));
    assert.ok(messages[1].mes.includes('[music play="tavern.mp3"]'));
    assert.equal(messages[2].mes, 'The bard strums a chord.');
    assert.equal(messages[3].mes, 'No music tag here.');

    const modifiedWithUser = stripTagsFromChatMessages(messages, { includeUser: true });
    assert.equal(modifiedWithUser, 1);
    assert.equal(messages[1].mes, 'Play tavern music');

    // skipLast preserves the trailing message being continued
    const continueMessages = [
        { is_system: false, is_user: false, mes: 'Earlier scene.\n[music play="old.mp3"]' },
        { is_system: false, is_user: false, mes: 'Current scene.\n[music folder="tavern"]' },
    ];
    const continueModified = stripTagsFromChatMessages(continueMessages, { includeUser: true, skipLast: true });
    assert.equal(continueModified, 1);
    assert.equal(continueMessages[0].mes, 'Earlier scene.');
    assert.ok(continueMessages[1].mes.includes('[music folder="tavern"]'));
});

test('resolveTrack handles exact, case-insensitive, extensionless, and normalized matches', () => {
    assert.equal(resolveTrack('fantasy/tavern_lute.mp3', SAMPLE_LIBRARY)?.id, '1');
    assert.equal(resolveTrack('tavern_lute.mp3', SAMPLE_LIBRARY)?.id, '1');
    assert.equal(resolveTrack('RAINY NIGHT.OGG', SAMPLE_LIBRARY)?.id, '2');
    assert.equal(resolveTrack('rainy night', SAMPLE_LIBRARY)?.id, '2');
    assert.equal(resolveTrack('boss battle', SAMPLE_LIBRARY)?.id, '3');
    // Unambiguous substring
    assert.equal(resolveTrack('tavern', SAMPLE_LIBRARY)?.id, '1');
    // Ambiguous substring returns null
    assert.equal(resolveTrack('calm theme', SAMPLE_LIBRARY), null);
    // Non-existent returns null
    assert.equal(resolveTrack('nonexistent.mp3', SAMPLE_LIBRARY), null);
});

test('resolveCommandTracks separates resolved tracks from unresolved names', () => {
    const [cmd] = parseMusicCommands('[music playlist="tavern_lute.mp3 | missing_song.mp3 | boss battle"]');
    const result = resolveCommandTracks(cmd, SAMPLE_LIBRARY);
    assert.deepEqual(result.resolved.map(t => t.id), ['1', '3']);
    assert.deepEqual(result.unresolved, ['missing_song.mp3']);
});

test('parses folder attribute and resolves every track in a folder (and multiple folders)', () => {
    const [cmd] = parseMusicCommands('[music folder="ambient" loop="playlist" shuffle="true"]');
    assert.equal(cmd.action, 'play');
    assert.deepEqual(cmd.folders, ['ambient']);
    assert.equal(cmd.loop, LOOP_MODES.PLAYLIST);
    assert.equal(cmd.shuffle, true);

    const res = resolveCommandTracks(cmd, SAMPLE_LIBRARY);
    assert.deepEqual(res.resolved.map(t => t.id), ['2', '4', '5']);
    assert.deepEqual(res.unresolved, []);

    const [multi] = parseMusicCommands('[music folders="combat | fantasy"]');
    const multiRes = resolveCommandTracks(multi, SAMPLE_LIBRARY);
    assert.deepEqual(multiRes.resolved.map(t => t.id), ['3', '1']);
});

test('resolves folder names inside play/playlist attributes and deduplicates tracks', () => {
    const [cmd] = parseMusicCommands('[music play="ambient/"]');
    assert.equal(cmd.loop, LOOP_MODES.PLAYLIST);
    const res = resolveCommandTracks(cmd, SAMPLE_LIBRARY);
    assert.deepEqual(res.resolved.map(t => t.id), ['2', '4', '5']);

    // Mix folder + track already inside that folder -> deduplicated
    const [mixed] = parseMusicCommands('[music playlist="ambient | Rainy Night.ogg | combat"]');
    const mixedRes = resolveCommandTracks(mixed, SAMPLE_LIBRARY);
    assert.deepEqual(mixedRes.resolved.map(t => t.id), ['2', '4', '5', '3']);

    // listLibraryFolders & resolveFolderTracks
    const folders = listLibraryFolders(SAMPLE_LIBRARY);
    assert.deepEqual(folders, [
        { path: 'ambient', trackCount: 3 },
        { path: 'combat', trackCount: 1 },
        { path: 'fantasy', trackCount: 1 },
    ]);
    assert.equal(resolveFolderTracks('AMBIENT', SAMPLE_LIBRARY).length, 3);
    assert.equal(resolveFolderTracks('nonexistent-folder', SAMPLE_LIBRARY).length, 0);
});

test('upgrades loop to playlist when bare folder name in play=/shorthand resolves to multiple tracks', () => {
    const [playFolder] = parseMusicCommands('[music play="ambient" loop="true"]');
    const res1 = resolveCommandTracks(playFolder, SAMPLE_LIBRARY);
    assert.equal(res1.resolved.length, 3);
    assert.equal(res1.command.loop, LOOP_MODES.PLAYLIST);

    const [shorthandFolder] = parseMusicCommands('[music: ambient]');
    const res2 = resolveCommandTracks(shorthandFolder, SAMPLE_LIBRARY);
    assert.equal(res2.resolved.length, 3);
    assert.equal(res2.command.loop, LOOP_MODES.PLAYLIST);

    // Explicit loop="track" is still honored
    const [explicitTrack] = parseMusicCommands('[music play="ambient" loop="track"]');
    const res3 = resolveCommandTracks(explicitTrack, SAMPLE_LIBRARY);
    assert.equal(res3.resolved.length, 3);
    assert.equal(res3.command.loop, LOOP_MODES.TRACK);
});

test('exact folder name wins over fuzzy track substring match and listLibraryFolders counts subfolders', () => {
    const library = [
        { id: '1', fileName: 'intro.mp3', relativePath: 'intro.mp3', displayName: 'intro', folderName: 'Music' },
        { id: '2', fileName: 'boss.mp3', relativePath: 'combat/boss.mp3', displayName: 'boss', folderName: 'Music' },
        { id: '3', fileName: 'skirmish.mp3', relativePath: 'combat/skirmish.mp3', displayName: 'skirmish', folderName: 'Music' },
        { id: '4', fileName: 'combat_victory.mp3', relativePath: 'fantasy/combat_victory.mp3', displayName: 'combat_victory', folderName: 'Music' },
    ];

    // "combat" must match the combat/ folder (2 tracks), not fuzzy-match fantasy/combat_victory.mp3
    assert.deepEqual(resolveTrackOrFolder('combat', library).map(t => t.id), ['2', '3']);
    const [cmd] = parseMusicCommands('[music playlist="combat"]');
    const res = resolveCommandTracks(cmd, library);
    assert.deepEqual(res.resolved.map(t => t.id), ['2', '3']);

    // Root folderName "Music" count matches all 4 tracks that resolving "Music" queues
    const folders = listLibraryFolders(library);
    assert.deepEqual(folders, [
        { path: 'combat', trackCount: 2 },
        { path: 'fantasy', trackCount: 1 },
        { path: 'Music', trackCount: 4 },
    ]);
});
