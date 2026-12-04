import { LOOP_MODES } from './constants.js';
import { formatDuration } from './player.js';

const CONTAINER_CLASS = 'local-music-message-widgets';

/**
 * Return a human-readable label for a loop mode.
 * @param {string} mode
 * @returns {string}
 */
function loopLabel(mode) {
    if (mode === LOOP_MODES.TRACK) return 'Loop track';
    if (mode === LOOP_MODES.PLAYLIST) return 'Loop playlist';
    return 'No loop';
}

/**
 * Create an icon element (FontAwesome classes already loaded by SillyTavern).
 * @param {string} classes
 * @returns {HTMLElement}
 */
function icon(classes) {
    const el = document.createElement('i');
    el.className = classes;
    el.setAttribute('aria-hidden', 'true');
    return el;
}

/**
 * Create a compact action chip for stop/pause/resume/next/prev commands.
 * @param {object} command
 * @param {import('./player.js').LocalMusicPlayer} player
 * @returns {HTMLElement}
 */
function createActionChip(command, player) {
    const chip = document.createElement('div');
    chip.className = 'local-music-chip';

    const labelMap = {
        stop: { icon: 'fa-solid fa-stop', text: 'Music stopped' },
        pause: { icon: 'fa-solid fa-pause', text: 'Music paused' },
        resume: { icon: 'fa-solid fa-play', text: 'Music resumed' },
        next: { icon: 'fa-solid fa-forward-step', text: 'Skipped to next track' },
        prev: { icon: 'fa-solid fa-backward-step', text: 'Returned to previous track' },
    };
    const meta = labelMap[command.action] || { icon: 'fa-solid fa-music', text: `Music: ${command.action}` };

    chip.appendChild(icon(meta.icon));
    const span = document.createElement('span');
    span.textContent = meta.text;
    chip.appendChild(span);

    if (command.action === 'pause') {
        const resumeBtn = document.createElement('button');
        resumeBtn.type = 'button';
        resumeBtn.className = 'local-music-chip-btn';
        resumeBtn.textContent = 'Resume';
        resumeBtn.addEventListener('click', () => player.resume());
        chip.appendChild(resumeBtn);
    }

    return chip;
}

/**
 * Create an inline music player card for a play/queue command inside a chat message.
 *
 * @param {Object} params
 * @param {number} params.messageId
 * @param {string} params.cardKey
 * @param {object} params.command
 * @param {Array<object>} params.resolved
 * @param {string[]} params.unresolved
 * @param {import('./player.js').LocalMusicPlayer} params.player
 * @param {(vol: number, muted: boolean) => void} params.onVolumePersist
 * @returns {HTMLElement}
 */
