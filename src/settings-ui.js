import {
    LOOP_MODES,
    PLAYER_PLACEMENTS,
    PROMPT_POSITIONS,
    PROMPT_ROLES,
    TRIGGER_MODES,
} from './constants.js';
import { getDefaultTemplateForMode, getTemplateKeyForMode } from './prompt-builder.js';
import { browseServerDirectory, pickServerFolder } from './api.js';
import { formatDuration } from './player.js';

/**
 * Create a SillyTavern-style Extensions panel drawer for Local Music.
 *
 * @param {Object} controller
 * @param {() => object} controller.getSettings
 * @param {(patch: object, opts?: { rescan?: boolean, rerenderChat?: boolean }) => Promise<void>} controller.updateSettings
 * @param {() => Promise<void>} controller.rescan
 * @param {() => { connected: boolean, error?: string, folders: Array<object>, tracks: Array<object> }} controller.getLibraryState
 * @param {() => string} controller.getPromptPreview
 * @param {import('./player.js').LocalMusicPlayer} controller.player
 */
export function mountSettingsUI(controller) {
    const mountTarget = document.getElementById('extensions_settings2')
        || document.getElementById('extensions_settings');
    if (!mountTarget) {
        console.warn('[Local Music] Could not find #extensions_settings container');
        return { sync: () => {} };
    }

    const existing = document.getElementById('local_music_settings');
    if (existing) existing.remove();

    const root = document.createElement('div');
    root.id = 'local_music_settings';
    root.className = 'local-music-settings';
    root.innerHTML = `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Local Music</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <div class="local-music-drawer-inner">
                <div class="local-music-status-bar" id="lm_status_bar">
                    <span class="local-music-status-dot" id="lm_status_dot"></span>
                    <span class="local-music-status-text" id="lm_status_text">Checking server plugin...</span>
                    <button type="button" class="menu_button local-music-small-btn" id="lm_rescan_btn" title="Rescan folders">
                        <i class="fa-solid fa-rotate"></i> Rescan
                    </button>
                </div>

                <label class="checkbox_label" for="lm_enabled">
                    <input type="checkbox" id="lm_enabled" />
                    <span>Enable Local Music extension</span>
                </label>

                <div class="local-music-panel-player" id="lm_panel_player">
                    <div class="local-music-panel-now">
                        <i class="fa-solid fa-compact-disc" id="lm_panel_disc"></i>
                        <div class="local-music-panel-now-text">
                            <div class="local-music-panel-track" id="lm_panel_track">Nothing playing</div>
                            <div class="local-music-panel-meta" id="lm_panel_meta">Idle</div>
                        </div>
                    </div>
                    <div class="local-music-panel-controls">
                        <button type="button" class="menu_button local-music-icon-btn" id="lm_prev_btn" title="Previous track">
                            <i class="fa-solid fa-backward-step"></i>
                        </button>
                        <button type="button" class="menu_button local-music-icon-btn" id="lm_play_pause_btn" title="Play / Pause">
                            <i class="fa-solid fa-play"></i>
                        </button>
                        <button type="button" class="menu_button local-music-icon-btn" id="lm_next_btn" title="Next track">
                            <i class="fa-solid fa-forward-step"></i>
                        </button>
                        <button type="button" class="menu_button local-music-icon-btn" id="lm_stop_btn" title="Stop (rewind to start)">
                            <i class="fa-solid fa-stop"></i>
                        </button>
                        <button type="button" class="menu_button local-music-icon-btn" id="lm_clear_btn" title="Clear playlist & reset">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                        <button type="button" class="menu_button local-music-icon-btn" id="lm_loop_btn" title="Loop mode">
                            <i class="fa-solid fa-repeat"></i>
                        </button>
                        <button type="button" class="menu_button local-music-icon-btn" id="lm_shuffle_btn" title="Shuffle">
                            <i class="fa-solid fa-shuffle"></i>
                        </button>
                    </div>
                    <div class="local-music-panel-progress">
                        <span id="lm_cur_time">0:00</span>
                        <input type="range" id="lm_seek" min="0" max="1000" value="0" />
                        <span id="lm_tot_time">0:00</span>
                    </div>
                    <div class="local-music-panel-volume">
                        <button type="button" class="menu_button local-music-icon-btn" id="lm_mute_btn" title="Mute / Unmute">
                            <i class="fa-solid fa-volume-high"></i>
                        </button>
                        <input type="range" id="lm_volume" min="0" max="100" value="75" />
                        <span id="lm_volume_val">75%</span>
                    </div>
                </div>

                <hr class="sysHR" />

                <div class="local-music-section">
                    <div class="local-music-section-title">Music Folders</div>
                    <div class="local-music-folder-add">
                        <input type="text" class="text_pole" id="lm_folder_input" placeholder="/path/to/music or ~/Music" />
                        <button type="button" class="menu_button local-music-small-btn" id="lm_browse_btn" title="Browse local folders (Shift+click for inline browser)">
                            <i class="fa-solid fa-folder-open"></i>
                        </button>
                        <button type="button" class="menu_button local-music-small-btn" id="lm_add_folder_btn" title="Add folder">
                            <i class="fa-solid fa-plus"></i> Add
                        </button>
                    </div>

                    <div class="local-music-browser" id="lm_browser" hidden>
                        <div class="local-music-browser-bar">
                            <button type="button" class="menu_button local-music-small-btn" id="lm_browser_up" title="Parent folder">
                                <i class="fa-solid fa-arrow-up"></i>
                            </button>
                            <span class="local-music-browser-path" id="lm_browser_path"></span>
                            <button type="button" class="menu_button local-music-small-btn" id="lm_browser_select">
                                Use Folder
                            </button>
                            <button type="button" class="menu_button local-music-small-btn" id="lm_browser_close" title="Close browser">
                                <i class="fa-solid fa-xmark"></i>
                            </button>
                        </div>
                        <div class="local-music-browser-info" id="lm_browser_info"></div>
                        <div class="local-music-browser-list" id="lm_browser_list"></div>
                    </div>

                    <div class="local-music-folder-list" id="lm_folder_list"></div>

                    <label class="checkbox_label" for="lm_recursive">
                        <input type="checkbox" id="lm_recursive" />
                        <span>Scan subfolders recursively</span>
                    </label>
                </div>

                <details class="local-music-details">
                    <summary>Track Library (<span id="lm_track_count">0</span>)</summary>
                    <div class="local-music-details-body">
                        <input type="search" class="text_pole" id="lm_track_filter" placeholder="Filter tracks..." />
                        <div class="local-music-library-list" id="lm_library_list"></div>
                    </div>
                </details>

                <details class="local-music-details">
                    <summary>Playback &amp; Chat Behavior</summary>
                    <div class="local-music-details-body">
                        <label class="checkbox_label" for="lm_autoplay">
                            <input type="checkbox" id="lm_autoplay" />
                            <span>Auto-play music from new AI replies</span>
                        </label>
                        <label class="checkbox_label" for="lm_autoplay_swipe">
                            <input type="checkbox" id="lm_autoplay_swipe" />
                            <span>Auto-play when swiping the latest reply</span>
                        </label>
                        <label class="checkbox_label" for="lm_hide_tags">
                            <input type="checkbox" id="lm_hide_tags" />
                            <span>Hide raw [music ...] tags from chat display</span>
                        </label>
                        <label class="checkbox_label" for="lm_strip_tags_prompt">
                            <input type="checkbox" id="lm_strip_tags_prompt" />
                            <span>Strip [music ...] tags from chat history sent to AI</span>
                        </label>
                        <div class="local-music-field-row">
                            <label for="lm_player_placement">Player widget placement</label>
                            <select class="text_pole" id="lm_player_placement">
                                <option value="${PLAYER_PLACEMENTS.RIGHT}">Docked Right (keeps chat clear)</option>
                                <option value="${PLAYER_PLACEMENTS.LEFT}">Docked Left</option>
                                <option value="${PLAYER_PLACEMENTS.BOTTOM_RIGHT}">Bottom Right</option>
                                <option value="${PLAYER_PLACEMENTS.BOTTOM_LEFT}">Bottom Left</option>
                                <option value="${PLAYER_PLACEMENTS.INLINE}">Inline in Chat Messages</option>
                                <option value="${PLAYER_PLACEMENTS.BOTH}">Docked Right + Inline in Chat</option>
                                <option value="${PLAYER_PLACEMENTS.PANEL_ONLY}">Extensions Panel Only</option>
                            </select>
                        </div>
                        <label class="checkbox_label" for="lm_stop_chat_change">
                            <input type="checkbox" id="lm_stop_chat_change" />
                            <span>Stop music when switching chats</span>
                        </label>
                        <label class="checkbox_label" for="lm_remember_chat">
                            <input type="checkbox" id="lm_remember_chat" />
                            <span>Save &amp; restore playback per chat</span>
                        </label>
                        <label class="checkbox_label" for="lm_allow_user_tags">
                            <input type="checkbox" id="lm_allow_user_tags" />
                            <span>Also trigger music tags sent by user</span>
                        </label>
                        <div class="local-music-field-row">
                            <label for="lm_default_single_loop">Single track default loop</label>
                            <select class="text_pole" id="lm_default_single_loop">
                                <option value="track">Loop track</option>
                                <option value="none">Play once</option>
                            </select>
                        </div>
                        <div class="local-music-field-row">
                            <label for="lm_default_playlist_loop">Playlist default loop</label>
                            <select class="text_pole" id="lm_default_playlist_loop">
                                <option value="playlist">Loop playlist</option>
                                <option value="none">Play once</option>
                            </select>
                        </div>
                        <div class="local-music-field-row">
                            <label for="lm_fade_ms">Fade-in duration (ms)</label>
                            <input type="number" class="text_pole" id="lm_fade_ms" min="0" max="5000" step="50" />
                        </div>
                    </div>
                </details>

                <details class="local-music-details">
                    <summary>AI Trigger &amp; Prompt Settings</summary>
                    <div class="local-music-details-body">
                        <div class="local-music-field-row">
                            <label for="lm_trigger_mode">How AI plays music</label>
                            <select class="text_pole" id="lm_trigger_mode">
                                <option value="${TRIGGER_MODES.INLINE}">Inline tag (same message)</option>
                                <option value="${TRIGGER_MODES.TOOL_CALL}">Function / Tool Call</option>
                                <option value="${TRIGGER_MODES.SEPARATE}">Separate AI response</option>
                            </select>
                        </div>

                        <div class="local-music-mode-note" id="lm_mode_note"></div>

                        <div class="local-music-separate-box" id="lm_separate_box" hidden>
                            <div class="local-music-field-row">
                                <label for="lm_separate_context">Recent messages for context</label>
                                <input type="number" class="text_pole" id="lm_separate_context" min="1" max="20" />
                            </div>
                            <div class="local-music-field-row">
                                <label for="lm_separate_max_tokens">Max response tokens (0 = ST default)</label>
                                <input type="number" class="text_pole" id="lm_separate_max_tokens" min="0" max="32768" step="128" />
                            </div>
                            <div class="local-music-separate-actions">
                                <button type="button" class="menu_button local-music-small-btn" id="lm_pick_music_now">
                                    <i class="fa-solid fa-wand-magic-sparkles"></i> Pick Music Now
                                </button>
                                <span class="local-music-dj-status" id="lm_dj_status"></span>
                            </div>
                        </div>

                        <div class="local-music-inject-fields" id="lm_inject_fields">
                            <label class="checkbox_label" for="lm_inject_prompt">
                                <input type="checkbox" id="lm_inject_prompt" />
                                <span>Send track list &amp; instructions to the AI</span>
                            </label>
                            <div class="local-music-field-row">
                                <label for="lm_prompt_position">Injection position</label>
                                <select class="text_pole" id="lm_prompt_position">
                                    <option value="${PROMPT_POSITIONS.IN_CHAT}">In-chat @ Depth</option>
                                    <option value="${PROMPT_POSITIONS.BEFORE_PROMPT}">Before Main Prompt</option>
                                    <option value="${PROMPT_POSITIONS.IN_PROMPT}">After Main Prompt</option>
                                </select>
                            </div>
                            <div class="local-music-field-row">
                                <label for="lm_prompt_depth">In-chat depth</label>
                                <input type="number" class="text_pole" id="lm_prompt_depth" min="0" max="100" />
                            </div>
                            <div class="local-music-field-row">
                                <label for="lm_prompt_role">Injection role</label>
                                <select class="text_pole" id="lm_prompt_role">
                                    <option value="${PROMPT_ROLES.SYSTEM}">System</option>
                                    <option value="${PROMPT_ROLES.USER}">User</option>
                                    <option value="${PROMPT_ROLES.ASSISTANT}">Assistant</option>
                                </select>
                            </div>
                        </div>

                        <label class="checkbox_label" for="lm_include_current">
                            <input type="checkbox" id="lm_include_current" />
                            <span>Include currently playing track in prompt</span>
                        </label>
                        <div class="local-music-field-row">
                            <label for="lm_list_format">Track names sent to AI</label>
                            <select class="text_pole" id="lm_list_format">
                                <option value="grouped">Grouped by folder (recommended)</option>
                                <option value="relative">Relative path (includes subfolders)</option>
                                <option value="filename">Filename only</option>
                                <option value="folders">Folders only (saves tokens)</option>
                            </select>
                        </div>
                        <div class="local-music-field-row">
                            <label for="lm_max_tracks">Max tracks in prompt (0 = all)</label>
                            <input type="number" class="text_pole" id="lm_max_tracks" min="0" max="5000" />
                        </div>
                        <div class="local-music-template-header">
                            <label for="lm_prompt_template">Instruction template (<code>{{tracks}}</code>, <code>{{folders}}</code>, <code>{{current}}</code>)</label>
                            <button type="button" class="menu_button local-music-small-btn" id="lm_reset_template">Reset</button>
                        </div>
                        <textarea class="text_pole local-music-textarea" id="lm_prompt_template" rows="7"></textarea>
                        <details class="local-music-preview-details">
                            <summary>Preview prompt (<span id="lm_preview_chars">0</span> chars)</summary>
                            <pre class="local-music-preview" id="lm_prompt_preview"></pre>
                        </details>
                    </div>
                </details>
                </div>
            </div>
        </div>
    `;

    mountTarget.appendChild(root);

    const $ = (id) => root.querySelector(`#${id}`);
    const drawerToggleEl = root.querySelector('.inline-drawer-toggle');
    const drawerContentEl = root.querySelector('.inline-drawer-content');
    let drawerClearTimer = null;

    // Prevent SillyTavern's jQuery slideToggle from leaving a stale fixed height
    // that would cause expanded settings or <details> sections to overlap extensions below.
    function clearStaleDrawerHeight() {
        if (!drawerContentEl) return;
        const isOpen = drawerContentEl.style.display !== 'none'
            && window.getComputedStyle(drawerContentEl).display !== 'none';
        if (isOpen) {
            drawerContentEl.style.height = '';
            drawerContentEl.style.maxHeight = '';
            drawerContentEl.style.overflow = '';
        }
    }

    if (drawerToggleEl) {
        drawerToggleEl.addEventListener('click', () => {
            if (drawerClearTimer) clearTimeout(drawerClearTimer);
            drawerClearTimer = setTimeout(() => {
                drawerClearTimer = null;
                clearStaleDrawerHeight();
            }, 460);
        });
    }

    root.addEventListener('toggle', () => {
        clearStaleDrawerHeight();
    }, true);

    // Folder browser state
    let browserCurrentPath = '';
    let browserParentPath = null;

    async function openBrowser(targetPath) {
        const box = $('lm_browser');
        const listEl = $('lm_browser_list');
        const infoEl = $('lm_browser_info');
        const pathEl = $('lm_browser_path');
        box.hidden = false;
        listEl.textContent = 'Loading...';

        const res = await browseServerDirectory(targetPath);
        if (!res.ok) {
            pathEl.textContent = targetPath || '';
            infoEl.textContent = res.error || 'Could not browse directory';
            listEl.textContent = '';
            return;
        }

        browserCurrentPath = res.currentPath;
        browserParentPath = res.parentPath;
        pathEl.textContent = res.currentPath;
        $('lm_browser_up').disabled = !res.parentPath;
        infoEl.textContent = `${res.directories.length} subfolder(s) • ${res.audioCount} audio file(s) directly in this folder`;

        listEl.innerHTML = '';
        if (res.directories.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'local-music-muted';
            empty.textContent = 'No subfolders here.';
            listEl.appendChild(empty);
        } else {
            for (const dir of res.directories) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'local-music-browser-item';
                const i = document.createElement('i');
                i.className = 'fa-solid fa-folder';
                const span = document.createElement('span');
                span.textContent = dir.name;
                btn.appendChild(i);
                btn.appendChild(span);
                btn.addEventListener('click', () => openBrowser(dir.path));
                listEl.appendChild(btn);
            }
        }
    }

    async function addFolder(rawPath) {
        const clean = String(rawPath || '').trim();
        if (!clean) return;
        const settings = controller.getSettings();
        if (settings.folders.includes(clean)) {
            $('lm_folder_input').value = '';
            return;
        }
        await controller.updateSettings({ folders: [...settings.folders, clean] }, { rescan: true });
        $('lm_folder_input').value = '';
    }

    // Bind events
    $('lm_rescan_btn').addEventListener('click', () => controller.rescan());
    $('lm_enabled').addEventListener('change', (e) => controller.updateSettings({ enabled: e.target.checked }, { rerenderChat: true }));

    $('lm_play_pause_btn').addEventListener('click', () => controller.player.togglePlayPause());
    $('lm_prev_btn').addEventListener('click', () => controller.player.prev());
    $('lm_next_btn').addEventListener('click', () => controller.player.next());
    $('lm_stop_btn').addEventListener('click', () => controller.player.stop({ fade: true }));
    $('lm_clear_btn').addEventListener('click', () => {
        if (typeof controller.clearPlaylist === 'function') {
            controller.clearPlaylist({ fade: true });
        } else {
            controller.player.clear({ fade: true });
        }
    });
    $('lm_loop_btn').addEventListener('click', () => controller.player.cycleLoopMode());
    $('lm_shuffle_btn').addEventListener('click', () => controller.player.toggleShuffle());

    $('lm_seek').addEventListener('input', (e) => {
        controller.player.seekFraction(Number(e.target.value) / 1000);
    });
    $('lm_mute_btn').addEventListener('click', () => {
        controller.player.toggleMute();
        controller.updateSettings({ muted: controller.player.muted });
    });
    $('lm_volume').addEventListener('input', (e) => {
        const vol = Number(e.target.value) / 100;
        controller.player.setMasterVolume(vol);
        controller.updateSettings({ volume: controller.player.masterVolume, muted: controller.player.muted });
    });

    $('lm_add_folder_btn').addEventListener('click', () => addFolder($('lm_folder_input').value));
    $('lm_folder_input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            addFolder($('lm_folder_input').value);
        }
    });
    $('lm_browse_btn').addEventListener('click', async (e) => {
        const btn = $('lm_browse_btn');
        if (btn.disabled) return;
        const currentInput = $('lm_folder_input').value.trim();
        const startPath = currentInput || browserCurrentPath || undefined;

        // Shift+click always opens the inline browser directly (handy over reverse proxies)
        if (e.shiftKey) {
            await openBrowser(startPath);
            return;
        }

        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
        try {
            const res = await pickServerFolder(startPath);
            if (res.ok) {
                if (!res.cancelled && res.path) {
                    $('lm_browser').hidden = true;
                    await addFolder(res.path);
                }
            } else if (res.unsupported) {
                // Fallback to inline directory browser when running remotely or headless
                await openBrowser(startPath);
            } else {
                globalThis.toastr?.warning(
                    res.busy ? 'A folder picker dialog is already open on the host.' : (res.error || 'Could not open folder picker'),
                    'Local Music',
                );
            }
        } finally {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-folder-open"></i>';
        }
    });
    $('lm_browser_up').addEventListener('click', () => {
        if (browserParentPath) openBrowser(browserParentPath);
    });
    $('lm_browser_select').addEventListener('click', async () => {
        if (browserCurrentPath) {
            await addFolder(browserCurrentPath);
            $('lm_browser').hidden = true;
        }
    });
    $('lm_browser_close').addEventListener('click', () => {
        $('lm_browser').hidden = true;
    });

    $('lm_recursive').addEventListener('change', (e) => controller.updateSettings({ recursive: e.target.checked }, { rescan: true }));
    $('lm_track_filter').addEventListener('input', () => renderTrackLibrary());

    $('lm_autoplay').addEventListener('change', (e) => controller.updateSettings({ autoPlay: e.target.checked }));
    $('lm_autoplay_swipe').addEventListener('change', (e) => controller.updateSettings({ autoPlayOnSwipe: e.target.checked }));
    $('lm_hide_tags').addEventListener('change', (e) => controller.updateSettings({ hideRawTags: e.target.checked }, { rerenderChat: true }));
    $('lm_strip_tags_prompt').addEventListener('change', (e) => controller.updateSettings({ stripTagsFromPrompt: e.target.checked }));
    $('lm_player_placement').addEventListener('change', (e) => controller.updateSettings({
        playerPlacement: e.target.value,
        widgetPosition: null,
    }, { rerenderChat: true }));
    $('lm_stop_chat_change').addEventListener('change', (e) => controller.updateSettings({ stopOnChatChange: e.target.checked }));
    $('lm_remember_chat').addEventListener('change', (e) => controller.updateSettings({ rememberChatPlayback: e.target.checked }));
    $('lm_allow_user_tags').addEventListener('change', (e) => controller.updateSettings({ allowUserTags: e.target.checked }, { rerenderChat: true }));
    $('lm_default_single_loop').addEventListener('change', (e) => controller.updateSettings({ defaultSingleLoop: e.target.value }));
    $('lm_default_playlist_loop').addEventListener('change', (e) => controller.updateSettings({ defaultPlaylistLoop: e.target.value }));
    $('lm_fade_ms').addEventListener('change', (e) => {
        const ms = Math.max(0, Math.min(5000, Number(e.target.value) || 0));
        controller.player.setFadeMs(ms);
        controller.updateSettings({ fadeMs: ms });
    });

    $('lm_trigger_mode').addEventListener('change', (e) => {
        controller.updateSettings({ triggerMode: e.target.value });
    });
    $('lm_separate_context').addEventListener('change', (e) => {
        const val = Math.max(1, Math.min(20, Number(e.target.value) || 4));
        controller.updateSettings({ separateContextMessages: val });
    });
    $('lm_separate_max_tokens').addEventListener('change', (e) => {
        const raw = Math.floor(Number(e.target.value));
        const val = raw === 0 ? 0 : Math.max(256, Math.min(32768, Number.isFinite(raw) && raw > 0 ? raw : 4096));
        e.target.value = String(val);
        controller.updateSettings({ separateMaxTokens: val });
    });
    $('lm_pick_music_now').addEventListener('click', () => {
        controller.triggerSeparateDj?.();
    });
    $('lm_inject_prompt').addEventListener('change', (e) => controller.updateSettings({ injectPrompt: e.target.checked }));
    $('lm_include_current').addEventListener('change', (e) => controller.updateSettings({ includeCurrentTrack: e.target.checked }));
    $('lm_prompt_position').addEventListener('change', (e) => controller.updateSettings({ promptPosition: Number(e.target.value) }));
    $('lm_prompt_depth').addEventListener('change', (e) => controller.updateSettings({ promptDepth: Math.max(0, Number(e.target.value) || 0) }));
    $('lm_prompt_role').addEventListener('change', (e) => controller.updateSettings({ promptRole: Number(e.target.value) }));
    $('lm_list_format').addEventListener('change', (e) => controller.updateSettings({ listFormat: e.target.value }));
    $('lm_max_tracks').addEventListener('change', (e) => controller.updateSettings({ maxTracksInPrompt: Math.max(0, Number(e.target.value) || 0) }));
    $('lm_prompt_template').addEventListener('input', (e) => {
        const key = getTemplateKeyForMode(controller.getSettings().triggerMode);
        controller.updateSettings({ [key]: e.target.value });
    });
    $('lm_reset_template').addEventListener('click', () => {
        const mode = controller.getSettings().triggerMode;
        const key = getTemplateKeyForMode(mode);
        const def = getDefaultTemplateForMode(mode);
        $('lm_prompt_template').value = def;
        controller.updateSettings({ [key]: def });
    });

    function renderFolders() {
        const settings = controller.getSettings();
        const lib = controller.getLibraryState();
        const reportMap = new Map((lib.folders || []).map(f => [f.inputPath, f]));
        const container = $('lm_folder_list');
        container.innerHTML = '';

        if (settings.folders.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'local-music-muted';
            empty.textContent = 'No folders added yet. Add a local folder path or click the folder button to browse.';
            container.appendChild(empty);
            return;
        }

        for (const folderPath of settings.folders) {
            const report = reportMap.get(folderPath);
            const row = document.createElement('div');
            row.className = 'local-music-folder-item';

            const statusIcon = document.createElement('i');
            if (!lib.connected) {
                statusIcon.className = 'fa-solid fa-circle-question local-music-icon-muted';
                statusIcon.title = 'Server plugin offline';
            } else if (report?.exists) {
                statusIcon.className = 'fa-solid fa-circle-check local-music-icon-ok';
                statusIcon.title = `${report.trackCount} audio file(s)`;
            } else if (report) {
                statusIcon.className = 'fa-solid fa-circle-exclamation local-music-icon-err';
                statusIcon.title = report.error || 'Folder error';
            } else {
                statusIcon.className = 'fa-solid fa-folder local-music-icon-muted';
            }

            const info = document.createElement('div');
            info.className = 'local-music-folder-info';

            const pathText = document.createElement('div');
            pathText.className = 'local-music-folder-path';
            pathText.textContent = folderPath;
            pathText.title = report?.resolvedPath || folderPath;

            const sub = document.createElement('div');
            sub.className = 'local-music-folder-sub';
            if (!lib.connected) {
                sub.textContent = 'Waiting for server plugin';
            } else if (report?.exists) {
                sub.textContent = `${report.trackCount} track${report.trackCount === 1 ? '' : 's'}`;
            } else if (report) {
                sub.textContent = report.error || 'Unavailable';
                sub.classList.add('is-error');
            } else {
                sub.textContent = 'Not scanned yet';
            }

            info.appendChild(pathText);
            info.appendChild(sub);

            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'menu_button local-music-icon-btn';
            removeBtn.title = 'Remove folder';
            const trash = document.createElement('i');
            trash.className = 'fa-solid fa-trash';
            removeBtn.appendChild(trash);
            removeBtn.addEventListener('click', () => {
                const next = controller.getSettings().folders.filter(f => f !== folderPath);
                controller.updateSettings({ folders: next }, { rescan: true });
            });

            row.appendChild(statusIcon);
            row.appendChild(info);
            row.appendChild(removeBtn);
            container.appendChild(row);
        }
    }

    function renderTrackLibrary() {
        const lib = controller.getLibraryState();
        const query = ($('lm_track_filter').value || '').trim().toLowerCase();
        const tracks = lib.tracks || [];
        $('lm_track_count').textContent = String(tracks.length);

        const listEl = $('lm_library_list');
        listEl.innerHTML = '';

        const filtered = query
            ? tracks.filter(t => t.relativePath.toLowerCase().includes(query) || t.fileName.toLowerCase().includes(query))
            : tracks;

        if (filtered.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'local-music-muted';
            empty.textContent = tracks.length === 0 ? 'No audio tracks indexed.' : 'No matching tracks.';
            listEl.appendChild(empty);
            return;
        }

        const currentId = controller.player.getState().currentTrack?.id;
        const limit = Math.min(filtered.length, 250);

        for (let i = 0; i < limit; i++) {
            const track = filtered[i];
            const row = document.createElement('div');
            row.className = 'local-music-library-item';
            if (track.id === currentId) {
                row.classList.add('is-current');
            }

            const playBtn = document.createElement('button');
            playBtn.type = 'button';
            playBtn.className = 'menu_button local-music-icon-btn';
            playBtn.title = `Play ${track.fileName}`;
            const playIcon = document.createElement('i');
            playIcon.className = 'fa-solid fa-play';
            playBtn.appendChild(playIcon);
            playBtn.addEventListener('click', () => {
                const s = controller.getSettings();
                controller.player.playTracks([track], {
                    loopMode: s.defaultSingleLoop,
                    shuffle: false,
                    messageId: null,
                    cardKey: null,
                });
            });

            const name = document.createElement('span');
            name.className = 'local-music-library-name';
            name.textContent = track.relativePath;
            name.title = track.relativePath;

            row.appendChild(playBtn);
            row.appendChild(name);
            listEl.appendChild(row);
        }

        if (filtered.length > limit) {
            const more = document.createElement('div');
            more.className = 'local-music-muted';
            more.textContent = `Showing first ${limit} of ${filtered.length} matching tracks. Use the filter box to narrow down.`;
            listEl.appendChild(more);
        }
    }

    function syncPlayerControls() {
        const state = controller.player.getState();
        const disc = $('lm_panel_disc');
        disc.classList.toggle('fa-spin', state.isPlaying);

        if (state.currentTrack) {
            $('lm_panel_track').textContent = state.currentTrack.displayName;
            const parts = [state.currentTrack.relativePath];
            if (state.queue.length > 1) {
                parts.push(`Track ${state.currentIndex + 1}/${state.queue.length}`);
            }
            if (state.lastError) {
                parts.push(state.lastError);
            }
            $('lm_panel_meta').textContent = parts.join(' • ');
        } else {
            $('lm_panel_track').textContent = 'Nothing playing';
            $('lm_panel_meta').textContent = 'Idle';
        }

        const ppBtn = $('lm_play_pause_btn');
        ppBtn.innerHTML = `<i class="fa-solid ${state.isPlaying ? 'fa-pause' : 'fa-play'}"></i>`;
        $('lm_clear_btn').disabled = state.queue.length === 0;

        const loopBtn = $('lm_loop_btn');
        loopBtn.classList.toggle('is-active-toggle', state.loopMode !== LOOP_MODES.NONE);
        loopBtn.title = `Loop: ${state.loopMode}`;
        loopBtn.innerHTML = state.loopMode === LOOP_MODES.TRACK
            ? '<i class="fa-solid fa-repeat"></i><span class="local-music-loop-one">1</span>'
            : '<i class="fa-solid fa-repeat"></i>';

        $('lm_shuffle_btn').classList.toggle('is-active-toggle', state.shuffle);

        const volPct = Math.round((state.muted ? 0 : state.masterVolume) * 100);
        $('lm_volume').value = String(volPct);
        $('lm_volume_val').textContent = `${volPct}%`;
        const volIcon = state.muted || state.masterVolume === 0
            ? 'fa-volume-xmark'
            : (state.masterVolume < 0.5 ? 'fa-volume-low' : 'fa-volume-high');
        $('lm_mute_btn').innerHTML = `<i class="fa-solid ${volIcon}"></i>`;

        syncTime();
    }

    function syncTime() {
        const state = controller.player.getState();
        $('lm_cur_time').textContent = formatDuration(state.currentTime);
        $('lm_tot_time').textContent = state.currentTrack ? formatDuration(state.duration) : '0:00';
        const seek = $('lm_seek');
        if (state.currentTrack && state.duration > 0) {
            seek.disabled = false;
            seek.value = String(Math.round((state.currentTime / state.duration) * 1000));
        } else {
            seek.disabled = true;
            seek.value = '0';
        }
    }

    function syncModeStatus() {
        const s = controller.getSettings();
        const mode = s.triggerMode;
        const noteEl = $('lm_mode_note');
        const sepBox = $('lm_separate_box');
        const injectFields = $('lm_inject_fields');
        const djStatusEl = $('lm_dj_status');
        const pickBtn = $('lm_pick_music_now');

        sepBox.hidden = mode !== TRIGGER_MODES.SEPARATE;
        injectFields.hidden = mode === TRIGGER_MODES.SEPARATE;

        noteEl.classList.remove('is-ok', 'is-warn');

        if (mode === TRIGGER_MODES.INLINE) {
            noteEl.textContent = 'AI includes a [music ...] tag inside its reply (automatically hidden from chat when enabled). Works with every API and model.';
        } else if (mode === TRIGGER_MODES.TOOL_CALL) {
            const support = controller.getToolCallingSupport?.() || { supported: false, active: false };
            if (support.active) {
                noteEl.classList.add('is-ok');
                noteEl.textContent = 'Native function calling (LocalMusicControl) is active on the current API.';
            } else if (support.supported) {
                noteEl.classList.add('is-warn');
                noteEl.textContent = 'Function Calling is turned off in SillyTavern\'s Chat Completion settings — enable it to use this mode.';
            } else {
                noteEl.classList.add('is-warn');
                noteEl.textContent = 'Current API does not support native tool calling. Switch API/model or use Inline / Separate mode.';
            }
        } else {
            noteEl.textContent = 'After each AI reply, a quiet background LLM request chooses music from recent chat context—keeping main prompts and replies clean.';
        }

        const dj = controller.getSeparateDjStatus?.() || { busy: false, message: '', isError: false };
        if (pickBtn) {
            pickBtn.disabled = Boolean(dj.busy);
            pickBtn.innerHTML = dj.busy
                ? '<i class="fa-solid fa-spinner fa-spin"></i> Choosing...'
                : '<i class="fa-solid fa-wand-magic-sparkles"></i> Pick Music Now';
        }
        if (djStatusEl) {
            djStatusEl.textContent = dj.message || '';
            djStatusEl.classList.toggle('is-error', Boolean(dj.isError));
        }

        clearStaleDrawerHeight();
    }

    function syncPromptPreview() {
        const preview = controller.getPromptPreview() || '(Prompt inactive or no tracks indexed)';
        $('lm_prompt_preview').textContent = preview;
        $('lm_preview_chars').textContent = String(preview.startsWith('(Prompt inactive') ? 0 : preview.length);
    }

    function syncAll() {
        const s = controller.getSettings();
        const lib = controller.getLibraryState();

        // Status banner
        const dot = $('lm_status_dot');
        const text = $('lm_status_text');
        dot.classList.toggle('is-ok', lib.connected);
        dot.classList.toggle('is-err', !lib.connected);
        if (lib.connected) {
            const validFolders = (lib.folders || []).filter(f => f.exists).length;
            text.textContent = `Plugin connected • ${lib.tracks.length} track(s) in ${validFolders} folder(s)`;
        } else {
            text.textContent = lib.error || 'Server plugin not connected';
        }

        // Inputs
        $('lm_enabled').checked = s.enabled;
        $('lm_recursive').checked = s.recursive;
        $('lm_autoplay').checked = s.autoPlay;
        $('lm_autoplay_swipe').checked = s.autoPlayOnSwipe;
        $('lm_hide_tags').checked = s.hideRawTags;
        $('lm_strip_tags_prompt').checked = s.stripTagsFromPrompt;
        $('lm_player_placement').value = s.playerPlacement;
        $('lm_stop_chat_change').checked = s.stopOnChatChange;
        $('lm_remember_chat').checked = s.rememberChatPlayback;
        $('lm_allow_user_tags').checked = s.allowUserTags;
        $('lm_default_single_loop').value = s.defaultSingleLoop;
        $('lm_default_playlist_loop').value = s.defaultPlaylistLoop;
        $('lm_fade_ms').value = String(s.fadeMs);

        $('lm_trigger_mode').value = s.triggerMode;
        $('lm_separate_context').value = String(s.separateContextMessages);
        $('lm_separate_max_tokens').value = String(s.separateMaxTokens);
        $('lm_inject_prompt').checked = s.injectPrompt;
        $('lm_include_current').checked = s.includeCurrentTrack;
        $('lm_prompt_position').value = String(s.promptPosition);
        $('lm_prompt_depth').value = String(s.promptDepth);
        $('lm_prompt_role').value = String(s.promptRole);
        $('lm_list_format').value = s.listFormat;
        $('lm_max_tracks').value = String(s.maxTracksInPrompt);
        const templateKey = getTemplateKeyForMode(s.triggerMode);
        if (document.activeElement !== $('lm_prompt_template')) {
            $('lm_prompt_template').value = s[templateKey];
        }

        renderFolders();
        renderTrackLibrary();
        syncPlayerControls();
        syncModeStatus();
        syncPromptPreview();
        clearStaleDrawerHeight();
    }

    return {
        sync: syncAll,
        syncPlayer: syncPlayerControls,
        syncTime,
        syncPromptPreview,
        syncModeStatus,
    };
}
