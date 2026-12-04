import { LOOP_MODES, PLAYER_PLACEMENTS } from './constants.js';
import { formatDuration } from './player.js';

const WIDGET_ID = 'local_music_floating_widget';

function isFloatingPlacement(placement) {
    return [
        PLAYER_PLACEMENTS.RIGHT,
        PLAYER_PLACEMENTS.LEFT,
        PLAYER_PLACEMENTS.BOTTOM_RIGHT,
        PLAYER_PLACEMENTS.BOTTOM_LEFT,
        PLAYER_PLACEMENTS.BOTH,
    ].includes(placement);
}

/**
 * Mount the docked / draggable floating music player widget onto document.body.
 *
 * @param {Object} controller
 * @param {() => object} controller.getSettings
 * @param {(patch: object) => Promise<void>} controller.updateSettings
 * @param {import('./player.js').LocalMusicPlayer} controller.player
 */
export function mountFloatingWidget(controller) {
    const existing = document.getElementById(WIDGET_ID);
    if (existing) existing.remove();

    const root = document.createElement('aside');
    root.id = WIDGET_ID;
    root.className = 'local-music-float';
    root.setAttribute('aria-label', 'Local Music Player');
    root.innerHTML = `
        <div class="local-music-float-header" id="lmf_drag_handle" title="Drag to move player">
            <div class="local-music-float-brand">
                <i class="fa-solid fa-compact-disc" id="lmf_disc"></i>
                <span class="local-music-float-heading" id="lmf_heading">Local Music</span>
                <span class="local-music-badge local-music-float-status" id="lmf_status">Idle</span>
            </div>
            <div class="local-music-float-win-btns">
                <button type="button" class="local-music-btn local-music-btn-xs" id="lmf_snap_btn" title="Reset to docked position" hidden>
                    <i class="fa-solid fa-thumbtack"></i>
                </button>
                <button type="button" class="local-music-btn local-music-btn-xs" id="lmf_collapse_btn" title="Minimize / Expand">
                    <i class="fa-solid fa-chevron-up"></i>
                </button>
            </div>
        </div>

        <div class="local-music-float-body" id="lmf_body">
            <div class="local-music-float-track-info">
                <div class="local-music-float-title" id="lmf_title">Nothing playing</div>
                <div class="local-music-float-subtitle" id="lmf_subtitle">Waiting for a music cue</div>
            </div>

            <div class="local-music-float-progress">
                <span class="local-music-time" id="lmf_cur_time">0:00</span>
                <input type="range" class="local-music-seek" id="lmf_seek" min="0" max="1000" value="0" disabled />
                <span class="local-music-time" id="lmf_tot_time">0:00</span>
            </div>

            <div class="local-music-float-transport">
                <button type="button" class="local-music-btn" id="lmf_prev_btn" title="Previous track">
                    <i class="fa-solid fa-backward-step"></i>
                </button>
                <button type="button" class="local-music-btn local-music-btn-primary" id="lmf_play_btn" title="Play / Pause">
                    <i class="fa-solid fa-play"></i>
                </button>
                <button type="button" class="local-music-btn" id="lmf_next_btn" title="Next track">
                    <i class="fa-solid fa-forward-step"></i>
                </button>
                <button type="button" class="local-music-btn" id="lmf_stop_btn" title="Stop (rewind to start)">
                    <i class="fa-solid fa-stop"></i>
                </button>
                <button type="button" class="local-music-btn" id="lmf_clear_btn" title="Clear playlist & reset">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
                <button type="button" class="local-music-btn" id="lmf_loop_btn" title="Loop mode">
                    <i class="fa-solid fa-repeat"></i>
                </button>
                <button type="button" class="local-music-btn" id="lmf_shuffle_btn" title="Shuffle">
                    <i class="fa-solid fa-shuffle"></i>
                </button>
            </div>

            <div class="local-music-float-volume">
                <button type="button" class="local-music-btn local-music-btn-xs" id="lmf_mute_btn" title="Mute / Unmute">
                    <i class="fa-solid fa-volume-high"></i>
                </button>
                <input type="range" class="local-music-float-vol-slider" id="lmf_vol" min="0" max="100" value="75" title="Volume" />
                <span class="local-music-time" id="lmf_vol_pct">75%</span>
                <button type="button" class="local-music-btn local-music-btn-xs" id="lmf_queue_btn" title="Show / hide playlist queue" hidden>
                    <i class="fa-solid fa-list-ul"></i>
                </button>
            </div>

            <div class="local-music-notice" id="lmf_notice" hidden></div>

            <div class="local-music-queue" id="lmf_queue"></div>
        </div>
    `;

    document.body.appendChild(root);

    const $ = (id) => root.querySelector(`#${id}`);
    let queueOpen = true;
    let lastRenderedQueueKey = '';

    // Dragging support on header
    const dragHandle = $('lmf_drag_handle');
    let dragState = null;

    dragHandle.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        const rect = root.getBoundingClientRect();
        dragState = {
            pointerId: e.pointerId,
            offsetX: e.clientX - rect.left,
            offsetY: e.clientY - rect.top,
            moved: false,
        };
        root.classList.add('is-dragging');
        dragHandle.setPointerCapture(e.pointerId);
    });

    dragHandle.addEventListener('pointermove', (e) => {
        if (!dragState) return;
        const rect = root.getBoundingClientRect();
        const maxX = Math.max(8, window.innerWidth - rect.width - 8);
        const maxY = Math.max(8, window.innerHeight - rect.height - 8);
        const x = Math.min(maxX, Math.max(8, Math.round(e.clientX - dragState.offsetX)));
        const y = Math.min(maxY, Math.max(8, Math.round(e.clientY - dragState.offsetY)));
        dragState.moved = true;
        dragState.x = x;
        dragState.y = y;

        root.style.left = `${x}px`;
        root.style.top = `${y}px`;
        root.style.right = 'auto';
        root.style.bottom = 'auto';
    });

    const finishDrag = () => {
        if (!dragState) return;
        const { moved, x, y } = dragState;
        dragState = null;
        root.classList.remove('is-dragging');
        if (moved && typeof x === 'number' && typeof y === 'number') {
            controller.updateSettings({ widgetPosition: { x, y } });
        }
    };

    dragHandle.addEventListener('pointerup', finishDrag);
    dragHandle.addEventListener('pointercancel', finishDrag);

    // Keep custom dragged position inside viewport on window resize
    window.addEventListener('resize', () => {
        const s = controller.getSettings();
        if (s.widgetPosition) {
            applyPlacement(s);
        }
    });

    // Control bindings
    $('lmf_snap_btn').addEventListener('click', () => {
        controller.updateSettings({ widgetPosition: null });
    });

    $('lmf_collapse_btn').addEventListener('click', () => {
        const s = controller.getSettings();
        controller.updateSettings({ widgetCollapsed: !s.widgetCollapsed });
    });

    $('lmf_play_btn').addEventListener('click', () => controller.player.togglePlayPause());
    $('lmf_prev_btn').addEventListener('click', () => controller.player.prev());
    $('lmf_next_btn').addEventListener('click', () => controller.player.next());
    $('lmf_stop_btn').addEventListener('click', () => controller.player.stop({ fade: true }));
    $('lmf_clear_btn').addEventListener('click', () => {
        if (typeof controller.clearPlaylist === 'function') {
            controller.clearPlaylist({ fade: true });
        } else {
            controller.player.clear({ fade: true });
        }
    });
    $('lmf_loop_btn').addEventListener('click', () => controller.player.cycleLoopMode());
    $('lmf_shuffle_btn').addEventListener('click', () => controller.player.toggleShuffle());

    $('lmf_seek').addEventListener('input', (e) => {
        controller.player.seekFraction(Number(e.target.value) / 1000);
    });

    $('lmf_mute_btn').addEventListener('click', () => {
        controller.player.toggleMute();
        controller.updateSettings({ muted: controller.player.muted });
    });

    $('lmf_vol').addEventListener('input', (e) => {
        const vol = Number(e.target.value) / 100;
        controller.player.setMasterVolume(vol);
        controller.updateSettings({ volume: controller.player.masterVolume, muted: controller.player.muted });
    });

    $('lmf_queue_btn').addEventListener('click', () => {
        queueOpen = !queueOpen;
        syncQueue();
    });

    function applyPlacement(settings) {
        const visible = Boolean(settings.enabled) && isFloatingPlacement(settings.playerPlacement);
        root.hidden = !visible;
        if (!visible) return;

        root.classList.remove('pos-right', 'pos-left', 'pos-bottom-right', 'pos-bottom-left');
        root.classList.toggle('is-collapsed', Boolean(settings.widgetCollapsed));

        const collapseBtn = $('lmf_collapse_btn');
        collapseBtn.innerHTML = settings.widgetCollapsed
            ? '<i class="fa-solid fa-chevron-down"></i>'
            : '<i class="fa-solid fa-chevron-up"></i>';
        collapseBtn.title = settings.widgetCollapsed ? 'Expand player' : 'Minimize player';

        const snapBtn = $('lmf_snap_btn');

        if (settings.widgetPosition && typeof settings.widgetPosition.x === 'number' && typeof settings.widgetPosition.y === 'number') {
            const rect = root.getBoundingClientRect();
            const width = rect.width || 270;
            const height = rect.height || 180;
            const x = Math.min(Math.max(8, window.innerWidth - width - 8), Math.max(8, settings.widgetPosition.x));
            const y = Math.min(Math.max(8, window.innerHeight - height - 8), Math.max(8, settings.widgetPosition.y));
            root.style.left = `${x}px`;
            root.style.top = `${y}px`;
            root.style.right = 'auto';
            root.style.bottom = 'auto';
            snapBtn.hidden = false;
        } else {
            root.style.left = '';
            root.style.top = '';
            root.style.right = '';
            root.style.bottom = '';
            snapBtn.hidden = true;

            const dockClass = settings.playerPlacement === PLAYER_PLACEMENTS.BOTH
                ? 'pos-right'
                : `pos-${settings.playerPlacement}`;
            root.classList.add(dockClass);
        }
    }

    function syncQueue() {
        const state = controller.player.getState();
        const queueEl = $('lmf_queue');
        const queueBtn = $('lmf_queue_btn');
        const hasPlaylist = state.queue.length > 1;

        queueBtn.hidden = !hasPlaylist;
        queueBtn.classList.toggle('is-toggled', hasPlaylist && queueOpen);
        queueEl.classList.toggle('is-open', hasPlaylist && queueOpen);

        if (!hasPlaylist) {
            if (lastRenderedQueueKey !== '') {
                queueEl.innerHTML = '';
                lastRenderedQueueKey = '';
            }
            return;
        }

        const key = state.queue.map(t => t.id).join('|');
        if (key !== lastRenderedQueueKey) {
            lastRenderedQueueKey = key;
            queueEl.innerHTML = '';
            state.queue.forEach((track, idx) => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'local-music-queue-item';
                item.dataset.index = String(idx);

                const num = document.createElement('span');
                num.className = 'local-music-queue-num';
                num.textContent = `${idx + 1}.`;

                const name = document.createElement('span');
                name.className = 'local-music-queue-name';
                name.textContent = track.relativePath;
                name.title = track.relativePath;

                item.appendChild(num);
                item.appendChild(name);
                item.addEventListener('click', () => {
                    controller.player.playIndex(idx, { fadeIn: false });
                });
                queueEl.appendChild(item);
            });
        }

        for (const row of queueEl.querySelectorAll('.local-music-queue-item')) {
            row.classList.toggle('is-current', Number(row.dataset.index) === state.currentIndex);
        }
    }

    function syncTime() {
        const state = controller.player.getState();
        $('lmf_cur_time').textContent = formatDuration(state.currentTime);
        $('lmf_tot_time').textContent = state.currentTrack ? formatDuration(state.duration) : '0:00';
        const seek = $('lmf_seek');
        if (state.currentTrack && state.duration > 0) {
            seek.disabled = false;
            seek.value = String(Math.round((state.currentTime / state.duration) * 1000));
        } else {
            seek.disabled = true;
            seek.value = '0';
        }
    }

    function sync() {
        const settings = controller.getSettings();
        applyPlacement(settings);

        const state = controller.player.getState();
        const hasTrack = Boolean(state.currentTrack);

        root.classList.toggle('is-playing', state.isPlaying);
        $('lmf_disc').classList.toggle('fa-spin', state.isPlaying);

        if (hasTrack) {
            $('lmf_heading').textContent = settings.widgetCollapsed ? state.currentTrack.displayName : 'Local Music';
            $('lmf_title').textContent = state.currentTrack.displayName;
            $('lmf_subtitle').textContent = state.currentTrack.relativePath;
            $('lmf_subtitle').title = state.currentTrack.relativePath;

            const pos = state.queue.length > 1 ? ` ${state.currentIndex + 1}/${state.queue.length}` : '';
            const statusEl = $('lmf_status');
            statusEl.textContent = state.isPlaying
                ? `Playing${pos}`
                : (state.blockedByAutoplay ? 'Click Play' : `Paused${pos}`);
            statusEl.classList.toggle('is-live', state.isPlaying);
        } else {
            $('lmf_heading').textContent = 'Local Music';
            $('lmf_title').textContent = 'Nothing playing';
            $('lmf_subtitle').textContent = 'Waiting for a music cue';
            $('lmf_subtitle').title = '';
            const statusEl = $('lmf_status');
            statusEl.textContent = 'Idle';
            statusEl.classList.remove('is-live');
        }

        $('lmf_play_btn').innerHTML = `<i class="fa-solid ${state.isPlaying ? 'fa-pause' : 'fa-play'}"></i>`;
        $('lmf_play_btn').disabled = !hasTrack;
        $('lmf_prev_btn').disabled = state.queue.length <= 1;
        $('lmf_next_btn').disabled = state.queue.length <= 1;
        $('lmf_stop_btn').disabled = !hasTrack;
        $('lmf_clear_btn').disabled = state.queue.length === 0;

        const loopBtn = $('lmf_loop_btn');
        loopBtn.classList.toggle('is-toggled', state.loopMode !== LOOP_MODES.NONE);
        loopBtn.title = `Loop: ${state.loopMode}`;
        loopBtn.innerHTML = state.loopMode === LOOP_MODES.TRACK
            ? '<i class="fa-solid fa-repeat"></i><span class="local-music-loop-one">1</span>'
            : '<i class="fa-solid fa-repeat"></i>';

        const shuffleBtn = $('lmf_shuffle_btn');
        shuffleBtn.classList.toggle('is-toggled', state.shuffle);
        shuffleBtn.disabled = state.queue.length <= 1;

        const volPct = Math.round((state.muted ? 0 : state.masterVolume) * 100);
        $('lmf_vol').value = String(volPct);
        $('lmf_vol_pct').textContent = `${volPct}%`;
        const volIcon = state.muted || state.masterVolume === 0
            ? 'fa-volume-xmark'
            : (state.masterVolume < 0.5 ? 'fa-volume-low' : 'fa-volume-high');
        $('lmf_mute_btn').innerHTML = `<i class="fa-solid ${volIcon}"></i>`;

        const notice = $('lmf_notice');
        if (state.lastError) {
            notice.hidden = false;
            notice.textContent = state.lastError;
        } else {
            notice.hidden = true;
            notice.textContent = '';
        }

        syncQueue();
        syncTime();
    }

    sync();

    return {
        sync,
        syncTime,
    };
}
