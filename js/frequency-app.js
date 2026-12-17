import { AudioPlayer } from './audioPlayer.js?v=49';
import { AudioAnalyzer } from './eq.js?v=51';
import { supabase } from './supabaseClient.js';

const player = new AudioPlayer();
const analyzer = new AudioAnalyzer(player.audio);
// Build the EQ/visualizer signal chain as soon as the app loads. The AudioContext
// may begin suspended on iOS, but the actual graph is already connected before
// any song is played.
analyzer.init();
// Remove the retired separation model without touching other site caches.
if ('caches' in window) {
    window.caches.delete('frequency-deconstruction-model-v1').catch(() => {});
}
let playlist = [];
let currentIndex = 0;
let shuffle = false;
let authUser = null;
let selectionToken = 0;

const $ = id => document.getElementById(id);
const rooms = ['collection', 'list', 'equalizer', 'transmission', 'profile'];
const nav = [...document.querySelectorAll('.nav-tab')];
const wheel = $('song-wheel');
const selector = $('song-selector');
const eq = [...document.querySelectorAll('.eq-bands input')];

const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
}[char]));

const fmt = seconds => Number.isFinite(seconds)
    ? `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`
    : '00:00';

const signedUrlCache = new Map();
const signedUrlPending = new Map();

async function signedUrl(bucket, path) {
    if (!supabase || !path) return '';

    const key = bucket + ':' + path;
    const cached = signedUrlCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.url;

    const pending = signedUrlPending.get(key);
    if (pending) return pending;

    const request = supabase.storage.from(bucket).createSignedUrl(path, 3600)
        .then(({ data, error }) => {
            if (error) {
                console.warn(`Could not create signed ${bucket} URL:`, error);
                return '';
            }
            const url = data?.signedUrl || '';
            if (url) {
                // Reuse the same signed URL for almost its full lifetime. This
                // avoids a fresh network round-trip every time a track is selected.
                signedUrlCache.set(key, { url, expiresAt: Date.now() + 50 * 60 * 1000 });
            }
            return url;
        })
        .finally(() => signedUrlPending.delete(key));

    signedUrlPending.set(key, request);
    return request;
}

async function hydrateCovers(tracks) {
    return Promise.all(tracks.map(async track => ({
        ...track,
        _coverUrl: track.cover_path
            ? (await signedUrl('covers', track.cover_path)) || 'assets/default-art.jpg'
            : 'assets/default-art.jpg'
    })));
}

const cover = track => track?._coverUrl || 'assets/default-art.jpg';


function toast(message) {
    const element = $('toast');
    element.textContent = message;
    element.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => element.classList.remove('show'), 2500);
}

let roomTransitionBusy = false;

function room(name) {
    if (!rooms.includes(name)) return;
    const current = rooms.find(roomName => $(`room-${roomName}`)?.classList.contains('active-room'));
    if (current === name || roomTransitionBusy) return;

    const transition = $('room-transition');
    const transitionIndex = transition?.querySelector('.room-transition-index');
    const transitionName = transition?.querySelector('.room-transition-name');
    const destination = $(`room-${name}`);

    if (!transition || !destination) {
        rooms.forEach(roomName => {
            const section = $(`room-${roomName}`);
            if (section) section.classList.toggle('active-room', roomName === name);
        });
        nav.forEach(button => button.classList.toggle('active', button.dataset.tab === name));
        if (name === 'list') renderList();
        return;
    }

    roomTransitionBusy = true;
    const index = String(rooms.indexOf(name) + 1).padStart(2, '0');
    const labels = { collection:'ARCHIVE CHAMBER', list:'ARCHIVE INDEX', equalizer:'AUDIO COMMAND CENTER', transmission:'TRANSMISSION CHAMBER', profile:'PRIVATE CHAMBER' };
    transitionIndex.textContent = `ROOM ${index}`;
    transitionName.textContent = labels[name] || name.toUpperCase();
    document.body.classList.remove('room-arriving');
    document.body.classList.add('room-entering');

    window.setTimeout(() => {
        rooms.forEach(roomName => {
            const section = $(`room-${roomName}`);
            if (section) section.classList.toggle('active-room', roomName === name);
        });
        nav.forEach(button => button.classList.toggle('active', button.dataset.tab === name));
        if (name === 'list') renderList();

        document.body.classList.remove('room-entering');
        document.body.classList.add('room-arriving');

        window.setTimeout(() => {
            document.body.classList.remove('room-arriving');
            roomTransitionBusy = false;
        }, 400);
    }, 300);
}

nav.forEach(button => {
    button.addEventListener('click', event => {
        event.preventDefault();
        const destination = button.dataset.tab;
        if (!rooms.includes(destination)) return;

        const current = rooms.find(roomName => $(`room-${roomName}`)?.classList.contains('active-room'));
        if (current === destination || roomTransitionBusy) return;

        const transition = $('room-transition');
        const transitionIndex = transition?.querySelector('.room-transition-index');
        const transitionName = transition?.querySelector('.room-transition-name');
        const destinationRoom = $(`room-${destination}`);

        if (!transition || !transitionIndex || !transitionName || !destinationRoom) {
            room(destination);
            return;
        }

        roomTransitionBusy = true;
        const index = String(rooms.indexOf(destination) + 1).padStart(2, '0');
        const labels = {
            collection: 'ARCHIVE CHAMBER',
            list: 'ARCHIVE INDEX',
            equalizer: 'AUDIO COMMAND CENTER',
            transmission: 'TRANSMISSION CHAMBER',
            profile: 'PRIVATE CHAMBER'
        };

        transitionIndex.textContent = `ROOM ${index}`;
        transitionName.textContent = labels[destination] || destination.toUpperCase();

        document.body.classList.remove('room-arriving');
        void transition.offsetWidth;
        document.body.classList.add('room-entering');

        window.setTimeout(() => {
            rooms.forEach(roomName => {
                const section = $(`room-${roomName}`);
                if (section) section.classList.toggle('active-room', roomName === destination);
            });
            nav.forEach(item => item.classList.toggle('active', item === button));
            if (destination === 'list') renderList();

            document.body.classList.remove('room-entering');
            document.body.classList.add('room-arriving');

            window.setTimeout(() => {
                document.body.classList.remove('room-arriving');
                roomTransitionBusy = false;
            }, 700);
        }, 300);
    });
});

$('brand-button').addEventListener('click', () => room('collection'));

$('upload-button').addEventListener('click', () => {
    if (!authUser) {
        $('auth-dialog').showModal();
        toast('Enter your vault before uploading.');
        return;
    }
    $('upload-dialog').showModal();
});

document.querySelectorAll('[data-close]').forEach(button => {
    button.addEventListener('click', () => $(button.dataset.close).close());
});

let profileUsername = '';

async function getProfileUsername() {
    if (!supabase || !authUser) return '';
    const { data, error } = await supabase
        .from('profiles')
        .select('username')
        .eq('id', authUser.id)
        .maybeSingle();
    if (error) {
        console.warn('Could not load Frequency username:', error);
        return '';
    }
    return data?.username || '';
}

async function profile() {
    profileUsername = authUser ? await getProfileUsername() : '';
    const origin = $('transmission-origin-name');
    if (origin) origin.textContent = profileUsername || 'USERNAME NOT SET';
    $('profile-title').textContent = authUser
        ? (profileUsername ? '@' + profileUsername : 'USERNAME NOT SET')
        : 'PRIVATE SESSION';
    $('profile-status').textContent = authUser
        ? (profileUsername
            ? 'Private vault connected. Your signals and cover art belong to this session.'
            : 'Set a username so other Frequency stations can find you for transmissions.')
        : 'Sign in to unlock your private vault and uploads.';
    $('auth-open').classList.toggle('hidden', !!authUser);
    $('sign-out').classList.toggle('hidden', !authUser);
    $('edit-username').classList.toggle('hidden', !authUser);
}

