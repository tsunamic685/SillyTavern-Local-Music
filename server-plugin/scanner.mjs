import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_AUDIO_EXTENSIONS = [
    '.mp3',
    '.ogg',
    '.oga',
    '.wav',
    '.flac',
    '.m4a',
    '.aac',
    '.opus',
    '.webm',
    '.weba',
];

export const MIME_TYPES = {
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.oga': 'audio/ogg',
    '.wav': 'audio/wav',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.opus': 'audio/opus',
    '.webm': 'audio/webm',
    '.weba': 'audio/webm',
};

/**
 * Normalize a configured folder path, expanding leading `~`.
 * @param {string} rawPath
 * @returns {string}
 */
export function expandFolderPath(rawPath) {
    if (typeof rawPath !== 'string') return '';
    const trimmed = rawPath.trim();
    if (!trimmed) return '';
    if (trimmed === '~') {
        return os.homedir();
    }
    if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
        return path.join(os.homedir(), trimmed.slice(2));
    }
    return path.resolve(trimmed);
}

/**
 * Normalize extension list to lowercase with leading dot.
 * @param {string[]|undefined} extensions
 * @returns {Set<string>}
 */
export function normalizeExtensions(extensions) {
    const source = Array.isArray(extensions) && extensions.length > 0
        ? extensions
        : DEFAULT_AUDIO_EXTENSIONS;
    const set = new Set();
    for (const raw of source) {
        if (typeof raw !== 'string') continue;
        const clean = raw.trim().toLowerCase();
        if (!clean) continue;
        set.add(clean.startsWith('.') ? clean : `.${clean}`);
    }
    return set.size > 0 ? set : new Set(DEFAULT_AUDIO_EXTENSIONS);
}

/**
 * Return MIME type for an audio file extension.
 * @param {string} ext
 * @returns {string}
 */
export function getMimeType(ext) {
    return MIME_TYPES[String(ext || '').toLowerCase()] || 'application/octet-stream';
}

/**
 * Check if targetPath is strictly inside (or equal to) rootPath.
 * Both paths must be resolved real paths.
 * @param {string} rootPath
 * @param {string} targetPath
 * @returns {boolean}
 */
