export class AudioPlayer {
    constructor() {
        this.audio = new Audio();
        this.audio.id = 'frequency-audio';
        // Prefer eager buffering for the music player so a selected signal can
        // begin playback as soon as the signed URL is ready.
        this.audio.preload = 'auto';
        this.audio.crossOrigin = 'anonymous';
        this.audio.playsInline = true;
        this.audio.volume = 1;
        this.audio.defaultPlaybackRate = 1;
        this.audio.playbackRate = 1;
        this.audio.addEventListener('ratechange', () => {
            if (this.audio.playbackRate !== 1) this.audio.playbackRate = 1;
        });
        this.isPlaying = false;
        this.currentTime = 0;
        this.duration = 0;
        this.onTimeUpdate = null;
        this.onEnded = null;
        this.onPlayStateChange = null;
        this.onBeforePlay = null;
        window.frequencyAudio = this.audio;
        this.configureAudioSession();
        this.audio.addEventListener('timeupdate', () => {
            this.currentTime = this.audio.currentTime || 0;
            if (this.onTimeUpdate) this.onTimeUpdate(this.currentTime, this.duration);
        });
        this.audio.addEventListener('loadedmetadata', () => {
            this.duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
            if (this.onTimeUpdate) this.onTimeUpdate(this.currentTime, this.duration);
        });
        this.audio.addEventListener('durationchange', () => {
            this.duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
        });
        this.audio.addEventListener('play', () => {
            this.setPlaying(true);
            this.updateMediaSessionPlaybackState();
        });
        this.audio.addEventListener('pause', () => {
            this.setPlaying(false);
            this.updateMediaSessionPlaybackState();
        });
        this.audio.addEventListener('ended', () => {
            this.setPlaying(false);
            this.updateMediaSessionPlaybackState();
            if (this.onEnded) this.onEnded();
        });
        this.audio.addEventListener('error', () => {
            console.warn('Audio element error:', this.audio.error);
        });
        this.setupMediaSession();
    }

    configureAudioSession() {
        if (!('audioSession' in navigator)) return;
        try { navigator.audioSession.type = 'playback'; }
        catch (error) { console.warn('Frequency audio session could not be configured:', error); }
    }

    setupMediaSession() {
        if (!('mediaSession' in navigator)) return;

        const action = (name, handler) => {
            try { navigator.mediaSession.setActionHandler(name, handler); } catch (_) {}
        };

        action('play', () => this.play());
        action('pause', () => this.pause());
        action('previoustrack', () => this.onPreviousTrack?.());
        action('nexttrack', () => this.onNextTrack?.());

        // Explicitly remove seek commands. Some iOS versions expose the
        // default 10-second controls when these actions are merely absent.
        action('seekbackward', null);
        action('seekforward', null);
    }

    updateMediaSessionPlaybackState() {
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = this.isPlaying ? 'playing' : 'paused';
    }

    setMediaSessionTrack({ title, artist, album, artwork } = {}) {
        if (!('mediaSession' in navigator) || !('MediaMetadata' in window)) return;
        navigator.mediaSession.metadata = new MediaMetadata({
            title: title || 'Frequency',
            artist: artist || 'Unknown Artist',
            album: album || 'Frequency',
            artwork: artwork ? [{ src: artwork, sizes: '512x512', type: 'image/jpeg' }] : []
        });
    }

    setPlaying(value) {
        this.isPlaying = value;
        if (this.onPlayStateChange) this.onPlayStateChange(value);
    }

    load(track) {
        if (!track?.audioUrl) return;
        this.pause();
        this.audio.src = track.audioUrl;
        this.audio.playbackRate = 1;
        this.audio.load();
        this.currentTime = 0;
        this.duration = 0;
    }

    async play() {
        try {
            this.configureAudioSession();
            // Start context recovery and native playback in the same user gesture.
            try { Promise.resolve(this.onBeforePlay?.()).catch(error => console.warn('Audio context recovery:', error)); } catch (error) { console.warn('Audio preparation:', error); }
            await this.audio.play();
        } catch (error) { console.warn('Playback prevented:', error); }
    }

    pause() { this.audio.pause(); }
    togglePlay() { return this.isPlaying ? this.pause() : this.play(); }
    seek(timeInSeconds) {
        if (Number.isFinite(this.audio.duration)) this.audio.currentTime = Math.max(0, Math.min(timeInSeconds, this.audio.duration));
    }
    setVolume(value) { this.audio.volume = Math.max(0, Math.min(1, value)); }
}