async function session() {
    if (!supabase) return;
    const { data } = await supabase.auth.getSession();
    authUser = data.session?.user || null;
    profile();
}

$('auth-open').addEventListener('click', () => $('auth-dialog').showModal());

$('edit-username').addEventListener('click', async () => {
    if (!authUser) return;
    $('username-input').value = profileUsername;
    $('username-message').textContent = '';
    $('username-dialog').showModal();
});

$('username-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!authUser || !supabase) return;

    const username = $('username-input').value.trim().replace(/^@+/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
        $('username-message').textContent = 'Use 3–24 letters, numbers, or underscores.';
        return;
    }

    $('username-message').textContent = 'UPDATING STATION ID...';
    const { error } = await supabase
        .from('profiles')
        .upsert({ id: authUser.id, username }, { onConflict: 'id' });

    if (error) {
        $('username-message').textContent = error.code === '23505'
            ? 'That username is already in use.'
            : (error.message || 'Could not update username.');
        return;
    }

    profileUsername = username;
    $('username-dialog').close();
    await profile();
    toast('Username updated to @' + username + '.');
});


let transmissionRecipientId = '';
let transmissionRecipientUsername = '';
let transmissionTrack = null;
let incomingTransmissionPollTimer = null;
let incomingTransmissionItems = new Map();
let transmissionAlertItem = null;
let transmissionSending = false;

function syncTransmissionDestination() {
    const label = '@' + (transmissionRecipientUsername || 'WAITING');
    if (transmissionDestination) transmissionDestination.textContent = label;
    const pickerDestination = $('transmission-picker-destination');
    if (pickerDestination) pickerDestination.textContent = label;

    const state = document.querySelector('.transmission-state');
    if (state) {
        state.textContent = transmissionRecipientId ? 'DESTINATION LOCKED' : 'READY';
        state.classList.toggle('locked', !!transmissionRecipientId);
    }

    const status = $('transmission-status');
    if (status && !transmissionTrack) {
        status.textContent = transmissionRecipientId ? 'DESTINATION LOCKED // SELECT A SIGNAL' : 'READY TO TRANSMIT';
    }
}

function renderTransmissionTracks() {
    const list = $('transmission-track-list');
    if (!list) return;
    if (!playlist.length) {
        list.innerHTML = '<div class="transmission-track-empty">NO SIGNALS IN YOUR VAULT</div>';
        return;
    }

    list.innerHTML = playlist.map((track, index) =>
        '<button type="button" class="transmission-track-option ' + (transmissionTrack?.id === track.id ? 'selected' : '') + '" data-track-index="' + index + '">' +
        '<img src="' + esc(cover(track)) + '" alt="">' +
        '<span><strong>' + esc(track.title || 'Untitled') + '</strong><small>' + esc(track.artist || 'Unknown Artist') + '</small></span>' +
        '<em>' + (transmissionTrack?.id === track.id ? 'SELECTED' : 'SEND') + '</em></button>'
    ).join('');

    list.querySelectorAll('.transmission-track-option').forEach(button => {
        button.addEventListener('click', () => {
            transmissionTrack = playlist[Number(button.dataset.trackIndex)] || null;
            $('transmission-track-title').textContent = transmissionTrack?.title || 'SELECT A SIGNAL';
            $('transmission-track-artist').textContent = transmissionTrack?.artist || 'NO MUSIC SELECTED';
            const art = $('transmission-track-art');
            if (art) art.src = cover(transmissionTrack);
            const status = $('transmission-status');
            if (status) status.textContent = transmissionTrack ? 'SIGNAL ARMED // READY TO TRANSMIT' : 'READY TO TRANSMIT';
            // Keep the selector available so the sender can change the
            // signal at any time before sending. It becomes CHANGE SIGNAL
            // once a track has been armed.
            const chooseButton = $('transmit-signal-btn');
            if (chooseButton) {
                chooseButton.classList.remove('hidden');
                const label = chooseButton.querySelector('span');
                if (label) label.textContent = 'CHANGE SIGNAL';
            }
            renderTransmissionTracks();
            $('transmission-dialog').close();
            toast('Signal selected: ' + (transmissionTrack?.title || 'Untitled'));
        });
    });
}

async function openTransmissionPicker() {
    if (!authUser) {
        $('auth-dialog').showModal();
        toast('Enter your vault before transmitting.');
        return;
    }
    // Let the picker open before a destination is chosen. This allows the
    // user to select the song first and lock the receiving station afterward.
    syncTransmissionDestination();

    // Refresh the private vault list when the picker opens so newly loaded
    // or newly uploaded signals are always available for selection.
    if (!playlist.length) await load();

    // Default to the currently selected song when possible, while still
    // allowing the user to choose a different signal.
    if (!transmissionTrack && playlist.length) {
        transmissionTrack = playlist[
            Math.max(0, Math.min(currentIndex, playlist.length - 1))
        ] || playlist[0];
    }

    if (transmissionTrack) {
        $('transmission-track-title').textContent = transmissionTrack.title || 'SELECT A SIGNAL';
        $('transmission-track-artist').textContent = transmissionTrack.artist || 'NO MUSIC SELECTED';
        const art = $('transmission-track-art');
        if (art) art.src = cover(transmissionTrack);
    }

    renderTransmissionTracks();
    $('transmission-message').value = '';
    $('transmission-message-status').textContent = '';
    $('transmission-dialog').showModal();
}

document.querySelector('.transmission-signal')?.addEventListener('click', openTransmissionPicker);
$('transmit-signal-btn').addEventListener('click', openTransmissionPicker);

// The main Transmission console now has two explicit actions:
// choose a signal first, then send it directly from the console.
$('transmit-now-btn')?.addEventListener('click', () => {
    if (transmissionSending) return;
    if (!authUser) {
        $('auth-dialog').showModal();
        toast('Enter your vault before transmitting.');
        return;
    }
    if (!transmissionRecipientId) {
        if ($('transmission-status')) $('transmission-status').textContent = 'SELECT A DESTINATION FIRST';
        toast('Select a Frequency station first.');
        return;
    }
    if (!transmissionTrack) {
        if ($('transmission-status')) $('transmission-status').textContent = 'CHOOSE A SIGNAL FIRST';
        toast('Choose a signal before sending.');
        return;
    }
    $('transmission-form').requestSubmit();
});