export function isPathInside(rootPath, targetPath) {
    const rel = path.relative(rootPath, targetPath);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Compute a deterministic opaque track ID from its canonical real path.
 * @param {string} realPath
 * @returns {string}
 */
export function computeTrackId(realPath) {
    return crypto.createHash('sha256').update(realPath).digest('hex').slice(0, 16);
}

/**
 * Scan one or more local folders for audio files.
 *
 * @param {Object} options
 * @param {string[]} options.folders List of directory paths
 * @param {boolean} [options.recursive=true] Whether to descend into subdirectories
 * @param {string[]} [options.extensions] Allowed audio extensions
 * @param {number} [options.maxDepth=10] Maximum recursion depth
 * @returns {{
 *   folders: Array<{ inputPath: string, resolvedPath: string, name: string, exists: boolean, trackCount: number, error: string|null }>,
 *   tracks: Array<{ id: string, fileName: string, relativePath: string, displayName: string, folderIndex: number, folderName: string, folderPath: string, ext: string, size: number, mtimeMs: number }>,
 *   index: Map<string, { id: string, realPath: string, rootRealPath: string, fileName: string, relativePath: string, displayName: string, folderIndex: number, folderName: string, folderPath: string, ext: string, size: number, mtimeMs: number }>
 * }}
 */
export function scanFolders({ folders = [], recursive = true, extensions, maxDepth = 10 } = {}) {
    const allowedExts = normalizeExtensions(extensions);
    const folderResults = [];
    const tracks = [];
    const index = new Map();
    const seenRealPaths = new Set();

    const uniqueInputs = [];
    const seenInputs = new Set();
    for (const raw of Array.isArray(folders) ? folders : []) {
        if (typeof raw !== 'string') continue;
        const trimmed = raw.trim();
        if (!trimmed || seenInputs.has(trimmed)) continue;
        seenInputs.add(trimmed);
        uniqueInputs.push(trimmed);
    }

    const multiFolder = uniqueInputs.length > 1;

    for (let folderIndex = 0; folderIndex < uniqueInputs.length; folderIndex++) {
        const inputPath = uniqueInputs[folderIndex];
        const expanded = expandFolderPath(inputPath);
        const folderName = path.basename(expanded) || expanded;

        const folderReport = {
            inputPath,
            resolvedPath: expanded,
            name: folderName,
            exists: false,
            trackCount: 0,
            error: null,
        };

        let rootRealPath;
        try {
            const stat = fs.statSync(expanded);
            if (!stat.isDirectory()) {
                folderReport.error = 'Path is not a directory';
                folderResults.push(folderReport);
                continue;
            }
            rootRealPath = fs.realpathSync(expanded);
            folderReport.resolvedPath = rootRealPath;
            folderReport.exists = true;
        } catch (err) {
            folderReport.error = err?.code === 'ENOENT' ? 'Folder not found' : (err?.message || 'Cannot access folder');
            folderResults.push(folderReport);
            continue;
        }

        const visitedDirs = new Set([rootRealPath]);

        const walk = (currentDir, depth) => {
            let entries;
            try {
                entries = fs.readdirSync(currentDir, { withFileTypes: true });
            } catch {
                return;
            }

            entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

            for (const entry of entries) {
                if (entry.name.startsWith('.')) continue;

                const fullPath = path.join(currentDir, entry.name);
                let realPath;
                let stat;
                try {
                    realPath = fs.realpathSync(fullPath);
                    stat = fs.statSync(realPath);
                } catch {
                    continue;
                }

                // Enforce containment: skip symlinks escaping the configured folder
                if (!isPathInside(rootRealPath, realPath)) {
                    continue;
                }

                if (stat.isDirectory()) {
                    if (recursive && depth < maxDepth && !visitedDirs.has(realPath)) {
                        visitedDirs.add(realPath);
                        walk(realPath, depth + 1);
                    }
                    continue;
                }

                if (!stat.isFile()) continue;

                const ext = path.extname(entry.name).toLowerCase();
                if (!allowedExts.has(ext)) continue;

                if (seenRealPaths.has(realPath)) continue;
                seenRealPaths.add(realPath);

                const id = computeTrackId(realPath);
                const relFromRoot = path.relative(rootRealPath, realPath).split(path.sep).join('/');
                const relativePath = multiFolder ? `${folderName}/${relFromRoot}` : relFromRoot;

                const internalRecord = {
                    id,
                    realPath,
                    rootRealPath,
                    fileName: entry.name,
                    relativePath,
                    displayName: path.basename(entry.name, ext),
                    folderIndex,
                    folderName,
                    folderPath: rootRealPath,
                    ext,
                    size: stat.size,
                    mtimeMs: stat.mtimeMs,
                };

                index.set(id, internalRecord);
                tracks.push({
                    id: internalRecord.id,
                    fileName: internalRecord.fileName,
                    relativePath: internalRecord.relativePath,
                    displayName: internalRecord.displayName,
                    folderIndex: internalRecord.folderIndex,
                    folderName: internalRecord.folderName,
                    folderPath: internalRecord.folderPath,
                    ext: internalRecord.ext,
                    size: internalRecord.size,
                    mtimeMs: internalRecord.mtimeMs,
                });
                folderReport.trackCount++;
            }
        };

        walk(rootRealPath, 0);
        folderResults.push(folderReport);
    }

    return { folders: folderResults, tracks, index };
}

/**
 * List subdirectories of a local directory for the folder browser UI.
 * @param {string} [targetPath]
 * @param {string[]} [extensions]
 * @returns {{ currentPath: string, parentPath: string|null, directories: Array<{ name: string, path: string }>, audioCount: number }}
 */
export function browseDirectory(targetPath, extensions) {
    const allowedExts = normalizeExtensions(extensions);
    const expanded = targetPath ? expandFolderPath(targetPath) : os.homedir();
    const resolved = fs.realpathSync(expanded);
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
        throw new Error('Target path is not a directory');
    }

    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    const directories = [];
    let audioCount = 0;

    for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const fullPath = path.join(resolved, entry.name);
        try {
            const entryStat = fs.statSync(fullPath);
            if (entryStat.isDirectory()) {
                directories.push({ name: entry.name, path: fullPath });
            } else if (entryStat.isFile()) {
                const ext = path.extname(entry.name).toLowerCase();
                if (allowedExts.has(ext)) {
                    audioCount++;
                }
            }
        } catch {
            // Skip unreadable entries
        }
    }

    directories.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    const parent = path.dirname(resolved);
    return {
        currentPath: resolved,
        parentPath: parent !== resolved ? parent : null,
        directories,
        audioCount,
    };
}