function createPlayerCard({ messageId, cardKey, command, resolved, unresolved, player, onVolumePersist }) {
    const isPlaylist = resolved.length > 1;
    const card = document.createElement('div');
    card.className = 'local-music-card';
    card.dataset.cardKey = cardKey;
    card.dataset.messageId = String(messageId);

    // Header row
    const header = document.createElement('div');
    header.className = 'local-music-card-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'local-music-card-title-wrap';

    const eqIcon = document.createElement('span');
    eqIcon.className = 'local-music-card-icon';
    eqIcon.appendChild(icon('fa-solid fa-music'));

    const titleText = document.createElement('div');
    titleText.className = 'local-music-card-title';
    titleText.textContent = resolved.length > 0
        ? resolved[0].displayName
        : (unresolved[0] || 'Unavailable track');

    const subtitle = document.createElement('div');
    subtitle.className = 'local-music-card-subtitle';
    subtitle.textContent = resolved.length > 0
        ? resolved[0].relativePath
        : 'Track not found in scanned folders';

    const titleCol = document.createElement('div');
    titleCol.className = 'local-music-card-title-col';
    titleCol.appendChild(titleText);
    titleCol.appendChild(subtitle);

    titleWrap.appendChild(eqIcon);
    titleWrap.appendChild(titleCol);

    const badges = document.createElement('div');
    badges.className = 'local-music-card-badges';

    const statusBadge = document.createElement('span');
    statusBadge.className = 'local-music-badge local-music-badge-status';
    statusBadge.textContent = isPlaylist ? `Playlist • ${resolved.length}` : 'Track';
    badges.appendChild(statusBadge);

    header.appendChild(titleWrap);
    header.appendChild(badges);
    card.appendChild(header);

    // Controls row (only if at least one track resolved)
    let playPauseBtn = null;
    let prevBtn = null;
    let nextBtn = null;
    let loopBtn = null;
    let shuffleBtn = null;
    let muteBtn = null;
    let volSlider = null;
    let seekInput = null;
    let currentTimeEl = null;
    let totalTimeEl = null;
    let noticeEl = null;
    let queueToggleBtn = null;
    let queueListEl = null;

    if (resolved.length > 0) {
        const controls = document.createElement('div');
        controls.className = 'local-music-controls';

        const transport = document.createElement('div');
        transport.className = 'local-music-transport';

        if (isPlaylist) {
            prevBtn = document.createElement('button');
            prevBtn.type = 'button';
            prevBtn.className = 'local-music-btn';
            prevBtn.title = 'Previous track';
            prevBtn.appendChild(icon('fa-solid fa-backward-step'));
            prevBtn.addEventListener('click', () => {
                if (player.activeCardKey === cardKey) {
                    player.prev();
                } else {
                    player.playTracks(resolved, {
                        loopMode: command.loop,
                        shuffle: command.shuffle,
                        trackVolume: command.volume,
                        messageId,
                        cardKey,
                        startIndex: resolved.length - 1,
                    });
                }
            });
            transport.appendChild(prevBtn);
        }

        playPauseBtn = document.createElement('button');
        playPauseBtn.type = 'button';
        playPauseBtn.className = 'local-music-btn local-music-btn-primary';
        playPauseBtn.title = 'Play / Pause';
        playPauseBtn.appendChild(icon('fa-solid fa-play'));
        playPauseBtn.addEventListener('click', () => {
            if (player.activeCardKey === cardKey && player.currentIndex >= 0) {
                player.togglePlayPause();
            } else {
                player.playTracks(resolved, {
                    loopMode: command.loop,
                    shuffle: command.shuffle,
                    trackVolume: command.volume,
                    messageId,
                    cardKey,
                });
            }
        });
        transport.appendChild(playPauseBtn);

        if (isPlaylist) {
            nextBtn = document.createElement('button');
            nextBtn.type = 'button';
            nextBtn.className = 'local-music-btn';
            nextBtn.title = 'Next track';
            nextBtn.appendChild(icon('fa-solid fa-forward-step'));
            nextBtn.addEventListener('click', () => {
                if (player.activeCardKey === cardKey) {
                    player.next();
                } else {
                    player.playTracks(resolved, {
                        loopMode: command.loop,
                        shuffle: command.shuffle,
                        trackVolume: command.volume,
                        messageId,
                        cardKey,
                        startIndex: Math.min(1, resolved.length - 1),
                    });
                }
            });
            transport.appendChild(nextBtn);
        }

        controls.appendChild(transport);

        // Progress bar + timestamps
        const progressWrap = document.createElement('div');
        progressWrap.className = 'local-music-progress-wrap';

        currentTimeEl = document.createElement('span');
        currentTimeEl.className = 'local-music-time';
        currentTimeEl.textContent = '0:00';

        seekInput = document.createElement('input');
        seekInput.type = 'range';
        seekInput.className = 'local-music-seek';
        seekInput.min = '0';
        seekInput.max = '1000';
        seekInput.value = '0';
        seekInput.title = 'Seek';
        seekInput.addEventListener('input', () => {
            if (player.activeCardKey === cardKey) {
                player.seekFraction(Number(seekInput.value) / 1000);
            }
        });

        totalTimeEl = document.createElement('span');
        totalTimeEl.className = 'local-music-time';
        totalTimeEl.textContent = '0:00';

        progressWrap.appendChild(currentTimeEl);
        progressWrap.appendChild(seekInput);
        progressWrap.appendChild(totalTimeEl);
        controls.appendChild(progressWrap);

        // Utility buttons (loop, shuffle, volume, queue)
        const extras = document.createElement('div');
        extras.className = 'local-music-extras';

        loopBtn = document.createElement('button');
        loopBtn.type = 'button';
        loopBtn.className = 'local-music-btn local-music-btn-loop';
        loopBtn.title = loopLabel(command.loop);
        loopBtn.appendChild(icon('fa-solid fa-repeat'));
        loopBtn.addEventListener('click', () => {
            if (player.activeCardKey === cardKey) {
                player.cycleLoopMode();
            } else {
                const order = isPlaylist
                    ? [LOOP_MODES.NONE, LOOP_MODES.PLAYLIST, LOOP_MODES.TRACK]
                    : [LOOP_MODES.NONE, LOOP_MODES.TRACK];
                const idx = order.indexOf(command.loop);
                command.loop = order[(idx + 1) % order.length];
                syncCard();
            }
        });
        extras.appendChild(loopBtn);

        if (isPlaylist) {
            shuffleBtn = document.createElement('button');
            shuffleBtn.type = 'button';
            shuffleBtn.className = 'local-music-btn';
            shuffleBtn.title = 'Toggle shuffle';
            shuffleBtn.appendChild(icon('fa-solid fa-shuffle'));
            shuffleBtn.addEventListener('click', () => {
                if (player.activeCardKey === cardKey) {
                    player.toggleShuffle();
                } else {
                    command.shuffle = !command.shuffle;
                    syncCard();
                }
            });
            extras.appendChild(shuffleBtn);
        }

        const volWrap = document.createElement('div');
        volWrap.className = 'local-music-vol-wrap';

        muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = 'local-music-btn';
        muteBtn.title = 'Mute / Unmute';
        muteBtn.appendChild(icon('fa-solid fa-volume-high'));
        muteBtn.addEventListener('click', () => {
            player.toggleMute();
            onVolumePersist(player.masterVolume, player.muted);
        });

        volSlider = document.createElement('input');
        volSlider.type = 'range';
        volSlider.className = 'local-music-vol';
        volSlider.min = '0';
        volSlider.max = '100';
        volSlider.value = String(Math.round(player.masterVolume * 100));
        volSlider.title = 'Volume';
        volSlider.addEventListener('input', () => {
            const v = Number(volSlider.value) / 100;
            player.setMasterVolume(v);
            onVolumePersist(player.masterVolume, player.muted);
        });

        volWrap.appendChild(muteBtn);
        volWrap.appendChild(volSlider);
        extras.appendChild(volWrap);

        if (isPlaylist) {
            queueToggleBtn = document.createElement('button');
            queueToggleBtn.type = 'button';
            queueToggleBtn.className = 'local-music-btn';
            queueToggleBtn.title = 'Show / hide playlist tracks';
            queueToggleBtn.appendChild(icon('fa-solid fa-list-ul'));
            queueToggleBtn.addEventListener('click', () => {
                const open = queueListEl.classList.toggle('is-open');
                queueToggleBtn.classList.toggle('is-toggled', open);
            });
            extras.appendChild(queueToggleBtn);
        }

        controls.appendChild(extras);
        card.appendChild(controls);

        // Autoplay / error notice line (hidden unless needed)
        noticeEl = document.createElement('div');
        noticeEl.className = 'local-music-notice';
        noticeEl.hidden = true;
        card.appendChild(noticeEl);

        // Expandable playlist queue
        if (isPlaylist) {
            queueListEl = document.createElement('div');
            queueListEl.className = 'local-music-queue';
            resolved.forEach((track, idx) => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'local-music-queue-item';
                item.dataset.trackId = track.id;

                const num = document.createElement('span');
                num.className = 'local-music-queue-num';
                num.textContent = `${idx + 1}.`;

                const name = document.createElement('span');
                name.className = 'local-music-queue-name';
                name.textContent = track.relativePath;

                item.appendChild(num);
                item.appendChild(name);

                item.addEventListener('click', () => {
                    if (player.activeCardKey === cardKey) {
                        const liveIdx = player.queue.findIndex(t => t.id === track.id);
                        if (liveIdx >= 0) {
                            player.playIndex(liveIdx, { fadeIn: false });
                            return;
                        }
                    }
                    player.playTracks(resolved, {
                        loopMode: command.loop,
                        shuffle: false,
                        trackVolume: command.volume,
                        messageId,
                        cardKey,
                        startIndex: idx,
                    });
                });

                queueListEl.appendChild(item);
            });
            card.appendChild(queueListEl);
        }
    }

    // Warning for any tracks that failed to resolve
    if (unresolved.length > 0) {
        const warn = document.createElement('div');
        warn.className = 'local-music-warning';
        warn.appendChild(icon('fa-solid fa-triangle-exclamation'));
        const warnText = document.createElement('span');
        warnText.textContent = `Not found in library: ${unresolved.join(', ')}`;
        warn.appendChild(warnText);
        card.appendChild(warn);
    }

    function syncCard() {
        if (resolved.length === 0) return;

        const state = player.getState();
        const isActive = state.activeCardKey === cardKey && Boolean(state.currentTrack);
        const isPlaying = isActive && state.isPlaying;

        card.classList.toggle('is-active', isActive);
        card.classList.toggle('is-playing', isPlaying);

        const shownTrack = isActive ? state.currentTrack : resolved[0];
        titleText.textContent = shownTrack.displayName;
        subtitle.textContent = shownTrack.relativePath;

        if (isActive) {
            const trackPos = state.queue.length > 1 ? ` (${state.currentIndex + 1}/${state.queue.length})` : '';
            statusBadge.textContent = isPlaying ? `Playing${trackPos}` : (state.blockedByAutoplay ? 'Click Play' : `Paused${trackPos}`);
            statusBadge.classList.toggle('is-live', isPlaying);
        } else {
            statusBadge.textContent = isPlaylist ? `Playlist • ${resolved.length}` : 'Cue';
            statusBadge.classList.remove('is-live');
        }

        if (playPauseBtn) {
            playPauseBtn.innerHTML = '';
            playPauseBtn.appendChild(icon(isPlaying ? 'fa-solid fa-pause' : 'fa-solid fa-play'));
        }

        const effectiveLoop = isActive ? state.loopMode : command.loop;
        if (loopBtn) {
            loopBtn.classList.toggle('is-toggled', effectiveLoop !== LOOP_MODES.NONE);
            loopBtn.dataset.loopMode = effectiveLoop;
            loopBtn.title = loopLabel(effectiveLoop);
            loopBtn.innerHTML = '';
            loopBtn.appendChild(icon('fa-solid fa-repeat'));
            if (effectiveLoop === LOOP_MODES.TRACK) {
                const one = document.createElement('span');
                one.className = 'local-music-loop-one';
                one.textContent = '1';
                loopBtn.appendChild(one);
            }
        }

        if (shuffleBtn) {
            const effectiveShuffle = isActive ? state.shuffle : command.shuffle;
            shuffleBtn.classList.toggle('is-toggled', effectiveShuffle);
        }

        if (muteBtn) {
            muteBtn.innerHTML = '';
            const volIcon = state.muted || state.masterVolume === 0
                ? 'fa-solid fa-volume-xmark'
                : (state.masterVolume < 0.5 ? 'fa-solid fa-volume-low' : 'fa-solid fa-volume-high');
            muteBtn.appendChild(icon(volIcon));
        }
        if (volSlider) {
            volSlider.value = String(Math.round((state.muted ? 0 : state.masterVolume) * 100));
        }

        if (seekInput && currentTimeEl && totalTimeEl) {
            if (isActive && state.duration > 0) {
                seekInput.disabled = false;
                seekInput.value = String(Math.round((state.currentTime / state.duration) * 1000));
                currentTimeEl.textContent = formatDuration(state.currentTime);
                totalTimeEl.textContent = formatDuration(state.duration);
            } else {
                seekInput.disabled = !isActive;
                seekInput.value = '0';
                currentTimeEl.textContent = '0:00';
                totalTimeEl.textContent = isActive ? formatDuration(state.duration) : '--:--';
            }
        }

        if (noticeEl) {
            if (isActive && state.lastError) {
                noticeEl.hidden = false;
                noticeEl.textContent = state.lastError;
            } else {
                noticeEl.hidden = true;
                noticeEl.textContent = '';
            }
        }

        if (queueListEl) {
            const activeId = isActive ? state.currentTrack?.id : null;
            for (const row of queueListEl.querySelectorAll('.local-music-queue-item')) {
                row.classList.toggle('is-current', Boolean(activeId) && row.dataset.trackId === activeId);
            }
        }
    }

    card._syncLocalMusic = syncCard;
    syncCard();
    return card;
}