$('transmission-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (transmissionSending) return;
    if (!authUser || !supabase) return;

    if (!transmissionRecipientId) {
        $('transmission-message-status').textContent = 'SELECT A DESTINATION FIRST.';
        return;
    }
    if (!transmissionTrack) {
        $('transmission-message-status').textContent = 'SELECT A SIGNAL FIRST.';
        return;
    }

    const button = $('confirm-transmission');
    transmissionSending = true;
    button.disabled = true;
    $('transmission-message-status').textContent = 'OPENING PRIVATE CHANNEL...';

    const { error } = await supabase.from('transmissions').insert({
        sender_id: authUser.id,
        recipient_id: transmissionRecipientId,
        track_id: transmissionTrack.id,
        title: transmissionTrack.title || 'Untitled',
        artist: transmissionTrack.artist || 'Unknown Artist',
        album: transmissionTrack.album || null,
        audio_path: transmissionTrack.audio_path,
        cover_path: transmissionTrack.cover_path || null,
        message: $('transmission-message').value.trim() || null
    });

    if (error) {
        console.error('Transmission failed:', error);
        $('transmission-message-status').textContent = error.message || 'TRANSMISSION FAILED.';
        button.disabled = false;
        transmissionSending = false;
        return;
    }

    $('transmission-dialog').close();
    button.disabled = false;
    transmissionSending = false;

    // Keep the successful transmission visible long enough to be unmistakable.
    const sentTo = transmissionRecipientUsername || 'UNKNOWN STATION';
    if ($('transmission-status')) $('transmission-status').textContent = 'SIGNAL TRANSMITTED // SENT TO @' + sentTo;
    toast('TRANSMISSION COMPLETE // SIGNAL SENT TO @' + sentTo);

    // Launch a completely independent viewport beam. This is intentionally
    // created at send-time instead of relying on the room SVG or a clipped
    // child element, so the effect is visible even on mobile/iOS.
    const launchBeam = () => {
        const roomElement = $('room-transmission');
        const emitter = roomElement?.querySelector('.tx-emitter');
        if (!roomElement || !emitter) return;

        const emitterRect = emitter.getBoundingClientRect();
        if (!emitterRect.width || !emitterRect.height) return;

        const x = emitterRect.left + emitterRect.width / 2;
        const originY = Math.max(8, emitterRect.top + emitterRect.height * 0.12);
        const nav = document.querySelector('.facility-nav');
        const navRect = nav?.getBoundingClientRect();
        const beamTop = Math.max(0, (navRect?.bottom ?? 0) + 2);
        const height = Math.max(20, originY - beamTop);

        const beamFx = document.createElement('div');
        beamFx.id = 'frequency-send-beam';
        beamFx.setAttribute('aria-hidden', 'true');
        Object.assign(beamFx.style, {
            position: 'fixed',
            left: (x - 5) + 'px',
            top: beamTop + 'px',
            width: '10px',
            height: height + 'px',
            zIndex: '2147483647',
            pointerEvents: 'none',
            display: 'block',
            opacity: '0',
            transform: 'scaleY(0)',
            transformOrigin: '50% 100%',
            borderRadius: '999px',
            background: 'linear-gradient(to top, rgba(255,248,246,1) 0%, rgba(255,62,48,1) 8%, rgba(218,28,28,.9) 30%, rgba(145,12,20,.65) 62%, rgba(90,8,14,0) 100%)',
            boxShadow: '0 0 5px rgba(255,72,55,1), 0 0 16px rgba(220,30,30,.95), 0 0 38px rgba(150,20,25,.7)',
            transition: 'transform .68s cubic-bezier(.12,.78,.18,1), opacity .08s linear'
        });

        document.body.appendChild(beamFx);

        // Force layout before starting the animation so iOS/Safari cannot
        // collapse the initial state and skip the transition.
        void beamFx.offsetHeight;
        requestAnimationFrame(() => {
            beamFx.style.opacity = '1';
            beamFx.style.transform = 'scaleY(1)';
        });

        // Add a bright emitter flash at the physical launch point.
        const flash = document.createElement('div');
        flash.id = 'frequency-send-flash';
        flash.setAttribute('aria-hidden', 'true');
        Object.assign(flash.style, {
            position: 'fixed',
            left: (x - 11) + 'px',
            top: (emitterRect.top + emitterRect.height * 0.12 - 11) + 'px',
            width: '22px',
            height: '22px',
            zIndex: '2147483646',
            pointerEvents: 'none',
            borderRadius: '50%',
            background: 'radial-gradient(circle, rgba(255,245,242,1) 0%, rgba(255,70,55,.95) 18%, rgba(215,30,30,.5) 42%, rgba(120,10,18,0) 72%)',
            opacity: '0',
            transform: 'scale(.45)',
            transition: 'transform .18s ease-out, opacity .18s ease-out'
        });
        document.body.appendChild(flash);
        void flash.offsetHeight;
        requestAnimationFrame(() => {
            flash.style.opacity = '1';
            flash.style.transform = 'scale(1.35)';
        });

        window.setTimeout(() => {
            beamFx.style.opacity = '0';
            flash.style.opacity = '0';
            flash.style.transform = 'scale(1.8)';
        }, 700);

        window.setTimeout(() => {
            beamFx.remove();
            flash.remove();
        }, 1050);
    };


    launchBeam();
});

async function handleIncomingTransmission(item, action, row) {
    if (!authUser || !supabase || !item?.id) return false;

    const actionButton = row?.querySelector(action === 'accept'
        ? '.transmission-received-accept'
        : '.transmission-received-decline');

    if (actionButton) {
        actionButton.disabled = true;
        actionButton.textContent = action === 'accept' ? 'ACCEPTING...' : 'DECLINING...';
    }

    if (action === 'accept') {
        const saved = await saveTransmissionToCollection(item, null);
        if (!saved) {
            if (actionButton) {
                actionButton.disabled = false;
                actionButton.textContent = 'ACCEPT SIGNAL';
            }
            return false;
        }
    }

    const { error } = await supabase.from('transmissions')
        .update({ read_at: new Date().toISOString() })
        .eq('id', item.id)
        .eq('recipient_id', authUser.id);

    if (error) {
        console.error('Transmission decision failed:', error);
        if (actionButton) {
            actionButton.disabled = false;
            actionButton.textContent = action === 'accept' ? 'ACCEPT SIGNAL' : 'DECLINE';
        }
        toast('Could not close the incoming signal.');
        return false;
    }

    row?.remove();

    const container = $('transmission-incoming-list');
    const panel = document.querySelector('.transmission-incoming-panel');
    if (container && !container.querySelector('.transmission-incoming-item')) {
        container.innerHTML = '';
        panel?.classList.remove('has-signal');
        if (panel) panel.hidden = true;
        if ($('transmission-incoming-status')) $('transmission-incoming-status').textContent = 'RECEIVER STANDBY';
    }

    toast(action === 'accept' ? 'Signal accepted into your collection.' : 'Incoming signal declined.');
    return true;
}

async function saveTransmissionToCollection(item, button) {
    if (!authUser || !supabase || !item?.audio_path) return false;

    if (button) {
        button.disabled = true;
        button.textContent = 'ACCEPTING...';
    }

    // A transmission is a private reference to the sender's existing signal.
    // Do not copy the storage object from the browser. The recipient is
    // granted private SELECT access through the transmission row, so the
    // original audio/cover path can be saved directly into the recipient's
    // Collection and played from there.
    const { data: existing, error: existingError } = await supabase
        .from('tracks')
        .select('id')
        .eq('user_id', authUser.id)
        .eq('audio_path', item.audio_path)
        .limit(1);

    if (existingError) {
        console.error('Collection check failed:', existingError);
        if (button) {
            button.disabled = false;
            button.textContent = 'ACCEPT SIGNAL';
        }
        toast('Could not check your collection: ' + (existingError.message || 'database error'));
        return false;
    }

    let saveError = null;

    if (existing?.length) {
        const result = await supabase.from('tracks')
            .update({
                title: item.title || 'Untitled',
                artist: item.artist || 'Unknown Artist',
                album: item.album || null,
                audio_path: item.audio_path,
                cover_path: item.cover_path || null
            })
            .eq('id', existing[0].id)
            .eq('user_id', authUser.id);

        saveError = result.error;
    } else {
        const result = await supabase.from('tracks').insert({
            user_id: authUser.id,
            title: item.title || 'Untitled',
            artist: item.artist || 'Unknown Artist',
            album: item.album || null,
            audio_path: item.audio_path,
            cover_path: item.cover_path || null
        });

        saveError = result.error;
    }

    if (saveError) {
        console.error('Save received signal failed:', saveError);
        if (button) {
            button.disabled = false;
            button.textContent = 'ACCEPT SIGNAL';
        }
        toast('Could not save signal: ' + (saveError.message || 'database error'));
        return false;
    }

    if (button) {
        button.textContent = 'IN COLLECTION';
        button.disabled = true;
    }

    await load();
    return true;
}

