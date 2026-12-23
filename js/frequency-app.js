import { animateSignal, armSound } from './transmission-fx.js?v=1';
import { AudioPlayer } from './audioPlayer.js?v=49';
import { AudioAnalyzer } from './eq.js?v=51';
import { supabase } from './supabaseClient.js';
import { createMediaStorage } from './media-storage.js?v=1';
const mediaStorage = createMediaStorage(supabase);

const player = new AudioPlayer();
import {installOverseer} from './overseer.js?v=1';
const fault = detail => window.dispatchEvent(new CustomEvent('frequency-fault',{detail}));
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
let signedUrlOwner = null;
let vaultEpoch = 0;

function resetVaultCache(userId) {
    if (signedUrlOwner === userId) return;
    signedUrlOwner = userId;
    vaultEpoch++;
    selectionToken++;
    signedUrlCache.clear();
    signedUrlPending.clear();
}

async function signedUrl(bucket, path) {
    if (!supabase || !path || !authUser) return '';
    resetVaultCache(authUser.id);
    const epoch = vaultEpoch;

    const key = bucket + ':' + path;
    const cached = signedUrlCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.url;

    const pending = signedUrlPending.get(key);
    if (pending) return pending;

    const request = mediaStorage.from(bucket).createSignedUrl(path, 3600)
        .then(({ data, error }) => {
            if (epoch !== vaultEpoch) return '';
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
        .finally(() => { if (signedUrlPending.get(key) === request) signedUrlPending.delete(key); });

    signedUrlPending.set(key, request);
    return request;
}

async function hydrateCovers(tracks) {
    const hydrated = [], epoch = vaultEpoch;
    for (let i = 0; i < tracks.length && epoch === vaultEpoch; i += 8) {
        const batch=tracks.slice(i,i+8), paths=[...new Set(batch.map(t=>t.cover_path).filter(Boolean))];
        const missing=paths.filter(p=>!(signedUrlCache.get('covers:'+p)?.expiresAt>Date.now()));
        if(missing.length){
            try {
                const {data,error}=await mediaStorage.from('covers').createSignedUrls(missing,3600);
                if(epoch!==vaultEpoch)return [];
                if(!error&&Array.isArray(data))for(const item of data){
                    if(missing.includes(item.path)&&item.signedUrl)signedUrlCache.set('covers:'+item.path,{url:item.signedUrl,expiresAt:Date.now()+50*60*1000});
                }
            }catch{ /* Missing artwork uses the existing logo fallback. */ }
        }
        if(epoch!==vaultEpoch)return [];
        for(const track of batch)hydrated.push({...track,_coverUrl:signedUrlCache.get('covers:'+track.cover_path)?.url||'assets/logo.png'});
    }
    return hydrated;
}

const cover = track => track?._coverUrl || 'assets/logo.png';


function toast(message) {
    const element = $('toast');
    element.textContent = message;
    element.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => element.classList.remove('show'), 2500);
}

let roomTransitionBusy = false;

function activateRoom(name) {
    rooms.forEach(key => $(`room-${key}`)?.classList.toggle('active-room', key === name));
    nav.forEach(button => button.classList.toggle('active', button.dataset.tab === name));
    if (name === 'list') renderList();
}

async function room(name) {
    if (!rooms.includes(name) || roomTransitionBusy || $(`room-${name}`)?.classList.contains('active-room')) return;
    const shade = $('room-transition');
    if (!shade?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        activateRoom(name);
        return;
    }

    // Extinguish the room from the ceiling down. Swap only behind solid black.
    roomTransitionBusy = true;
    const animations = [];
    let switched = false;
    function swap() {
        if (switched) return;
        switched = true;
        activateRoom(name);
    }
    try {
        const timing = {duration:750, fill:'both'};
        const glow = $('room-afterglow');
        const falloff = $('room-falloff');
        shade.classList.add('lights-out');
        animations.push(shade.animate([
            {opacity:0, easing:'ease-in'},
            {opacity:1, offset:300/750},
            {opacity:1, offset:400/750, easing:'ease-out'},
            {opacity:0}
        ],timing));
        animations.push(falloff.animate([
            {transform:'translateY(-100%)',easing:'ease-in-out'},
            {transform:'translateY(0)',offset:300/750},
            {transform:'translateY(0)',offset:400/750,easing:'ease-in-out'},
            {transform:'translateY(-100%)'}
        ],timing));
        animations.push(glow.animate([
            {opacity:0},{opacity:.68,offset:.28},
            {opacity:0,offset:.5},{opacity:.48,offset:.74},{opacity:0}
        ],timing));
        const blackout = shade.animate([{visibility:'visible'},{visibility:'visible'}],350);
        animations.push(blackout);
        await blackout.finished;
        swap();
        await animations[0].finished;
    } catch {
        swap();
    } finally {
        animations.forEach(animation => animation.cancel());
        shade.classList.remove('lights-out');
        roomTransitionBusy = false;
    }
}

nav.forEach(button => button.addEventListener('click', event => {
    event.preventDefault();
    room(button.dataset.tab);
}));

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

let profileRequest = 0;
async function profile() {
    const request = ++profileRequest;
    const user = authUser;
    const membership = $('membership');
    const number = $('vault-number');
    const since = $('member-since');
    membership.hidden = !user;
    number.hidden = true;
    number.textContent = '';
    since.textContent = '';
    profileUsername = '';
    $('profile-title').textContent = user ? 'MY VAULT' : 'PRIVATE SESSION';
    $('profile-status').textContent = user ? '' : 'Sign in to unlock your private vault and uploads.';
    $('auth-open').classList.toggle('hidden', !!authUser);
    $('sign-out').classList.toggle('hidden', !authUser);
    $('edit-username').classList.toggle('hidden', !user);
    if (!user) return;

    const joined = new Date(user.created_at);
    if (Number.isFinite(joined.getTime())) {
        since.textContent = 'Member since ' + joined.toLocaleDateString('en-US', {
            month:'short', day:'numeric', year:'numeric', timeZone:'UTC'
        });
    }
    // Only display a number issued by the database, never a username-based guess.
    async function loadVaultNumber() {
        const { data, error } = await supabase.rpc('frequency_my_vault_number');
        if (request !== profileRequest || error || !Number.isSafeInteger(data) || data < 1) return;
        number.textContent = 'Vault ' + String(data).padStart(3, '0');
        number.hidden = false;
    }
    loadVaultNumber().catch(error => console.warn('Vault number unavailable', error));
    const username = await getProfileUsername();
    if (request !== profileRequest) return;
    profileUsername = username;
    $('profile-title').textContent = username ? '@' + username : 'USERNAME NOT SET';
    $('profile-status').textContent = username ? '' : 'Choose a username to receive transmissions.';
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

    $('tx-lock').textContent = transmissionRecipientId ? 'LOCKED' : '';
}

$("transmission-track-art").onerror = function () { this.onerror = null; this.src = "assets/logo.png?v=62"; };
const txMessage = $('transmission-message');
const txSend = $('transmit-now-btn');
const txInbox = $('tx-inbox');
const txPanel = document.querySelector('.transmission-incoming-panel');
txMessage.addEventListener('input', () => {
    $('tx-count').textContent = txMessage.value.length + '/280';
});
txInbox.onclick = () => { txPanel.hidden = false; };
$('tx-close').onclick = () => { txPanel.hidden = true; };

function renderTransmissionTracks() {
    const list = $('transmission-track-list');
    if (!list) return;
    if (!playlist.length) {
        list.innerHTML = '<div class="transmission-track-empty">NO SIGNALS IN YOUR VAULT</div>';
        return;
    }

    list.innerHTML = playlist.map((track, index) =>
        '<button type="button" class="transmission-track-option ' + (transmissionTrack?.id === track.id ? 'selected' : '') + '" data-track-index="' + index + '">' +
        '<img src="' + esc(track._coverUrl || 'assets/logo.png?v=62') + '" alt="">' +
        '<span><strong>' + esc(track.title || 'Untitled') + '</strong><small>' + esc(track.artist || 'Unknown Artist') + '</small></span>' +
        '<em>' + (transmissionTrack?.id === track.id ? 'SELECTED' : 'SELECT') + '</em></button>'
    ).join('');

    list.querySelectorAll('.transmission-track-option').forEach(button => {
        button.addEventListener('click', () => {
            transmissionTrack = playlist[Number(button.dataset.trackIndex)] || null;
            $('transmission-track-title').textContent = transmissionTrack?.title || 'SELECT A SIGNAL';
            $('transmission-track-artist').textContent = transmissionTrack?.artist || 'NO MUSIC SELECTED';
            const art = $('transmission-track-art');
            if (art) art.src = transmissionTrack?._coverUrl || 'assets/logo.png?v=62';
            $('transmit-signal-btn').setAttribute('aria-label', 'Change signal: ' + transmissionTrack.title);
            renderTransmissionTracks();
            $('transmission-dialog').close();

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

    renderTransmissionTracks();
    $('transmission-dialog').showModal();
}

$('transmit-signal-btn').addEventListener('click', openTransmissionPicker);
$('transmission-form').addEventListener('submit', event => event.preventDefault());

txSend.addEventListener('click', async () => {
    if (transmissionSending) return;
    if (!authUser || !supabase) {
        $('auth-dialog').showModal();
        return;
    }
    if (!transmissionRecipientId) {
        toast('Select a username from the search results.');
        transmissionSearch.focus();
        return;
    }
    if (!transmissionTrack) return openTransmissionPicker();
    armSound();
    hideTransmissionResults();

    transmissionSending = true;
    const controls = [txSend, txMessage, transmissionSearch, $('transmit-signal-btn')];
    controls.forEach(el => el.disabled = true);
    txSend.textContent = 'CONNECTING…';
    try {
        const { error } = await supabase.from('transmissions').insert({
            sender_id: authUser.id,
            recipient_id: transmissionRecipientId,
            track_id: transmissionTrack.id,
            title: transmissionTrack.title || 'Untitled',
            artist: transmissionTrack.artist || 'Unknown Artist',
            album: transmissionTrack.album || null,
            audio_path: transmissionTrack.audio_path,
            cover_path: transmissionTrack.cover_path || null,
            message: txMessage.value.trim() || null
        });
        if (error) throw error;
        txMessage.value = '';
        txMessage.dispatchEvent(new Event('input'));
        txSend.textContent = 'TRANSMITTING';
        await animateSignal(false).catch(console.warn);
        txSend.textContent = 'SIGNAL SENT';

        await new Promise(resolve => setTimeout(resolve, 1100));
    } catch (error) {
        fault('Transmission');
        console.error('Transmission failed', error);
        toast('Could not send. Your message is still here.');
    } finally {
        controls.forEach(el => el.disabled = false);
        transmissionSending = false;
        txSend.textContent = 'TRANSMIT';
    }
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

    const rowToRemove = row || Array.from($('transmission-incoming-list').children)
        .find(el => el.dataset.transmissionId === String(item.id));
    rowToRemove?.remove();
    incomingTransmissionItems.delete(item.id);
    txInbox.textContent = 'INBOX · ' + incomingTransmissionItems.size;

    const container = $('transmission-incoming-list');
    const panel = document.querySelector('.transmission-incoming-panel');
    if (container && !container.querySelector('.transmission-incoming-item')) {
        container.innerHTML = '';
        txInbox.hidden = true;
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
        artwork: item.cover_path ? ((await signedUrl('covers', item.cover_path)) || 'assets/logo.png') : 'assets/logo.png'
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
    $('tx-alert-art').src = 'assets/logo.png?v=62';
    if (item.cover_path) signedUrl('covers', item.cover_path).then(url => {
        if (url && transmissionAlertItem === item) $('tx-alert-art').src = url;
    }).catch(() => {});
    $('tx-note').textContent = item.message || '';
    for (const [key, label] of [['play','PLAY'], ['accept','ACCEPT SIGNAL'], ['decline','DECLINE']]) {
        const button = $('transmission-alert-' + key);
        button.disabled = false;
        button.textContent = label;
    }
    if (!transmissionSending) await animateSignal(true).catch(console.warn);
    if (transmissionAlertItem === item) alert.hidden = false;
}

let incomingRequest = null, incomingRetryAt=0, incomingFailures=0;
async function loadIncomingTransmissions() {
    if(!authUser || Date.now()<incomingRetryAt)return;
    if(incomingRequest)return incomingRequest;
    const epoch=vaultEpoch;
    const task=loadIncomingTransmissionsCore().then(ok=>{if(vaultEpoch!==epoch)return;if(ok===false){incomingFailures=Math.min(6,incomingFailures+1);incomingRetryAt=Date.now()+Math.min(300000,5000*2**incomingFailures);}else{incomingFailures=0;incomingRetryAt=0;}}).catch(()=>{if(vaultEpoch===epoch){incomingFailures=Math.min(6,incomingFailures+1);incomingRetryAt=Date.now()+Math.min(300000,5000*2**incomingFailures);}}).finally(()=>{if(incomingRequest===task)incomingRequest=null;});
    incomingRequest=task; return task;
}
async function loadIncomingTransmissionsCore() {
    const container = $('transmission-incoming-list');
    const status = $('transmission-incoming-status');
    const panel = document.querySelector('.transmission-incoming-panel');
    if (!container || !supabase || !authUser) return;
    const account = authUser.id;

    const { data, error } = await supabase.from('transmissions')
        .select('id, sender_id, title, artist, album, audio_path, cover_path, message, created_at, read_at')
        .eq('recipient_id', authUser.id)
        .is('read_at', null)
        .order('created_at', { ascending: false })
        .limit(20);

    if (authUser?.id !== account) return;
    if (error) {
        console.warn('Incoming transmissions failed:', error);
        txInbox.hidden = true;
        panel?.classList.remove('has-signal');
        if (panel) panel.hidden = true;
        return false;
    }

    if (!data?.length) {
        incomingTransmissionItems.clear();
        closeTransmissionAlert();
        txInbox.hidden = true;
        panel?.classList.remove('has-signal');
        if (panel) panel.hidden = true;
        container.innerHTML = '';
        if (status) status.textContent = 'RECEIVER STANDBY';
        return;
    }

    const ids = [...new Set(data.map(item => item.sender_id).filter(Boolean))];
    const result = ids.length ? await supabase.from('profiles').select('id, username').in('id', ids) : { data: [] };
    if (authUser?.id !== account) return;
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

    if (authUser?.id !== account) return;
    if (status) status.textContent = data.length + ' INCOMING SIGNAL' + (data.length === 1 ? '' : 'S');
    panel?.classList.add('has-signal');
    txInbox.hidden = false;
    txInbox.textContent = 'INBOX · ' + data.length;

    container.innerHTML = data.map(item => {
        const sender = names[item.sender_id] || 'UNKNOWN STATION';
        return '<article class="transmission-incoming-item unread" data-transmission-id="' + esc(item.id) + '">' +
            '<div class="transmission-incoming-art"><img src="' + esc(artUrls[item.id] || 'assets/logo.png') + '" alt=""></div>' +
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
            const button = event.currentTarget;
            const ok = await playReceivedTransmission(item);
            button.disabled = false;
            button.textContent = ok ? 'PLAY' : 'RETRY';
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
    incomingRequest=null;incomingRetryAt=0;incomingFailures=0;
    txInbox.hidden = txPanel.hidden = true;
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

    if (document.activeElement !== transmissionSearch || transmissionRecipientId || term !== transmissionSearch.value.trim().replace(/^@+/, '').toLowerCase()) return;
    if (error) {
        console.warn('Transmission user search failed:', error);
        showTransmissionResults([]);
        return;
    }

    showTransmissionResults(data || []);
}

transmissionSearch.addEventListener('input', () => {
    transmissionRecipientId = transmissionRecipientUsername = '';
    syncTransmissionDestination();
    hideTransmissionResults();
    clearTimeout(transmissionSearchTimer);
    transmissionSearchTimer = window.setTimeout(searchTransmissionUsers, 180);
});

transmissionSearch.addEventListener('focus', () => {
    armSound();
    if (transmissionRecipientId) transmissionSearch.select();
    else if (transmissionSearch.value.trim()) searchTransmissionUsers();
});

document.addEventListener('click', event => {
    if (!transmissionSearch.closest('.transmission-search-block')?.contains(event.target)) hideTransmissionResults();
});

$('transmission-alert-play')?.addEventListener('click', async event => {
    if (!transmissionAlertItem) return;
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = 'PLAYING...';
    const button = event.currentTarget;
    const ok = await playReceivedTransmission(transmissionAlertItem);
    button.disabled = false;
    button.textContent = ok ? 'PLAY' : 'RETRY';
});

$('transmission-alert-accept')?.addEventListener('click', async event => {
    if (!transmissionAlertItem) return;
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = 'ACCEPTING...';
    const button = event.currentTarget;
    const ok = await handleIncomingTransmission(transmissionAlertItem, 'accept', null);
    if (!ok) {
        button.disabled = false;
        button.textContent = 'ACCEPT SIGNAL';
    } else closeTransmissionAlert();
});

$('transmission-alert-decline')?.addEventListener('click', async event => {
    if (!transmissionAlertItem) return;
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = 'DECLINING...';
    const button = event.currentTarget;
    const ok = await handleIncomingTransmission(transmissionAlertItem, 'decline', null);
    if (!ok) {
        button.disabled = false;
        button.textContent = 'DECLINE';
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
    resetVaultCache(null);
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
        $('auth-message').textContent = /exceed.*quota|service.*restricted/i.test(error.message||'') || error.status===402 ? 'Cloud service is temporarily restricted. Your saved Offline Vault copies are available separately.' : error.message;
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
        $('auth-message').textContent = /exceed.*quota|service.*restricted/i.test(error.message||'') || error.status===402 ? 'Cloud service is temporarily restricted. Your saved Offline Vault copies are available separately.' : error.message;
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

async function load() {
    if (!supabase || !authUser) {
        renderEmpty();
        return;
    }

    resetVaultCache(authUser.id);
    const epoch = vaultEpoch;
    const { data, error } = await supabase
        .from('tracks')
        .select('*')
        .order('created_at', { ascending: true });

    if (epoch !== vaultEpoch) return;
    if (error) {
        renderEmpty();
        fault('Library');
        toast('Could not read the vault.');
        console.error('Vault load failed:', error);
        return;
    }

    // Make the music list usable immediately. Cover art and receiver polling
    // are secondary work and must not block the first playable signal.
    playlist = (data || []).map(track => ({ ...track, _coverUrl: 'assets/logo.png' }));
    currentIndex = Math.min(currentIndex, Math.max(0, playlist.length - 1));

    if (playlist.length) {
        await select(false);
    } else {
        renderEmpty();
    }

    // Finish non-critical work after the player is ready.
    hydrateCovers(data || []).then(hydrated => {
        if (epoch !== vaultEpoch) return;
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

// Offline save requires explicit action and a pre-existing separate local vault.
let offlineSelection = null, offlineController = null;
const offlineDialog = $('offline-save-dialog');
$('offline-save-open').addEventListener('click', () => {
    if (!authUser || !playlist[currentIndex]) { toast('Select a signal while signed in first.'); return; }
    offlineSelection = { track: playlist[currentIndex], uid: authUser.id, epoch: vaultEpoch };
    $('offline-save-track').textContent = offlineSelection.track.title || 'Selected signal';
    $('offline-save-status').textContent = '';
    $('offline-save-pass').value = '';
    offlineDialog.showModal();
});
offlineDialog.addEventListener('close', () => {
    offlineController?.abort(); $('offline-save-pass').value = ''; offlineSelection = null;
});
$('offline-save-form').addEventListener('submit', async event => {
    event.preventDefault();
    const selected = offlineSelection;
    if (!selected || offlineController) return;
    const controller = new AbortController(); offlineController = controller;
    const isCurrent = () => authUser?.id === selected.uid && vaultEpoch === selected.epoch && !controller.signal.aborted;
    const passphrase = $('offline-save-pass').value; $('offline-save-pass').value = '';
    $('offline-save-submit').disabled = true; $('offline-save-status').textContent = 'Preparing local copy…';
    try {
        const {saveOffline} = await import('./save-offline.js?v=1');
        await saveOffline({track:selected.track,passphrase,getSignedUrl:signedUrl,isCurrent,signal:controller.signal});
        if(isCurrent() && offlineDialog.open) $('offline-save-status').textContent = 'Saved to Offline Vault.';
    } catch(error) {
        if(offlineDialog.open) $('offline-save-status').textContent = error.message || 'Could not save a local copy.';
    } finally {offlineController=null; $('offline-save-submit').disabled=false;}
});

$('open-share').addEventListener('click', async () => {
    const track = playlist[currentIndex];
    if (!track) return;
    try {
        const { previewCard } = await import('./share-card.js?v=4');
        if (authUser && track === playlist[currentIndex]) previewCard(track, signedUrl, () => player.pause());
    } catch {
        fault('Share');
        toast('Could not load Share. Please try again.');
    }
});

function renderEmpty() {
    $('open-share').hidden = true;
    if ($('share-dialog').open) $('share-dialog').close();
    playlist = [];
    currentIndex = 0;
    $('current-album-art').src = 'assets/logo.png';
    $('player-thumb').src = 'assets/logo.png';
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

    $('open-share').hidden = false;
    const token = ++selectionToken;
    const art = cover(track);
    $('current-album-art').src = art;
    $('player-thumb').src = art;
    $('hero-title').textContent = track.title || 'UNTITLED';
    $('hero-artist').textContent = track.artist || 'UNKNOWN ARTIST';
    $('player-title').textContent = track.title || 'UNTITLED';
    $('player-artist').textContent = track.artist || 'UNKNOWN ARTIST';
    $('player-status-label').textContent = 'LOADING';

    // A ready URL lets play() run synchronously inside the tap on Safari.
    const cached = signedUrlCache.get('audio:' + track.audio_path);
    const audioUrl = cached?.expiresAt > Date.now()
        ? cached.url : await signedUrl('audio', track.audio_path);
    if (token !== selectionToken) return;

    if (!audioUrl) {
        $('player-status-label').textContent = 'SIGNAL UNAVAILABLE';
        fault('Playback');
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

const tapToPlay = matchMedia('(max-width:900px) and (pointer:coarse), (max-height:500px) and (pointer:coarse)');
let visibleIndexRows;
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
        // Prepare only visible rows. This signs links without downloading songs.
        visibleIndexRows?.disconnect();
        if (tapToPlay.matches && window.IntersectionObserver) {
            visibleIndexRows = new IntersectionObserver(entries => {
                for (const entry of entries) {
                    if (!entry.isIntersecting || !entry.target.isConnected) continue;
                    const track = playlist[Number(entry.target.dataset.i)];
                    if (track) signedUrl('audio',track.audio_path).catch(()=>{});
                    visibleIndexRows.unobserve(entry.target);
                }
            }, {root:list});
            list.querySelectorAll('.list-row').forEach(row=>visibleIndexRows.observe(row));
        }
    }
    search.oninput = draw;
    list.onclick = event => {
        const row = event.target.closest('.list-row');
        if (!row) return;
        indexSelection = Number(row.dataset.i);
        if (tapToPlay.matches && playlist[indexSelection]) {
            currentIndex = indexSelection;
            analyzer.resume();
            select(true);
            room('collection');
            return;
        }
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
            '<div class="upload-art-wrap"><img class="upload-art" src="' + esc(item.coverUrl || 'assets/logo.png') + '" alt=""><label class="cover-change" title="Change cover"><span>ART</span><input class="cover-input" type="file" accept="image/*" data-upload-id="' + item.id + '"></label></div>' +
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
            let result = await mediaStorage.from('audio').upload(audioPath, item.audioFile, { contentType: item.audioFile.type || 'audio/mpeg', upsert: false });
            if (result.error) throw result.error;
            let coverPath = null;
            if (item.coverFile?.size) {
                coverPath = base + '-' + item.coverFile.name.replace(/[^a-z0-9._-]/gi, '_');
                result = await mediaStorage.from('covers').upload(coverPath, item.coverFile, { contentType: item.coverFile.type || 'image/jpeg', upsert: false });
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
        fault('Upload');
        console.error('Signal upload failed:', error);
        $('upload-progress').textContent = error.message || 'Upload failed. The remaining signals are still in the queue.';
        renderUploadQueue();
    } finally {
        $('submit-upload').disabled = !uploadQueue.length;
    }
});

renderUploadQueue();

installOverseer(supabase,player);
supabase?.auth.onAuthStateChange((_event, sessionData) => {
    const previous = authUser?.id || null;
    authUser = sessionData?.user || null;
    if(previous && previous !== authUser?.id) { offlineController?.abort(); if(offlineDialog.open) offlineDialog.close(); }
    resetVaultCache(authUser?.id || null);
    if (previous && previous !== authUser?.id) {
        player.pause();
        player.audio.removeAttribute('src');
        player.audio.load();
        renderEmpty();
    }
    profile();
    startIncomingTransmissionPolling();
});

session().then(async () => {
    await load();
    startIncomingTransmissionPolling();
});