/**
 * Render (or clear) inline music widgets for a specific chat message DOM element.
 *
 * @param {Object} params
 * @param {number} params.messageId
 * @param {Array<{ command: object, resolved: Array<object>, unresolved: string[] }>} params.parsedCommands
 * @param {boolean} params.enabled
 * @param {import('./player.js').LocalMusicPlayer} params.player
 * @param {(vol: number, muted: boolean) => void} params.onVolumePersist
 */
export function renderMessageWidgets({ messageId, parsedCommands, enabled, player, onVolumePersist }) {
    const mesEl = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
    if (!mesEl) return;

    const existing = mesEl.querySelector(`.${CONTAINER_CLASS}`);
    if (existing) {
        existing.remove();
    }

    if (!enabled || !Array.isArray(parsedCommands) || parsedCommands.length === 0) {
        return;
    }

    const mesBlock = mesEl.querySelector('.mes_block');
    const mesText = mesEl.querySelector('.mes_text');
    if (!mesBlock) return;

    const container = document.createElement('div');
    container.className = CONTAINER_CLASS;

    parsedCommands.forEach((entry, idx) => {
        const { command, resolved, unresolved } = entry;
        const cardKey = `msg-${messageId}-cmd-${idx}`;

        if (command.action === 'play' || command.action === 'queue') {
            container.appendChild(createPlayerCard({
                messageId,
                cardKey,
                command,
                resolved,
                unresolved,
                player,
                onVolumePersist,
            }));
        } else {
            container.appendChild(createActionChip(command, player));
        }
    });

    if (mesText && mesText.parentElement === mesBlock) {
        mesText.insertAdjacentElement('afterend', container);
    } else {
        mesBlock.appendChild(container);
    }
}

/**
 * Sync all currently mounted inline music cards in the chat DOM with live player state.
 */
export function syncAllInlineWidgets() {
    for (const card of document.querySelectorAll('.local-music-card')) {
        if (typeof card._syncLocalMusic === 'function') {
            card._syncLocalMusic();
        }
    }
}