async function playReceivedTransmission(item) {
    if (!item?.audio_path) {
        toast('This transmission has no audio signal.');
        return false;
    }

    const url = await signedUrl('audio', item.audio_path);
    if (!url) {
        toast('Could not access the received signal audio.');
        return false;
    }

    player.load({ audioUrl: url });
    player.setMediaSessionTrack({
        title: item.title || 'Untitled',
        artist: item.artist || 'Unknown Artist',
        album: item.album || 'Frequency',
        artwork: item.cover_path ? ((await signedUrl('covers', item.cover_path)) || 'assets/default-art.jpg') : 'assets/default-art.jpg'
    });

    try {
        await player.play();
    } catch (error) {
        console.error('Received signal playback failed:', error);
        toast('The received signal could not be played.');
        return false;
    }

    return true;
}

function closeTransmissionAlert() {
    const alert = $('transmission-alert');
    if (!alert) return;
    alert.hidden = true;
    transmissionAlertItem = null;
}

async function showTransmissionAlert(item) {
    if (!item) return;
    transmissionAlertItem = item;
    const alert = $('transmission-alert');
    if (!alert) return;
    $('transmission-alert-from').textContent = 'FROM @' + (item._senderUsername || 'UNKNOWN STATION');
    $('transmission-alert-title').textContent = item.title || 'UNTITLED SIGNAL';
    $('transmission-alert-artist').textContent = item.artist || 'UNKNOWN ARTIST';
    alert.hidden = false;
}

async function loadIncomingTransmissions() {
    const container = $('transmission-incoming-list');
    const status = $('transmission-incoming-status');
    const panel = document.querySelector('.transmission-incoming-panel');
    if (!container || !supabase || !authUser) return;

    const { data, error } = await supabase.from('transmissions')
        .select('id, sender_id, title, artist, album, audio_path, cover_path, message, created_at, read_at')
        .eq('recipient_id', authUser.id)
        .is('read_at', null)
        .order('created_at', { ascending: false })
        .limit(20);

    if (error) {
        console.warn('Incoming transmissions failed:', error);
        panel?.classList.remove('has-signal');
        if (panel) panel.hidden = true;
        return;
    }

    if (!data?.length) {
        panel?.classList.remove('has-signal');
        if (panel) panel.hidden = true;
        container.innerHTML = '';
        if (status) status.textContent = 'RECEIVER STANDBY';
        return;
    }

    const ids = [...new Set(data.map(item => item.sender_id).filter(Boolean))];
    const result = ids.length ? await supabase.from('profiles').select('id, username').in('id', ids) : { data: [] };
    const names = Object.fromEntries((result.data || []).map(row => [row.id, row.username]));

    const previousIds = new Set(incomingTransmissionItems.keys());
    const currentIds = new Set(data.map(item => item.id));
    const enrichedItems = data.map(item => ({ ...item, _senderUsername: names[item.sender_id] || 'UNKNOWN STATION' }));
    incomingTransmissionItems = new Map(enrichedItems.map(item => [item.id, item]));

    const newItem = enrichedItems.find(item => !previousIds.has(item.id));
    if (newItem && !transmissionAlertItem) await showTransmissionAlert(newItem);
    if (transmissionAlertItem && !currentIds.has(transmissionAlertItem.id)) closeTransmissionAlert();
    const artUrls = Object.fromEntries(await Promise.all(
        data.filter(item => item.cover_path).map(async item => [item.id, await signedUrl('covers', item.cover_path)])
    ));

    if (status) status.textContent = data.length + ' INCOMING SIGNAL' + (data.length === 1 ? '' : 'S');
    panel?.classList.add('has-signal');
    if (panel) panel.hidden = false;

    container.innerHTML = data.map(item => {
        const sender = names[item.sender_id] || 'UNKNOWN STATION';
        return '<article class="transmission-incoming-item unread" data-transmission-id="' + esc(item.id) + '">' +
            '<div class="transmission-incoming-art"><img src="' + esc(artUrls[item.id] || 'assets/default-art.jpg') + '" alt=""></div>' +
            '<div class="transmission-incoming-copy"><span class="micro-label">INCOMING SIGNAL</span>' +
            '<strong>' + esc(item.title || 'UNTITLED SIGNAL') + '</strong><small>' + esc(item.artist || 'UNKNOWN ARTIST') + ' // FROM @' + esc(sender) + '</small>' +
            (item.message ? '<p>' + esc(item.message) + '</p>' : '') + '</div>' +
            '<div class="transmission-incoming-actions">' +
            '<button type="button" class="room-action transmission-received-play">PLAY</button>' +
            '<button type="button" class="room-action transmission-received-accept">ACCEPT SIGNAL</button>' +
            '<button type="button" class="room-action transmission-received-decline">DECLINE</button>' +
            '</div></article>';
    }).join('');

    container.querySelectorAll('.transmission-incoming-item').forEach(row => {
        const item = data.find(entry => entry.id === row?.dataset.transmissionId);
        row.querySelector('.transmission-received-play')?.addEventListener('click', async event => {
            event.currentTarget.disabled = true;
            event.currentTarget.textContent = 'PLAYING...';
            const ok = await playReceivedTransmission(item);
            event.currentTarget.disabled = false;
            event.currentTarget.textContent = ok ? 'PLAY' : 'RETRY';
        });
        row.querySelector('.transmission-received-accept')?.addEventListener('click', () => {
            handleIncomingTransmission(item, 'accept', row);
        });
        row.querySelector('.transmission-received-decline')?.addEventListener('click', () => {
            handleIncomingTransmission(item, 'decline', row);
        });
    });
}

function startIncomingTransmissionPolling() {
    clearInterval(incomingTransmissionPollTimer);
    incomingTransmissionItems.clear();
    closeTransmissionAlert();
    if (!authUser) return;
    loadIncomingTransmissions();
    incomingTransmissionPollTimer = window.setInterval(() => {
        if (document.hidden || !authUser) return;
        loadIncomingTransmissions();
    }, 5000);
}

const transmissionSearch = $('transmission-user-search');
const transmissionResults = $('transmission-user-results');
const transmissionDestination = $('transmission-destination-name');

let transmissionSearchTimer = 0;

function hideTransmissionResults() {
    transmissionResults.innerHTML = '';
    transmissionResults.style.display = 'none';
    transmissionResults.setAttribute('aria-hidden', 'true');
}

function showTransmissionResults(rows) {
    transmissionResults.innerHTML = rows.length
        ? rows.map(row => '<button type="button" class="transmission-user-result" data-user-id="' + esc(row.id) + '" data-username="' + esc(row.username) + '"><strong>@' + esc(row.username) + '</strong><small>FREQUENCY STATION</small></button>').join('')
        : '<div class="transmission-no-results">NO FREQUENCY STATIONS FOUND</div>';
    transmissionResults.style.display = 'block';
    transmissionResults.setAttribute('aria-hidden', 'false');

    // Use delegated selection so the username result remains clickable even
    // when the result list is rebuilt by a new search.
    transmissionResults.onclick = event => {
        const button = event.target.closest('.transmission-user-result');
        if (!button || !transmissionResults.contains(button)) return;
        event.preventDefault();
        event.stopPropagation();

        const username = button.dataset.username || '';
        const userId = button.dataset.userId || '';
        if (!username || !userId) return;

        transmissionRecipientId = userId;
        transmissionRecipientUsername = username;
        if (transmissionDestination) transmissionDestination.textContent = '@' + username;
        syncTransmissionDestination();
        transmissionSearch.value = username;
        hideTransmissionResults();
        transmissionSearch.blur();
        toast('Destination locked: @' + username);
    };
}

