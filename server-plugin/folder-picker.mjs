import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandFolderPath } from './scanner.mjs';

const DIALOG_TITLE = 'Select Music Folder';
const DIALOG_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Run a subprocess asynchronously without a shell.
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<{ code: number|null, stdout: string, stderr: string, error?: Error }>}
 */
function runCommand(cmd, args) {
    return new Promise((resolve) => {
        execFile(cmd, args, { timeout: DIALOG_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
            if (error) {
                // ENOENT means the binary does not exist
                if (error.code === 'ENOENT') {
                    resolve({ code: null, stdout: '', stderr: '', error });
                    return;
                }
                const exitCode = typeof error.code === 'number' ? error.code : 1;
                resolve({ code: exitCode, stdout: String(stdout || ''), stderr: String(stderr || ''), error });
                return;
            }
            resolve({ code: 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
        });
    });
}

/**
 * Resolve a valid starting directory for the native dialog.
 * @param {string} [rawPath]
 * @returns {string}
 */
function resolveInitialDir(rawPath) {
    const candidates = [rawPath ? expandFolderPath(rawPath) : '', os.homedir()];
    for (const candidate of candidates) {
        if (!candidate) continue;
        try {
            if (fs.statSync(candidate).isDirectory()) {
                return candidate;
            }
        } catch {
            // Try next
        }
    }
    return os.homedir();
}

const GTK3_PYTHON_SCRIPT = `
import sys
import gi
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk

start_dir = sys.argv[1] if len(sys.argv) > 1 else ''
title = sys.argv[2] if len(sys.argv) > 2 else 'Select Music Folder'

dialog = Gtk.FileChooserDialog(
    title=title,
    action=Gtk.FileChooserAction.SELECT_FOLDER,
    use_header_bar=True,
)
dialog.add_buttons(
    Gtk.STOCK_CANCEL, Gtk.ResponseType.CANCEL,
    Gtk.STOCK_OPEN, Gtk.ResponseType.OK,
)
if start_dir:
    dialog.set_current_folder(start_dir)
dialog.set_keep_above(True)
dialog.show_all()
dialog.resize(760, 520)
response = dialog.run()
selected = dialog.get_filename() if response == Gtk.ResponseType.OK else ''
dialog.destroy()
while Gtk.events_pending():
    Gtk.main_iteration()
if response == Gtk.ResponseType.OK and selected:
    print(selected)
    sys.exit(0)
sys.exit(1)
`.trim();

const TKINTER_PYTHON_SCRIPT = `
import sys
import tkinter as tk
from tkinter import filedialog

start_dir = sys.argv[1] if len(sys.argv) > 1 else ''
title = sys.argv[2] if len(sys.argv) > 2 else 'Select Music Folder'

root = tk.Tk()
root.withdraw()
root.attributes('-topmost', True)
selected = filedialog.askdirectory(initialdir=start_dir or None, title=title)
root.destroy()
if selected:
    print(selected)
    sys.exit(0)
sys.exit(1)
`.trim();

/**
 * Open a native OS folder selection dialog and return the chosen absolute path.
 *
 * @param {string} [initialPath]
 * @returns {Promise<{ ok: boolean, path?: string|null, cancelled?: boolean, unsupported?: boolean, error?: string }>}
 */
export async function pickLocalFolder(initialPath) {
    const startDir = resolveInitialDir(initialPath);
    const platform = process.platform;

    if (platform === 'darwin') {
        const escapedDir = startDir.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const script = `POSIX path of (choose folder with prompt "${DIALOG_TITLE}" default location (POSIX file "${escapedDir}"))`;
        const res = await runCommand('osascript', ['-e', script]);
        if (res.error?.code === 'ENOENT') {
            return { ok: false, unsupported: true, error: 'osascript is not available' };
        }
        if (res.code === 0) {
            const chosen = res.stdout.trim().replace(/\/+$/, '') || '/';
            return { ok: true, cancelled: false, path: chosen };
        }
        if (res.stderr.includes('-128') || res.stderr.toLowerCase().includes('cancel')) {
            return { ok: true, cancelled: true, path: null };
        }
        return { ok: false, unsupported: true, error: res.stderr.trim() || 'Could not open macOS folder dialog' };
    }

    if (platform === 'win32') {
        const escapedDir = startDir.replace(/'/g, "''");
        const psScript = [
            'try {',
            'Add-Type -AssemblyName System.Windows.Forms;',
            '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog;',
            `$dlg.Description = '${DIALOG_TITLE}';`,
            "if ($dlg.PSObject.Properties['UseDescriptionForTitle']) { $dlg.UseDescriptionForTitle = $true };",
            `$dlg.SelectedPath = '${escapedDir}';`,
            '$owner = New-Object System.Windows.Forms.Form;',
            '$owner.TopMost = $true;',
            'if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {',
            '  [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dlg.SelectedPath))); exit 0',
            '} else { exit 1 }',
            '} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 2 }',
        ].join(' ');
        const res = await runCommand('powershell', ['-NoProfile', '-Sta', '-Command', psScript]);
        if (res.error?.code === 'ENOENT') {
            return { ok: false, unsupported: true, error: 'PowerShell is not available' };
        }
        if (res.code === 0) {
            const rawB64 = res.stdout.trim();
            const chosen = rawB64 ? Buffer.from(rawB64, 'base64').toString('utf8') : '';
            return chosen
                ? { ok: true, cancelled: false, path: chosen }
                : { ok: true, cancelled: true, path: null };
        }
        if (res.code === 1 && !res.stderr.trim()) {
            return { ok: true, cancelled: true, path: null };
        }
        return { ok: false, unsupported: true, error: res.stderr.trim() || 'Could not open Windows folder dialog' };
    }

    // Linux / BSD
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
        return { ok: false, unsupported: true, error: 'No desktop display available (headless server)' };
    }

    // 1. zenity
    const zenityRes = await runCommand('zenity', [
        '--file-selection',
        '--directory',
        `--title=${DIALOG_TITLE}`,
        `--filename=${startDir.endsWith(path.sep) ? startDir : `${startDir}${path.sep}`}`,
    ]);
    if (zenityRes.error?.code !== 'ENOENT') {
        if (zenityRes.code === 0) {
            const chosen = zenityRes.stdout.trim();
            return chosen
                ? { ok: true, cancelled: false, path: chosen }
                : { ok: true, cancelled: true, path: null };
        }
        if (zenityRes.code === 1) {
            return { ok: true, cancelled: true, path: null };
        }
    }

    // 2. kdialog
    const kdialogRes = await runCommand('kdialog', ['--getexistingdirectory', startDir, '--title', DIALOG_TITLE]);
    if (kdialogRes.error?.code !== 'ENOENT') {
        if (kdialogRes.code === 0) {
            const chosen = kdialogRes.stdout.trim();
            return chosen
                ? { ok: true, cancelled: false, path: chosen }
                : { ok: true, cancelled: true, path: null };
        }
        if (kdialogRes.code === 1) {
            return { ok: true, cancelled: true, path: null };
        }
    }

    // 3. Python 3 + GTK 3
    const gtkRes = await runCommand('python3', ['-c', GTK3_PYTHON_SCRIPT, startDir, DIALOG_TITLE]);
    if (gtkRes.error?.code !== 'ENOENT') {
        if (gtkRes.code === 0) {
            const chosen = gtkRes.stdout.trim();
            return chosen
                ? { ok: true, cancelled: false, path: chosen }
                : { ok: true, cancelled: true, path: null };
        }
        // Exit code 1 without traceback means user cancelled
        if (gtkRes.code === 1 && !gtkRes.stderr.includes('Traceback')) {
            return { ok: true, cancelled: true, path: null };
        }
    }

    // 4. Python 3 + tkinter
    const tkRes = await runCommand('python3', ['-c', TKINTER_PYTHON_SCRIPT, startDir, DIALOG_TITLE]);
    if (tkRes.error?.code !== 'ENOENT') {
        if (tkRes.code === 0) {
            const chosen = tkRes.stdout.trim();
            return chosen
                ? { ok: true, cancelled: false, path: chosen }
                : { ok: true, cancelled: true, path: null };
        }
        if (tkRes.code === 1 && !tkRes.stderr.includes('Traceback')) {
            return { ok: true, cancelled: true, path: null };
        }
    }

    return {
        ok: false,
        unsupported: true,
        error: 'No native folder picker found (install zenity, kdialog, python3-gi, or python3-tk)',
    };
}
