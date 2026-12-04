# SillyTavern Local Music

A SillyTavern UI extension + companion server plugin that lets an AI play local music tracks and playlists directly inside SillyTavern.

## Features

- **Local Folder Scanning**: Point the extension at one or more local folders (with optional recursive scanning and a built-in folder browser). Supports `.mp3`, `.ogg`, `.oga`, `.wav`, `.flac`, `.m4a`, `.aac`, `.opus`, `.webm`, and `.weba`.
- **Automatic Prompt Injection**: Injects your available track filenames, currently playing status, and playback instructions into the AI prompt (`setExtensionPrompt`), with fully customizable template, depth, role, and track cap.
- **Universal Inline Tags**: Works with every LLM backend/model (no native tool-calling required). Raw `[music ...]` tags are automatically hidden from chat display (configurable) without removing them from conversation history.
- **Flexible Player Widget**: Defaults to a clean, collapsible, draggable **Docked Right** player widget so your chat stays clutter-free—or switch in settings to Docked Left, Bottom Right/Left, Inline in Chat, Both, or Extensions Panel Only. Supports play/pause, previous/next, seek bar, loop modes (`none`, `track`, `playlist`), shuffle, volume, and expandable playlist queues.
- **Extensions Panel Console**: Full transport controls, track library browser with one-click auditioning, folder management, and live prompt preview in SillyTavern's Extensions drawer.
- **Slash Commands**: `/music-play`, `/music-pause`, `/music-stop`, `/music-rescan`.

## Installation

### 1. Enable Server Plugins in SillyTavern
In your SillyTavern `config.yaml`, set:
```yaml
enableServerPlugins: true
```

### 2. Install the UI Extension
Install directly inside SillyTavern via **Extensions → Install extension**:
```
https://github.com/tsunamic685/SillyTavern-Local-Music
```
Or clone/symlink it into `SillyTavern/public/scripts/extensions/third-party/SillyTavern-Local-Music`.

### 3. Install the Server Plugin
Symlink or copy the `server-plugin/` folder into SillyTavern's `plugins/` directory:
```bash
ln -s /path/to/SillyTavern-Local-Music/server-plugin /path/to/SillyTavern/plugins/local-music
```

### 4. Restart SillyTavern
Restart SillyTavern, open the **Extensions** panel → **Local Music**, add one or more music folders, and click **Rescan**.

## AI Tag Syntax

The extension automatically instructs the AI to use inline tags like:

- **Single track**:
  ```
  [music play="tavern_lute.mp3" loop="true"]
  ```
- **Playlist**:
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

The parser also accepts forgiving variations (e.g. `[music stop]`, `[music: track.mp3]`, `<music play="..." />`, case-insensitive filenames, or omitted extensions).

## Running Tests

```bash
npm test
```