async function searchTransmissionUsers() {
    if (!supabase || !authUser) {
        showTransmissionResults([]);
        return;
    }

    const term = transmissionSearch.value.trim().replace(/^@+/, '').toLowerCase();
    if (!term) {
        hideTransmissionResults();
        return;
    }

    const { data, error } = await supabase
        .from('profiles')
        .select('id, username')
        .ilike('username', term + '%')
        .neq('id', authUser.id)
        .order('username')
        .limit(6);

    if (error) {
        console.warn('Transmission user search failed:', error);
        showTransmissionResults([]);
        return;
    }

    showTransmissionResults(data || []);
}

transmissionSearch.addEventListener('input', () => {
    clearTimeout(transmissionSearchTimer);
    transmissionSearchTimer = window.setTimeout(searchTransmissionUsers, 180);
});

transmissionSearch.addEventListener('focus', () => {
    if (transmissionSearch.value.trim()) searchTransmissionUsers();
});

document.addEventListener('click', event => {
    if (!transmissionSearch.closest('.transmission-search-block')?.contains(event.target)) hideTransmissionResults();
});

$('transmission-alert-play')?.addEventListener('click', async event => {
    if (!transmissionAlertItem) return;
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = 'PLAYING...';
    const ok = await playReceivedTransmission(transmissionAlertItem);
    event.currentTarget.disabled = false;
    event.currentTarget.textContent = ok ? 'PLAY' : 'RETRY';
});

$('transmission-alert-accept')?.addEventListener('click', async event => {
    if (!transmissionAlertItem) return;
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = 'ACCEPTING...';
    const ok = await handleIncomingTransmission(transmissionAlertItem, 'accept', null);
    if (!ok) {
        event.currentTarget.disabled = false;
        event.currentTarget.textContent = 'ACCEPT SIGNAL';
    } else closeTransmissionAlert();
});

$('transmission-alert-decline')?.addEventListener('click', async event => {
    if (!transmissionAlertItem) return;
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = 'DECLINING...';
    const ok = await handleIncomingTransmission(transmissionAlertItem, 'decline', null);
    if (!ok) {
        event.currentTarget.disabled = false;
        event.currentTarget.textContent = 'DECLINE';
    } else closeTransmissionAlert();
});

$('transmission-alert-dismiss')?.addEventListener('click', closeTransmissionAlert);

const volumeSlider = $('volume-slider');
const volumeButton = $('volume-btn');
let lastVolume = 1;

function syncVolumeUI() {
    const value = player.audio.volume;
    if (volumeSlider) volumeSlider.value = String(Math.round(value * 100));
    if (volumeButton) {
        volumeButton.textContent = value === 0 ? 'MUTE' : 'VOL';
        volumeButton.setAttribute('aria-label', value === 0 ? 'Unmute volume' : 'Mute volume');
    }
}

volumeSlider?.addEventListener('input', event => {
    const value = Number(event.target.value) / 100;
    player.setVolume(value);
    if (value > 0) lastVolume = value;
    syncVolumeUI();
});

volumeButton?.addEventListener('click', () => {
    if (player.audio.volume > 0) {
        lastVolume = player.audio.volume;
        player.setVolume(0);
    } else player.setVolume(lastVolume || 1);
    syncVolumeUI();
});

syncVolumeUI();

$('sign-out').addEventListener('click', async () => {
    await supabase?.auth.signOut();
    authUser = null;
    profileUsername = '';
    currentIndex = 0;
    player.pause();
    renderEmpty();
    profile();
    toast('Vault session closed.');
});

$('auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    const email = $('auth-email').value.trim();
    const password = $('auth-password').value;
    if (!supabase) {
        $('auth-message').textContent = 'Vault service is unavailable.';
        return;
    }
    $('auth-message').textContent = 'AUTHENTICATING...';
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
        $('auth-message').textContent = error.message;
        return;
    }
    authUser = data.user;
    $('auth-dialog').close();
    profile();
    await load();
    toast('Vault unlocked.');
});

$('auth-signup').addEventListener('click', async () => {
    const email = $('auth-email').value.trim();
    const password = $('auth-password').value;
    if (!supabase) {
        $('auth-message').textContent = 'Vault service is unavailable.';
        return;
    }
    if (password.length < 6) {
        $('auth-message').textContent = 'Password must be at least 6 characters.';
        return;
    }
    $('auth-message').textContent = 'CREATING VAULT...';
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) {
        $('auth-message').textContent = error.message;
        return;
    }
    if (data.session) {
        authUser = data.user;
        $('auth-dialog').close();
        profile();
        await load();
        toast('Vault created.');
    } else {
        $('auth-message').textContent = 'Check your email to confirm the vault.';
    }
});

async function repairAcceptedTransmissionTracks() {
    if (!supabase || !authUser) return 0;

    const { data: transmissions, error: transmissionError } = await supabase
        .from('transmissions')
        .select('id, audio_path, cover_path')
        .eq('recipient_id', authUser.id)
        .order('created_at', { ascending: true });

    if (transmissionError || !transmissions?.length) return 0;

    const sourcePaths = [...new Set(transmissions.map(item => item.audio_path).filter(Boolean))];

    const { data: brokenTracks, error: trackError } = await supabase
        .from('tracks')
        .select('id, title, artist, album, audio_path, cover_path')
        .eq('user_id', authUser.id)
        .in('audio_path', sourcePaths);

    if (trackError || !brokenTracks?.length) return 0;

    let repaired = 0;

    for (const track of brokenTracks) {
        const transmission = transmissions.find(item => item.audio_path === track.audio_path);
        if (!transmission) continue;

        const base = authUser.id + '/' + crypto.randomUUID();
        const sourceName = track.audio_path.split('/').pop() || 'signal.mp3';
        const safeAudioName = sourceName.replace(/[^a-z0-9._-]/gi, '_');
        const recipientAudioPath = base + '-' + safeAudioName;

        const audioCopy = await supabase.storage.from('audio').copy(
            track.audio_path,
            recipientAudioPath
        );

        if (audioCopy.error) {
            console.warn('Could not repair transmitted audio:', audioCopy.error);
            continue;
        }

        let recipientCoverPath = null;

        if (track.cover_path) {
            const sourceCoverName = track.cover_path.split('/').pop() || 'cover.jpg';
            const safeCoverName = sourceCoverName.replace(/[^a-z0-9._-]/gi, '_');
            recipientCoverPath = base + '-' + safeCoverName;

            const coverCopy = await supabase.storage.from('covers').copy(
                track.cover_path,
                recipientCoverPath
            );

            if (coverCopy.error) {
                console.warn('Could not repair transmitted cover:', coverCopy.error);
                recipientCoverPath = null;
            }
        }

        const { error: updateError } = await supabase
            .from('tracks')
            .update({
                audio_path: recipientAudioPath,
                cover_path: recipientCoverPath
            })
            .eq('id', track.id)
            .eq('user_id', authUser.id);

        if (updateError) {
            console.warn('Could not update repaired track:', updateError);
            await supabase.storage.from('audio').remove([recipientAudioPath]);
            if (recipientCoverPath) await supabase.storage.from('covers').remove([recipientCoverPath]);
            continue;
        }

        repaired++;
    }

    return repaired;
}

