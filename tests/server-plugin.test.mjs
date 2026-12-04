import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import plugin from '../server-plugin/index.mjs';

const require = createRequire(import.meta.url);
let express = null;
for (const candidate of ['express', '/home/claude/SillyTavern/node_modules/express', '../../SillyTavern/node_modules/express']) {
    try {
        express = require(candidate);
        break;
    } catch {
        // Try next candidate
    }
}

function makeTempWav(dir, name) {
    // Minimal valid 44-byte WAV header + 256 bytes of PCM silence
    const dataSize = 256;
    const buf = Buffer.alloc(44 + dataSize);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + dataSize, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(8000, 24);
    buf.writeUInt32LE(8000, 28);
    buf.writeUInt16LE(1, 32);
    buf.writeUInt16LE(8, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(dataSize, 40);
    buf.fill(128, 44);
    const full = path.join(dir, name);
    fs.writeFileSync(full, buf);
    return { full, buf };
}

test('server plugin endpoints: health, scan, tracks, browse, stream with Range, and security checks', { skip: !express && 'express not installed in environment' }, async () => {
    const musicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-music-int-'));
    const subDir = path.join(musicDir, 'tavern');
    fs.mkdirSync(subDir);
    const { buf: wavBytes } = makeTempWav(subDir, 'hearth.wav');

    const app = express();
    app.use(express.json());
    const router = express.Router();
    await plugin.init(router);
    app.use(`/api/plugins/${plugin.info.id}`, router);

    const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const base = `http://127.0.0.1:${server.address().port}/api/plugins/${plugin.info.id}`;

    try {
        // 1. Health check
        const hRes = await fetch(`${base}/health`);
        assert.equal(hRes.status, 200);
        const hJson = await hRes.json();
        assert.equal(hJson.ok, true);
        assert.equal(hJson.plugin, 'local-music');
        assert.equal(hJson.trackCount, 0);

        // 2. Scan folder
        const sRes = await fetch(`${base}/scan`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folders: [musicDir], recursive: true }),
        });
        assert.equal(sRes.status, 200);
        const sJson = await sRes.json();
        assert.equal(sJson.ok, true);
        assert.equal(sJson.tracks.length, 1);
        assert.equal(sJson.tracks[0].relativePath, 'tavern/hearth.wav');
        const trackId = sJson.tracks[0].id;

        // 3. GET /tracks reflects scanned state
        const tRes = await fetch(`${base}/tracks`);
        const tJson = await tRes.json();
        assert.equal(tJson.tracks.length, 1);
        assert.equal(tJson.tracks[0].id, trackId);

        // 4. Browse endpoint
        const bRes = await fetch(`${base}/browse`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: musicDir }),
        });
        const bJson = await bRes.json();
        assert.equal(bJson.ok, true);
        assert.deepEqual(bJson.directories.map(d => d.name), ['tavern']);

        // 5. Full stream
        const fullRes = await fetch(`${base}/stream/${trackId}`);
        assert.equal(fullRes.status, 200);
        assert.equal(fullRes.headers.get('content-type'), 'audio/wav');
        assert.equal(fullRes.headers.get('accept-ranges'), 'bytes');
        const bodyBuf = Buffer.from(await fullRes.arrayBuffer());
        assert.deepEqual(bodyBuf, wavBytes);

        // 6. Range stream (206 Partial Content for seeking)
        const rangeRes = await fetch(`${base}/stream/${trackId}`, {
            headers: { Range: 'bytes=0-43' },
        });
        assert.equal(rangeRes.status, 206);
        assert.equal(rangeRes.headers.get('content-range'), `bytes 0-43/${wavBytes.length}`);
        const rangeBuf = Buffer.from(await rangeRes.arrayBuffer());
        assert.equal(rangeBuf.length, 44);
        assert.deepEqual(rangeBuf, wavBytes.subarray(0, 44));

        // 7. Invalid / unknown IDs rejected cleanly
        const badIdRes = await fetch(`${base}/stream/not-a-valid-id`);
        assert.equal(badIdRes.status, 400);

        const missingIdRes = await fetch(`${base}/stream/0000000000000000`);
        assert.equal(missingIdRes.status, 404);
    } finally {
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(musicDir, { recursive: true, force: true });
    }
});
