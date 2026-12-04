import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { browseDirectory, getMimeType, scanFolders } from '../server-plugin/scanner.mjs';

function makeTempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'local-music-test-'));
}

test('scans audio files recursively and ignores non-audio and dotfiles', () => {
    const root = makeTempDir();
    try {
        fs.mkdirSync(path.join(root, 'fantasy'));
        fs.mkdirSync(path.join(root, '.hidden'));
        fs.writeFileSync(path.join(root, 'intro.mp3'), Buffer.from('fake-mp3'));
        fs.writeFileSync(path.join(root, 'notes.txt'), 'not audio');
        fs.writeFileSync(path.join(root, '.secret.mp3'), Buffer.from('hidden'));
        fs.writeFileSync(path.join(root, '.hidden', 'ignored.mp3'), Buffer.from('hidden-dir'));
        fs.writeFileSync(path.join(root, 'fantasy', 'tavern.ogg'), Buffer.from('fake-ogg'));

        const rec = scanFolders({ folders: [root], recursive: true });
        assert.equal(rec.folders.length, 1);
        assert.equal(rec.folders[0].exists, true);
        assert.equal(rec.folders[0].trackCount, 2);
        assert.deepEqual(
            rec.tracks.map(t => t.relativePath).sort(),
            ['fantasy/tavern.ogg', 'intro.mp3'],
        );

        const flat = scanFolders({ folders: [root], recursive: false });
        assert.equal(flat.tracks.length, 1);
        assert.equal(flat.tracks[0].relativePath, 'intro.mp3');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('blocks symlinks that escape the configured folder', () => {
    const allowedDir = makeTempDir();
    const outsideDir = makeTempDir();
    try {
        const outsideFile = path.join(outsideDir, 'outside.mp3');
        fs.writeFileSync(outsideFile, Buffer.from('outside-secret'));
        fs.writeFileSync(path.join(allowedDir, 'inside.wav'), Buffer.from('inside'));
        fs.symlinkSync(outsideFile, path.join(allowedDir, 'escape.mp3'));

        const res = scanFolders({ folders: [allowedDir], recursive: true });
        assert.equal(res.tracks.length, 1);
        assert.equal(res.tracks[0].fileName, 'inside.wav');
    } finally {
        fs.rmSync(allowedDir, { recursive: true, force: true });
        fs.rmSync(outsideDir, { recursive: true, force: true });
    }
});

test('prefixes relativePath with folder name when scanning multiple folders and reports missing folders', () => {
    const dirA = makeTempDir();
    const dirB = makeTempDir();
    const missing = path.join(os.tmpdir(), 'does-not-exist-local-music-xyz');
    try {
        fs.writeFileSync(path.join(dirA, 'theme.mp3'), Buffer.from('a'));
        fs.writeFileSync(path.join(dirB, 'battle.flac'), Buffer.from('b'));

        const res = scanFolders({ folders: [dirA, dirB, missing], recursive: true });
        assert.equal(res.folders.length, 3);
        assert.equal(res.folders[0].exists, true);
        assert.equal(res.folders[1].exists, true);
        assert.equal(res.folders[2].exists, false);
        assert.ok(res.folders[2].error);

        assert.equal(res.tracks.length, 2);
        assert.ok(res.tracks[0].relativePath.startsWith(`${path.basename(dirA)}/`));
        assert.ok(res.tracks[1].relativePath.startsWith(`${path.basename(dirB)}/`));
    } finally {
        fs.rmSync(dirA, { recursive: true, force: true });
        fs.rmSync(dirB, { recursive: true, force: true });
    }
});

test('browseDirectory returns subdirectories and direct audio count', () => {
    const root = makeTempDir();
    try {
        fs.mkdirSync(path.join(root, 'ambient'));
        fs.mkdirSync(path.join(root, 'combat'));
        fs.writeFileSync(path.join(root, 'track1.mp3'), Buffer.from('1'));
        fs.writeFileSync(path.join(root, 'track2.wav'), Buffer.from('2'));
        fs.writeFileSync(path.join(root, 'readme.md'), 'hi');

        const result = browseDirectory(root);
        assert.equal(result.audioCount, 2);
        assert.deepEqual(result.directories.map(d => d.name), ['ambient', 'combat']);
        assert.ok(result.parentPath);
        assert.equal(getMimeType('.mp3'), 'audio/mpeg');
        assert.equal(getMimeType('.ogg'), 'audio/ogg');
        assert.equal(getMimeType('.opus'), 'audio/ogg');
        assert.equal(getMimeType('.flac'), 'audio/flac');
        assert.equal(getMimeType('.m4a'), 'audio/mp4');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
