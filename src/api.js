import { PLUGIN_API_BASE } from './constants.js';

/**
 * Retrieve SillyTavern request headers (including CSRF token) safely.
 * @returns {Record<string, string>}
 */
function getHeaders() {
    try {
        const ctx = globalThis.SillyTavern?.getContext?.();
        if (typeof ctx?.getRequestHeaders === 'function') {
            return ctx.getRequestHeaders();
        }
    } catch {
        // Fallback below
    }
    return { 'Content-Type': 'application/json' };
}

/**
 * Build the streaming URL for an indexed track ID.
 * @param {string} trackId
 * @returns {string}
 */
export function getStreamUrl(trackId) {
    return `${PLUGIN_API_BASE}/stream/${encodeURIComponent(trackId)}`;
}

/**
 * Check whether the companion server plugin is installed and reachable.
 * @returns {Promise<{ connected: boolean, version?: string, trackCount?: number, folderCount?: number, error?: string }>}
 */
export async function checkPluginHealth() {
    try {
        const res = await fetch(`${PLUGIN_API_BASE}/health`, {
            method: 'GET',
            headers: getHeaders(),
        });
        if (!res.ok) {
            return {
                connected: false,
                error: res.status === 404
                    ? 'Server plugin not detected (enable enableServerPlugins in config.yaml and install server-plugin)'
                    : `HTTP ${res.status}`,
            };
        }
        const data = await res.json();
        return {
            connected: Boolean(data?.ok),
            version: data?.version,
            trackCount: data?.trackCount ?? 0,
            folderCount: data?.folderCount ?? 0,
        };
    } catch (error) {
        return {
            connected: false,
            error: error?.message || 'Failed to reach server plugin',
        };
    }
}

/**
 * Request the server plugin to scan the given folder paths.
 * @param {{ folders: string[], recursive: boolean }} params
 * @returns {Promise<{ ok: boolean, folders: Array<object>, tracks: Array<object>, lastScannedAt?: number, error?: string }>}
 */
export async function scanMusicFolders({ folders, recursive }) {
    try {
        const res = await fetch(`${PLUGIN_API_BASE}/scan`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ folders, recursive }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            return {
                ok: false,
                folders: [],
                tracks: [],
                error: data?.error || `Scan failed (HTTP ${res.status})`,
            };
        }
        return {
            ok: true,
            folders: Array.isArray(data.folders) ? data.folders : [],
            tracks: Array.isArray(data.tracks) ? data.tracks : [],
            lastScannedAt: data.lastScannedAt,
        };
    } catch (error) {
        return {
            ok: false,
            folders: [],
            tracks: [],
            error: error?.message || 'Network error while scanning folders',
        };
    }
}

/**
 * Browse subdirectories on the host machine via the server plugin.
 * @param {string} [targetPath]
 * @returns {Promise<{ ok: boolean, currentPath?: string, parentPath?: string|null, directories?: Array<{ name: string, path: string }>, audioCount?: number, error?: string }>}
 */
export async function browseServerDirectory(targetPath) {
    try {
        const res = await fetch(`${PLUGIN_API_BASE}/browse`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify(targetPath ? { path: targetPath } : {}),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            return {
                ok: false,
                error: data?.error || `Browse failed (HTTP ${res.status})`,
            };
        }
        return data;
    } catch (error) {
        return {
            ok: false,
            error: error?.message || 'Failed to browse directory',
        };
    }
}