async function load() {
    if (!supabase || !authUser) {
        renderEmpty();
        return;
    }

    const { data, error } = await supabase
        .from('tracks')
        .select('*')
        .order('created_at', { ascending: true });

    if (error) {
        renderEmpty();
        toast('Could not read the vault.');
        console.error('Vault load failed:', error);
        return;
    }

    // Make the music list usable immediately. Cover art and receiver polling
    // are secondary work and must not block the first playable signal.
    playlist = (data || []).map(track => ({ ...track, _coverUrl: 'assets/default-art.jpg' }));
    currentIndex = Math.min(currentIndex, Math.max(0, playlist.length - 1));

    if (playlist.length) {
        await select(false);
    } else {
        renderEmpty();
    }

    // Finish non-critical work after the player is ready.
    hydrateCovers(data || []).then(hydrated => {
        const coversById = new Map(hydrated.map(track => [track.id, track._coverUrl]));
        playlist.forEach(track => {
            if (coversById.has(track.id)) track._coverUrl = coversById.get(track.id);
        });
        if (playlist[currentIndex]) {
            const art = cover(playlist[currentIndex]);
            $('current-album-art').src = art;
            $('player-thumb').src = art;
        }
        renderWheel();
    });

    loadIncomingTransmissions();
}

function renderEmpty() {
    playlist = [];
    currentIndex = 0;
    $('current-album-art').src = 'assets/default-art.jpg';
    $('player-thumb').src = 'assets/default-art.jpg';
    $('hero-title').textContent = 'VAULT EMPTY';
    $('hero-artist').textContent = authUser ? 'UPLOAD A SIGNAL' : 'ENTER YOUR VAULT';
    $('player-title').textContent = 'VAULT EMPTY';
    $('player-artist').textContent = 'NO SIGNAL';
    $('player-status-label').textContent = 'STAND BY';
    $('current-time').textContent = '00:00';
    $('total-time').textContent = '00:00';
    $('wave-progress').style.left = '0%';
    wheel.innerHTML = `<div class="song-item active"><strong>VAULT EMPTY</strong><small>${authUser ? 'UPLOAD YOUR FIRST SIGNAL' : 'ENTER YOUR VAULT'}</small></div>`;
}

async function select(auto = false) {
    const track = playlist[currentIndex];
    if (!track) {
        renderEmpty();
        return;
    }

    const token = ++selectionToken;
    const art = cover(track);
    $('current-album-art').src = art;
    $('player-thumb').src = art;
    $('hero-title').textContent = track.title || 'UNTITLED';
    $('hero-artist').textContent = track.artist || 'UNKNOWN ARTIST';
    $('player-title').textContent = track.title || 'UNTITLED';
    $('player-artist').textContent = track.artist || 'UNKNOWN ARTIST';
    $('player-status-label').textContent = 'LOADING';

    const audioUrl = await signedUrl('audio', track.audio_path);
    if (token !== selectionToken) return;

    if (!audioUrl) {
        $('player-status-label').textContent = 'SIGNAL UNAVAILABLE';
        toast('Could not open this signal.');
        return;
    }

    player.load({ audioUrl });
    player.setMediaSessionTrack({
        title: track.title || 'Untitled',
        artist: track.artist || 'Unknown Artist',
        album: track.album || 'Frequency',
        artwork: art
    });
    renderWheel();

    if (analyzer.isInitialized) {
        eq.forEach((input, index) => analyzer.setBand(index, input.value));
    }

    if (auto) {
        // Initialize the Web Audio graph before playback so the EQ filters and
        // live waveform are connected from the first audible frame.
        if (!analyzer.isInitialized) {
            analyzer.init();
            eq.forEach((input, index) => analyzer.setBand(index, input.value));
        }
        await player.play();
    }
}

function renderWheel() {
    wheel.innerHTML = '';
    playlist.forEach((track, index) => {
        const button = document.createElement('button');
        button.className = `song-item ${index === currentIndex ? 'active' : ''}`;
        button.setAttribute("aria-label", `${track.title || "Untitled"} — ${track.artist || "Unknown Artist"}`);
        button.setAttribute("aria-current", index === currentIndex ? "true" : "false");
        button.innerHTML = `<img loading="lazy" decoding="async" src="${esc(cover(track))}" alt=""><strong>${esc(track.title || "Untitled")}</strong>`;
        button.addEventListener('click', () => {
            currentIndex = index;
            select(true);
        });
        wheel.appendChild(button);
    });
    const active = wheel.querySelector('.song-item.active');
    if (active) wheel.scrollLeft = active.offsetLeft - (wheel.clientWidth - active.offsetWidth) / 2;
}

function move(direction, auto = true) {
    if (!playlist.length) return;
    currentIndex = shuffle
        ? Math.floor(Math.random() * playlist.length)
        : (currentIndex + direction + playlist.length) % playlist.length;
    select(auto);
}

selector.addEventListener('wheel', event => {
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        wheel.scrollLeft += event.deltaY;
    }
}, { passive: false });

$('play-pause-btn').addEventListener('click', async () => {
    if (!playlist.length) {
        if (!authUser) $('auth-dialog').showModal();
        else $('upload-dialog').showModal();
        return;
    }
    // Playback starts through the native media element; AudioAnalyzer wakes
    // from the play event without blocking the click handler.
    await player.togglePlay();
});

$('next-btn').addEventListener('click', () => move(1, true));
$('prev-btn').addEventListener('click', () => move(-1, true));

// Connect browser lock-screen / headset track controls to the same player controls.
player.onBeforePlay = async () => {
    // Build the Web Audio graph before the native media element starts.
    // This guarantees the EQ filters are actually in the audible signal path,
    // including play/pause and lock-screen/headset playback controls.
    if (!analyzer.isInitialized) analyzer.init();
    eq.forEach((input, index) => analyzer.setBand(index, input.value));
    await analyzer.resume();
};

player.onNextTrack = () => move(1, true);
player.onPreviousTrack = () => move(-1, true);

function registerMediaSessionTrackControls() {
    if (!('mediaSession' in navigator)) return;
    const register = (name, handler) => {
        try { navigator.mediaSession.setActionHandler(name, handler); } catch (_) {}
    };

    register('nexttrack', () => {
        console.log('[Frequency] nexttrack received');
        move(1, true);
    });
    register('previoustrack', () => {
        console.log('[Frequency] previoustrack received');
        move(-1, true);
    });
    register('seekbackward', null);
    register('seekforward', null);
}

registerMediaSessionTrackControls();
player.audio.addEventListener('play', registerMediaSessionTrackControls);
player.audio.addEventListener('loadedmetadata', registerMediaSessionTrackControls);
$('shuffle-btn').addEventListener('click', () => {
    shuffle = !shuffle;
    $('shuffle-btn').classList.toggle('active', shuffle);
    toast(shuffle ? 'SHUFFLE ACTIVE' : 'SHUFFLE OFF');
});

$('repeat-btn').addEventListener('click', () => {
    player.audio.loop = !player.audio.loop;
    $('repeat-btn').classList.toggle('active', player.audio.loop);
    $('repeat-btn').setAttribute('aria-pressed', String(player.audio.loop));
    toast(player.audio.loop ? 'REPEAT ACTIVE' : 'REPEAT OFF');
});
player.onEnded = () => move(1, true);
player.onPlayStateChange = playing => {
    $('play-icon').textContent = playing ? 'Ⅱ' : '▶';
    $('player-status-label').textContent = playing ? 'SIGNAL ACTIVE' : 'PAUSED';
    $('player-status-label').previousElementSibling?.classList.toggle('live', playing);
};
player.onTimeUpdate = (time, duration) => {
    $('current-time').textContent = fmt(time);
    $('total-time').textContent = fmt(duration);
    $('wave-progress').style.left = `${duration ? (time / duration) * 100 : 0}%`;
};
player.audio.addEventListener('error', () => {
    $('player-status-label').textContent = 'SIGNAL ERROR';
    toast('This signal could not be played.');
});

