# SillyTavern Local Music

A SillyTavern extension + companion server plugin that lets an AI play local music tracks and playlists directly inside SillyTavern.

## Features

- **Local Folder Scanning**: Point the extension at one or more local folders using your OS's native folder picker dialog (with an inline browser fallback for headless servers) or by pasting paths. Supports `.mp3`, `.flac`, `.m4a`, `.aac`, `.opus`, `.ogg`, `.oga`, `.wav`, `.webm`, and `.weba`.
- **Automatic Prompt Injection**: Injects your music library (grouped by folder/album header once to save tokens, or relative paths / filenames / folders-only), currently playing status, and playback instructions into the AI prompt (`setExtensionPrompt`), with customizable templates, depth, role, and track cap.
- **Three AI Trigger Modes**:
  - **Inline tag (same message)** *(default)* — works with every LLM backend/model with zero extra requests; raw `[music ...]` tags are hidden from display and stripped from outgoing chat history sent to the AI (both configurable) while staying preserved in saved messages for replay.
  - **Function / Tool Call** — registers a native SillyTavern `LocalMusicControl` tool for tool-capable Chat Completion models so music cues never appear in prose.
  - **Separate AI response** — keeps your main chat prompt and replies completely clean by running a quiet background AI call after each reply (or on demand via **Pick Music Now** / `/music-auto`).
- **Whole-Folder & Playlist Playback**: The AI can queue a single track, a custom playlist, or an entire folder in one short tag (`[music folder="combat" loop="playlist" shuffle="true"]`) to save output tokens.
- **Flexible Player Widget & Per-Chat Persistence**: Defaults to a clean, collapsible, draggable **Docked Right** player widget (or Docked Left, Bottom Right/Left, Inline in Chat, Both, or Extensions Panel Only) with play/pause, previous/next, stop, **clear playlist**, seek bar, loop modes (`none`, `track`, `playlist`), shuffle, volume, expandable playlist queues, and optional per-chat playback save/restore so returning to a chat picks up where you left off.
- **Extensions Panel Console**: Full transport controls, clear playlist button, track library browser with one-click auditioning, folder management, and live prompt preview in SillyTavern's Extensions drawer.
- **Slash Commands**: `/music-play`, `/music-pause`, `/music-stop`, `/music-clear`, `/music-rescan`, `/music-auto`.

## Installation

Requires **SillyTavern 1.19.0 or later** (tested with 1.19.0 and 1.20.1).

Because web browsers cannot directly read arbitrary music folders from your computer, this extension has two parts: the **UI extension** (installed inside SillyTavern) and a small **server plugin** (which scans and streams your local audio folders).

### Step 1: Install the UI Extension
1. Open SillyTavern and click the **Extensions** icon (stacked cubes) in the top bar.
2. Click **Install extension**.
3. Paste this URL and click **Install**:
   ```
   https://github.com/tsunamic685/SillyTavern-Local-Music
   ```

### Step 2: Install the Server Plugin
Locate the `server-plugin` folder that SillyTavern just downloaded inside your SillyTavern directory:
- If you chose **Install for current user**:
  `SillyTavern/data/default-user/extensions/SillyTavern-Local-Music/server-plugin`
- If you chose **Install for all users**:
  `SillyTavern/public/scripts/extensions/third-party/SillyTavern-Local-Music/server-plugin`

Copy that `server-plugin` folder into `SillyTavern/plugins/` and rename it to `local-music`, so your folder looks like this:
```
SillyTavern/
└── plugins/
    └── local-music/
        ├── folder-picker.mjs
        ├── index.mjs
        ├── package.json
        └── scanner.mjs
```

*(Optional — Linux/macOS symlink: instead of copying, you can link it so updates apply automatically:*
```bash
ln -s /path/to/SillyTavern-Local-Music/server-plugin /path/to/SillyTavern/plugins/local-music
```
*)*

### Step 3: Enable Server Plugins in SillyTavern
1. Open `config.yaml` in your main `SillyTavern/` folder with any text editor.
2. Find `enableServerPlugins: false` (near the bottom of the file) and change it to:
   ```yaml
   enableServerPlugins: true
   ```
3. Save `config.yaml`.

### Step 4: Restart SillyTavern & Add Your Music Folders
1. Fully close and restart SillyTavern.
   - In the SillyTavern terminal/console window, you should see:
     `Initializing plugin from .../plugins/local-music/index.mjs`
2. In SillyTavern, open **Extensions → Local Music**.
3. Confirm the status bar at the top shows a green dot (**Plugin connected**).
4. Under **Music Folders**, either click the **folder icon** to choose a folder with your system's file picker, or type/paste a folder path (for example `C:\Users\You\Music` or `~/Music`) and click **+ Add**.
5. Expand **Track Library** to verify your tracks were found and preview them with the Play button.

### Troubleshooting
- **"Server plugin not detected" (red dot)**: Double-check that `enableServerPlugins: true` is saved in `config.yaml`, that `SillyTavern/plugins/local-music/index.mjs` exists, and that you restarted SillyTavern afterward.
- **Updating later**: If you copied `server-plugin/` in Step 2 (rather than symlinking it), re-copy it into `SillyTavern/plugins/local-music/` after updating the extension if the server plugin changes.

## AI Tag Syntax

Once at least one folder with audio files is added, the extension automatically injects your track list and instructions into the AI prompt. The AI controls playback using inline tags:

- **Single track**:
  ```
  [music play="tavern_lute.mp3" loop="true"]
  ```
- **Entire folder** (plays every track inside that folder — saves output tokens):
  ```
  [music folder="combat" loop="playlist" shuffle="true"]
  ```
- **Multiple folders**:
  ```
  [music folders="ambient | fantasy" loop="playlist" shuffle="true"]
  ```
- **Custom playlist** (separate filenames or folder names with `|`):
  ```
  [music playlist="rainy_night.mp3 | distant_thunder.ogg | hearth_fire.mp3" loop="playlist" shuffle="false"]
  ```
- **Volume override**:
  ```
  [music play="boss_theme.mp3" loop="track" volume="0.8"]
  ```
- **Playback control**:
  ```
  [music action="stop"]
  [music action="pause"]
  [music action="resume"]
  ```

The parser also accepts forgiving variations (e.g., `[music stop]`, `[music: track.mp3]`, `<music play="..." />`, case-insensitive filenames, or omitted file extensions).

## Running Tests

```bash
npm test
```
