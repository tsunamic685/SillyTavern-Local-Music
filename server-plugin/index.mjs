import fs from 'node:fs';
import path from 'node:path';
import { pickLocalFolder } from './folder-picker.mjs';
import {
    DEFAULT_AUDIO_EXTENSIONS,
    browseDirectory,
    getMimeType,
    isPathInside,
    scanFolders,
} from './scanner.mjs';

export const info = {
    id: 'local-music',
    name: 'Local Music',
    description: 'Scans configured local music folders and streams audio files for the Local Music extension.',
};

const PLUGIN_VERSION = '1.0.0';

/**
 * Create stateful handlers and mount them onto an Express router.
 * @param {import('express').Router} router
 */
export async function init(router) {
    let state = {
        folders: [],
        tracks: [],
        index: new Map(),
        lastScannedAt: null,
        configuredFolders: [],
        recursive: true,
    };

    router.get('/health', (_req, res) => {
        res.json({
            ok: true,
            plugin: info.id,
            version: PLUGIN_VERSION,
            folderCount: state.folders.length,
            trackCount: state.tracks.length,
            lastScannedAt: state.lastScannedAt,
            defaultExtensions: DEFAULT_AUDIO_EXTENSIONS,
        });
    });

    router.get('/tracks', (_req, res) => {
        res.json({
            ok: true,
            folders: state.folders,
            tracks: state.tracks,
            lastScannedAt: state.lastScannedAt,
        });
    });

    router.post('/scan', (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const folders = Array.isArray(body.folders) ? body.folders : [];
            const recursive = body.recursive !== undefined ? Boolean(body.recursive) : true;
            const extensions = Array.isArray(body.extensions) ? body.extensions : undefined;

            const result = scanFolders({ folders, recursive, extensions });
            state = {
                folders: result.folders,
                tracks: result.tracks,
                index: result.index,
                lastScannedAt: Date.now(),
                configuredFolders: folders,
                recursive,
            };

            res.json({
                ok: true,
                folders: state.folders,
                tracks: state.tracks,
                lastScannedAt: state.lastScannedAt,
            });
        } catch (error) {
            console.error('[local-music] Failed to scan folders:', error);
            res.status(500).json({
                ok: false,
                error: error?.message || 'Failed to scan folders',
            });
        }
    });

    const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
    let pickerInFlight = false;

    router.post('/pick-folder', async (req, res) => {
        const remote = req.socket?.remoteAddress || '';
        if (!LOOPBACK_ADDRESSES.has(remote)) {
            res.status(501).json({
                ok: false,
                unsupported: true,
                error: 'Native folder picker is only available when browsing from the host machine',
            });
            return;
        }
        if (pickerInFlight) {
            res.status(409).json({
                ok: false,
                busy: true,
                error: 'Folder picker dialog is already open',
            });
            return;
        }
        pickerInFlight = true;
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const initialPath = typeof body.path === 'string' && body.path.trim() ? body.path.trim() : undefined;
            const result = await pickLocalFolder(initialPath);
            if (!result.ok) {
                res.status(result.unsupported ? 501 : 500).json(result);
                return;
            }
            res.json(result);
        } catch (error) {
            res.status(500).json({
                ok: false,
                error: error?.message || 'Failed to open folder picker',
            });
        } finally {
            pickerInFlight = false;
        }
    });

    router.post('/browse', (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const targetPath = typeof body.path === 'string' && body.path.trim() ? body.path.trim() : undefined;
            const result = browseDirectory(targetPath);
            res.json({ ok: true, ...result });
        } catch (error) {
            res.status(400).json({
                ok: false,
                error: error?.message || 'Cannot browse directory',
            });
        }
    });

    router.get('/stream/:id', (req, res) => {
        const id = String(req.params.id || '');
        if (!/^[a-f0-9]{16}$/.test(id)) {
            res.status(400).json({ ok: false, error: 'Invalid track ID' });
            return;
        }

        const track = state.index.get(id);
        if (!track) {
            res.status(404).json({ ok: false, error: 'Track not found in current library index' });
            return;
        }

        let currentRealPath;
        try {
            currentRealPath = fs.realpathSync(track.realPath);
            if (!isPathInside(track.rootRealPath, currentRealPath)) {
                res.status(403).json({ ok: false, error: 'Access denied' });
                return;
            }
            const stat = fs.statSync(currentRealPath);
            if (!stat.isFile()) {
                res.status(404).json({ ok: false, error: 'Audio file is no longer available' });
                return;
            }
        } catch {
            res.status(404).json({ ok: false, error: 'Audio file is no longer available' });
            return;
        }

        const mimeType = getMimeType(track.ext);
        const relFile = path.relative(track.rootRealPath, currentRealPath);
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.sendFile(relFile, { root: track.rootRealPath, dotfiles: 'deny' }, (err) => {
            if (err && !res.headersSent) {
                const status = err.statusCode || 500;
                res.status(status).json({ ok: false, error: 'Failed to stream audio file' });
            }
        });
    });
}

export async function exit() {
    // Nothing persistent to tear down
}

export default { info, init, exit };