$('waveform-container').addEventListener('click', event => {
    if (!player.duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    player.seek((event.clientX - rect.left) / rect.width * player.duration);
});

let indexSelection = -1;
function renderList() {
    const search = $('index-search');
    const list = $('list-container');
    const preview = $('index-preview');
    if (!search || !preview) return;
    if (!playlist[indexSelection]) indexSelection = playlist[currentIndex] ? currentIndex : 0;
    function showPreview() {
        const track = playlist[indexSelection];
        preview.innerHTML = track ? `<img class="index-cover" src="${esc(cover(track))}" alt="Selected album artwork"><div class="index-details"><span class="micro-label">SELECTED SIGNAL</span><h3>${esc(track.title || 'Untitled')}</h3><p>${esc(track.artist || 'Unknown Artist')}</p><small>${esc(track.album || 'VAULT SIGNAL')}</small></div><button id="index-play" type="button">▶ PLAY SIGNAL</button>` : '<p>No signal selected.</p>';
        preview.querySelector('#index-play')?.addEventListener('click', () => {
            if (!playlist[indexSelection]) return;
            currentIndex = indexSelection;
            select(true);
            room('collection');
        });
    }
    function draw() {
        const q = search.value.trim().toLowerCase();
        const matches = playlist.map((track,index)=>({track,index})).filter(({track})=>[track.title,track.artist,track.album].some(v=>String(v||'').toLowerCase().includes(q)));
        $('list-count').textContent = q ? `${matches.length} / ${playlist.length} SIGNALS` : `${playlist.length} SIGNALS`;
        list.innerHTML = matches.length ? matches.map(({track,index})=>`<button type="button" class="list-row ${index===currentIndex?'current':''} ${index===indexSelection?'index-selected':''}" data-i="${index}" aria-pressed="${index===indexSelection}"><img src="${esc(cover(track))}" alt=""><div><strong>${esc(track.title||'Untitled')}</strong><small>${esc(track.artist||'Unknown Artist')}</small></div><em>${index===currentIndex?'ACTIVE':''}</em></button>`).join('') : '<div class="profile-status">No matching signals.</div>';
    }
    search.oninput = draw;
    list.onclick = event => {
        const row = event.target.closest('.list-row');
        if (!row) return;
        indexSelection = Number(row.dataset.i);
        list.querySelectorAll('.list-row').forEach(el=>{const selected=Number(el.dataset.i)===indexSelection;el.classList.toggle('index-selected',selected);el.setAttribute('aria-pressed',String(selected));});
        showPreview();
        $('index-preview-toggle').open = true;
    };
    draw();
    showPreview();
}

function eqDraw() {
    const values = eq.map(input => Number(input.value));
    eq.forEach(input => { input.parentElement.style.setProperty('--gain', ((Number(input.value)+12)/24*100)+'%'); input.setAttribute('aria-valuetext', input.value+' dB'); });
    if (analyzer.isInitialized) values.forEach((value, index) => analyzer.setBand(index, value));
    $('eq-status').textContent = values.every(value => value === 0)
        ? 'FLAT'
        : `${values.filter(value => value !== 0).length} BANDS ACTIVE`;
}

const calibrationPresets = {flat:[0,0,0,0,0,0,0,0,0],bass:[6,6,4,2,0,0,0,0,0],'bass-reducer':[-6,-5,-4,-2,0,0,0,0,0],rock:[4,3,1,-2,-1,2,3,4,3],hard:[5,4,2,-2,-2,2,4,5,4],hiphop:[6,5,3,0,-1,0,2,3,2],edm:[5,4,1,-2,0,2,3,4,5],pop:[-1,0,2,3,3,2,1,0,-1],vocal:[-3,-2,-1,1,3,4,3,1,0]};
$('eq-preset').addEventListener('change',()=>{const values=calibrationPresets[$('eq-preset').value];if(values){eq.forEach((input,i)=>input.value=values[i]);eqDraw();}});
eq.forEach(input => input.addEventListener('input', () => {$('eq-preset').value='custom';eqDraw();}));
$('eq-reset').addEventListener('click', () => {
    $('eq-preset').value='flat';
    eq.forEach(input => input.value = 0);
    analyzer.reset();
    eqDraw();
});
eqDraw();

let waveformCanvasWidth = 0;
let waveformCanvasHeight = 0;
let waveformCanvasRatio = 1;
let waveformLastDraw = 0;
const waveformFrameInterval = 1000 / 30;

function drawWaveform(timestamp = 0) {
    const collectionActive = $('room-collection')?.classList.contains('active-room');
    if (!collectionActive || document.hidden) {
        setTimeout(() => requestAnimationFrame(drawWaveform), 250);
        return;
    }

    if (timestamp - waveformLastDraw < waveformFrameInterval) {
        requestAnimationFrame(drawWaveform);
        return;
    }
    waveformLastDraw = timestamp;

    const canvas = $('waveform-canvas');
    const context = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));

    // Resizing a canvas every frame forces the browser to recreate its backing
    // store. Only resize when the viewport actually changed.
    if (width !== waveformCanvasWidth || height !== waveformCanvasHeight || ratio !== waveformCanvasRatio) {
        waveformCanvasWidth = width;
        waveformCanvasHeight = height;
        waveformCanvasRatio = ratio;
        canvas.width = Math.max(1, Math.floor(width * ratio));
        canvas.height = Math.max(1, Math.floor(height * ratio));
        canvas.style.width = width + 'px';
        canvas.style.height = height + 'px';
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    context.clearRect(0, 0, width, height);

    const data = analyzer.isInitialized ? analyzer.getWaveformData() : null;
    const room = $('room-collection');
    const scene = $('immersion-scene');
    const art = $('current-album-art');
    if (scene && art && scene.dataset.cover !== art.src) {
        scene.dataset.cover = art.src;
        scene.querySelector('img').src = art.src;
    }
    const bars = room.querySelectorAll('.immersion-wave i');
    let energy = 0;
    const playing = !player.audio.paused && !player.audio.ended;
    if (playing && data?.length) {
        for (let i = 0; i < data.length; i += 4) energy += Math.abs(data[i] - 128) / 128;
        energy /= Math.ceil(data.length / 4);
    }
    room.style.setProperty('--immersion-energy', Math.min(1, energy * 4).toFixed(3));
    bars.forEach((bar, i) => {
        let peak = 0;
        if (playing && data?.length) {
            const band = i % 24;
            const start = Math.floor(band * data.length / 24);
            const end = Math.floor((band + 1) * data.length / 24);
            for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(data[j] - 128) / 128);
        }
        bar.style.transform = 'scaleY(' + Math.min(1, .035 + peak * 1.7) + ')';
    });
    if (data?.length) {
        context.beginPath();
        const step = width > 600 ? 2 : 1;
        for (let pixel = 0; pixel < width; pixel += step) {
            const index = Math.floor(pixel / width * data.length);
            const value = (data[index] - 128) / 128;
            const y = height / 2 + value * height * 0.38;
            pixel ? context.lineTo(pixel, y) : context.moveTo(pixel, y);
        }
        context.strokeStyle = 'rgba(255,255,255,.72)';
        context.stroke();
    }

    requestAnimationFrame(drawWaveform);
}

drawWaveform();

const uploadQueue = [];

function resetUploadQueue() {
    uploadQueue.forEach(item => { URL.revokeObjectURL(item.objectUrl); if (item.coverUrl) URL.revokeObjectURL(item.coverUrl); });
    uploadQueue.length = 0;
    renderUploadQueue();
    $('upload-progress').textContent = '';
    $('submit-upload').disabled = true;
    $('audio-files').value = '';
}

function formatFileSize(bytes) {
    if (!bytes) return '0 KB';
    const units = ['B', 'KB', 'MB', 'GB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return (bytes / Math.pow(1024, index)).toFixed(index ? 1 : 0) + ' ' + units[index];
}

function createUploadItem(file) {
    return { id: crypto.randomUUID(), audioFile: file, title: file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim(), artist: '', album: '', genre: '', coverFile: null, coverUrl: '', objectUrl: URL.createObjectURL(file) };
}

function renderUploadQueue() {
    const queue = $('upload-queue');
    $('upload-count').textContent = uploadQueue.length + ' SIGNAL' + (uploadQueue.length === 1 ? '' : 'S');
    $('submit-upload').disabled = !uploadQueue.length;
    queue.innerHTML = uploadQueue.length ? uploadQueue.map(item => {
        return '<article class="upload-item" data-upload-id="' + item.id + '">' +
            '<div class="upload-art-wrap"><img class="upload-art" src="' + esc(item.coverUrl || 'assets/default-art.jpg') + '" alt=""><label class="cover-change" title="Change cover"><span>ART</span><input class="cover-input" type="file" accept="image/*" data-upload-id="' + item.id + '"></label></div>' +
            '<div class="upload-file-meta"><strong>' + esc(item.audioFile.name) + '</strong><small>' + formatFileSize(item.audioFile.size) + '</small></div>' +
            '<div class="upload-fields">' +
                '<label>TITLE<input data-field="title" data-upload-id="' + item.id + '" value="' + esc(item.title) + '" required></label>' +
                '<label>ARTIST<input data-field="artist" data-upload-id="' + item.id + '" value="' + esc(item.artist) + '" placeholder="Artist" required></label>' +
                '<label>ALBUM<input data-field="album" data-upload-id="' + item.id + '" value="' + esc(item.album) + '" placeholder="Album"></label>' +
                '<label>GENRE<input data-field="genre" data-upload-id="' + item.id + '" value="' + esc(item.genre) + '" placeholder="Genre"></label>' +
            '</div><button type="button" class="upload-remove" data-remove-upload="' + item.id + '" aria-label="Remove signal">×</button></article>';
    }).join('') : '<div class="upload-empty">Your upload queue is empty.</div>';

    queue.querySelectorAll('[data-field]').forEach(input => input.addEventListener('input', event => {
        const item = uploadQueue.find(entry => entry.id === event.currentTarget.dataset.uploadId);
        if (item) item[event.currentTarget.dataset.field] = event.currentTarget.value;
    }));
    queue.querySelectorAll('.cover-input').forEach(input => input.addEventListener('change', event => {
        const item = uploadQueue.find(entry => entry.id === event.currentTarget.dataset.uploadId);
        const file = event.currentTarget.files?.[0];
        if (!item || !file) return;
        if (item.coverUrl) URL.revokeObjectURL(item.coverUrl);
        item.coverFile = file; item.coverUrl = URL.createObjectURL(file); renderUploadQueue();
    }));
    queue.querySelectorAll('[data-remove-upload]').forEach(button => button.addEventListener('click', () => {
        const index = uploadQueue.findIndex(item => item.id === button.dataset.removeUpload);
        if (index === -1) return;
        const removed = uploadQueue.splice(index, 1)[0];
        URL.revokeObjectURL(removed.objectUrl); if (removed.coverUrl) URL.revokeObjectURL(removed.coverUrl);
        renderUploadQueue();
    }));
}

function addAudioFiles(files) {
    const audioExtensions = /\.(mp3|m4a|aac|wav|flac|ogg|oga|aiff|aif)$/i;
    [...files].filter(file => file.type.startsWith('audio/') || audioExtensions.test(file.name)).forEach(file => {
        const duplicate = uploadQueue.some(item => item.audioFile.name === file.name && item.audioFile.size === file.size && item.audioFile.lastModified === file.lastModified);
        if (!duplicate) uploadQueue.push(createUploadItem(file));
    });
    renderUploadQueue();
}

const audioDropZone = $('audio-drop-zone');
const audioFiles = $('audio-files');
audioDropZone.addEventListener('dragover', event => { event.preventDefault(); audioDropZone.classList.add('dragging'); });
audioDropZone.addEventListener('dragleave', event => { if (!audioDropZone.contains(event.relatedTarget)) audioDropZone.classList.remove('dragging'); });
audioDropZone.addEventListener('drop', event => { event.preventDefault(); audioDropZone.classList.remove('dragging'); addAudioFiles(event.dataTransfer.files); });
audioFiles.addEventListener('change', event => addAudioFiles(event.currentTarget.files));

$('upload-button').addEventListener('click', () => {
    if (!authUser) return;
    resetUploadQueue();
});

$('upload-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!authUser || !supabase || !uploadQueue.length) return;
    const invalid = uploadQueue.find(item => !item.title.trim() || !item.artist.trim());
    if (invalid) {
        $('upload-progress').textContent = 'Every signal needs a title and artist.';
        document.querySelector('[data-upload-id="' + invalid.id + '"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
    }
    $('submit-upload').disabled = true;
    const total = uploadQueue.length;
    try {
        for (let index = 0; index < total; index += 1) {
            const item = uploadQueue[index];
            $('upload-progress').textContent = 'UPLOADING ' + (index + 1) + ' / ' + total + ' — ' + item.title;
            const base = authUser.id + '/' + crypto.randomUUID();
            const audioPath = base + '-' + item.audioFile.name.replace(/[^a-z0-9._-]/gi, '_');
            let result = await supabase.storage.from('audio').upload(audioPath, item.audioFile, { contentType: item.audioFile.type || 'audio/mpeg', upsert: false });
            if (result.error) throw result.error;
            let coverPath = null;
            if (item.coverFile?.size) {
                coverPath = base + '-' + item.coverFile.name.replace(/[^a-z0-9._-]/gi, '_');
                result = await supabase.storage.from('covers').upload(coverPath, item.coverFile, { contentType: item.coverFile.type || 'image/jpeg', upsert: false });
                if (result.error) throw result.error;
            }
            const { error } = await supabase.from('tracks').insert({ user_id: authUser.id, title: item.title.trim(), artist: item.artist.trim(), album: item.album.trim() || null, genre: item.genre.trim() || null, audio_path: audioPath, cover_path: coverPath });
            if (error) throw error;
        }
        $('upload-dialog').close();
        uploadQueue.forEach(item => { URL.revokeObjectURL(item.objectUrl); if (item.coverUrl) URL.revokeObjectURL(item.coverUrl); });
        uploadQueue.length = 0; renderUploadQueue(); $('upload-progress').textContent = '';
        await load();
        toast(total + ' ' + (total === 1 ? 'signal' : 'signals') + ' added to the vault.');
    } catch (error) {
        console.error('Signal upload failed:', error);
        $('upload-progress').textContent = error.message || 'Upload failed. The remaining signals are still in the queue.';
        renderUploadQueue();
    } finally {
        $('submit-upload').disabled = !uploadQueue.length;
    }
});

renderUploadQueue();

supabase?.auth.onAuthStateChange((_event, sessionData) => {
    authUser = sessionData?.user || null;
    profile();
    startIncomingTransmissionPolling();
});

session().then(async () => {
    await load();
    startIncomingTransmissionPolling();
});
