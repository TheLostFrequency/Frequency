// The frame contains the approved grooves, waveform, emblem and footer.
// Render locally. Only the selected PNG or MP4 reaches the share sheet.
const dialog = document.getElementById('share-dialog');
const image = document.getElementById('share-image');
const save = document.getElementById('share-save');
const share = document.getElementById('share-native');
const feedback = document.getElementById('share-feedback');
let file, previewUrl, generation = 0;

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image unavailable'));
        img.src = url;
    });
}

async function artwork(track, signedUrl) {
    if (!track.cover_path) return null;
    const url = await signedUrl('covers', track.cover_path);
    if (!url) throw new Error('Cover unavailable');
    return loadImage(url);
}

// Sample saturated artwork colors. Keep the emblem, lettering and footer red.
function tintFrame(ctx, cover) {
    const sample = document.createElement('canvas');
    sample.width = sample.height = 24;
    const s = sample.getContext('2d');
    s.drawImage(cover,0,0,24,24);
    const pixels = s.getImageData(0,0,24,24).data;
    const bins = new Float32Array(36);
    for (let i=0; i<pixels.length; i+=4) {
        const r=pixels[i], g=pixels[i+1], b=pixels[i+2];
        const max=Math.max(r,g,b), diff=max-Math.min(r,g,b);
        if (diff<28 || pixels[i+3]<128) continue;
        const hue=max===r ? (g-b)/diff : max===g ? 2+(b-r)/diff : 4+(r-g)/diff;
        bins[Math.round((hue+6)*6)%36] += diff;
    }
    const peak = Math.max(...bins);
    const shift = (peak ? bins.indexOf(peak)*10 : 0) - 20;
    if (Math.abs(shift)<=10) return;
    const area=ctx.getImageData(0,0,1080,1160), data=area.data;
    // Rotate the orange highlights into the cover palette, retaining neutral metal.
    const colors=Array.from({length:256},(_,i)=>{
        const h=((i/255+shift/60+6)%6), f=h%1;
        return [[1,f,0],[1-f,1,0],[0,1,f],[0,1-f,1],[f,0,1],[1,0,1-f]][Math.floor(h)];
    });
    for(let i=0;i<data.length;i+=4) {
        const low=data[i+2], range=data[i]-low;
        if(range<2) continue;
        const rgb=colors[Math.max(0,Math.min(255,Math.round(255*(data[i+1]-low)/range)))];
        for(let k=0;k<3;k++) data[i+k]=low+range*rgb[k];
    }
    ctx.putImageData(area,0,0);
}

function letter(ctx, value, center, height, width, stroke, spacing) {
    ctx.save();
    ctx.font='100px "Ethnocentric Rg", "Arial Black", sans-serif';
    ctx.letterSpacing=spacing+'px';
    ctx.textAlign='center';
    const m=ctx.measureText(value);
    const size=m.actualBoundingBoxAscent+m.actualBoundingBoxDescent || 80;
    const sy=height/size, sx=Math.min(sy*(center<1140 ? 1.07 : 1), width/Math.max(m.width,1));
    ctx.translate(470.5, center);
    if (center < 1140) ctx.transform(1,0,-0.38,1,0,0);
    ctx.scale(sx,sy);
    ctx.lineJoin='round';
    ctx.strokeStyle='#ff001e';
    ctx.fillStyle='#030203';
    ctx.lineWidth=stroke*2/sy;
    const y=(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2;
    ctx.strokeText(value,0,y);
    ctx.fillText(value,0,y);
    ctx.restore();
}

function drawTitle(ctx,title) {
    ctx.font='100px "Ethnocentric Rg", "Arial Black", sans-serif';
    if (ctx.measureText(title).width < 1480) {
        letter(ctx,title,1055,Math.min(69,55000/Math.max(1,ctx.measureText(title).width)),685,2.8,1);
        return;
    }
    const chars=Array.from(title);
    const spaces=chars.map((c,i)=>c===' '?i:0).filter(i=>i>chars.length*.27 && i<chars.length*.73);
    const middle=chars.length/2;
    const split=spaces.sort((a,b)=>Math.abs(a-middle)-Math.abs(b-middle))[0] || Math.ceil(middle);
    const lines=[chars.slice(0,split).join('').trim(),chars.slice(split).join('').trim()];
    const size=Math.min(41,53000/Math.max(...lines.map(line=>ctx.measureText(line).width)));
    lines.forEach((line,i)=>letter(ctx,line,1030+i*54,Math.max(24,size),740,1.7,0));
}

async function render(track, signedUrl) {
    const [frame,cover,logo] = await Promise.all([
        loadImage('assets/share-frame.webp'),
        artwork(track,signedUrl),
        track.cover_path ? null : loadImage('assets/logo.png'),
        document.fonts.load('100px "Ethnocentric Rg"').catch(()=>[])
    ]);
    const canvas=document.createElement('canvas');
    canvas.width=1080; canvas.height=1920;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(frame,0,0,1080,1920);
    if (cover) tintFrame(ctx,cover);
    ctx.scale(1080/941,1920/1672);
    ctx.fillStyle='#080708';ctx.fillRect(145,246,651,657);
    const art=cover || logo;
    const scale=Math.min(651/art.width,657/art.height)*(cover ? 1 : .65);
    const w=art.width*scale,h=art.height*scale;
    ctx.drawImage(art,470.5-w/2,574.5-h/2,w,h);
    drawTitle(ctx,(track.title?.trim() || 'Untitled').toUpperCase());
    const artist=(track.artist?.trim() || 'Unknown artist').toUpperCase();
    letter(ctx,artist,1154,Math.min(30,750/artist.length),700,1.6,artist.length<8?22:3);
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Export failed')),'image/png'));
}

const byId = id => document.getElementById(id);
const [photo, video] = byId('card-mode').querySelectorAll('button');
const film = byId('card-film');
const editor = byId('clip-editor');
const start = byId('clip-start');
const listen = byId('listen-clip');
const create = byId('make-clip');
let session;

function offer(blob, url, name) {
    file = null;
    share.hidden = true;
    save.hidden = !blob;
    save.removeAttribute('href');
    if (!blob) return;
    save.href = url;
    save.download = name;
    if (navigator.share && navigator.canShare && window.File) {
        const item = new File([blob], name, {type:blob.type});
        if (navigator.canShare({files:[item]})) {
            file = item;
            share.hidden = false;
        }
    }
}

function stopAudio() {
    session?.source?.stop();
    if (session) session.source = null;
    listen.textContent = 'LISTEN';
}

function clearMovie() {
    film.pause();
    film.removeAttribute('src');
    film.load();
    film.hidden = true;
    image.hidden = false;
    if (session?.url) URL.revokeObjectURL(session.url);
    if (session) session.url = null;
    offer(null);
}

function reset() {
    generation++;
    session?.controller.abort();
    session?.cancel?.();
    stopAudio();
    clearMovie();
    session?.ctx?.close().catch(()=>{});
    session = null;
    editor.hidden = true;
    photo.setAttribute('aria-pressed','true');
    video.setAttribute('aria-pressed','false');
    dialog.classList.remove('video-mode');
    feedback.textContent = '';
}

dialog.addEventListener('close',()=>{
    reset();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    image.removeAttribute('src');
});

share.addEventListener('click', async()=>{
    if (!file) return;
    film.pause();
    try { await navigator.share({files:[file]}); }
    catch (error) {
        if (error.name !== 'AbortError') feedback.textContent='Use Save to download your card.';
    }
});

const time = seconds => Math.floor(seconds/60)+':'+(seconds%60).toFixed(1).padStart(4,'0');
function selectClip() {
    stopAudio();
    clearMovie();
    const offset = Number(start.value);
    const end = Math.min(session.audio.duration, offset+15);
    byId('clip-time').textContent = time(offset)+' – '+time(end);
    feedback.textContent = '';
}

function playSegment(s, destination) {
    const src = s.ctx.createBufferSource();
    src.buffer = s.audio;
    src.connect(destination);
    s.source = src;
    src.start(s.ctx.currentTime, Number(start.value), Math.min(15,s.audio.duration-Number(start.value)));
    return src;
}

start.oninput = selectClip;
listen.onclick = async()=>{
    if (session.source) return stopAudio();
    film.pause();
    const s = session;
    await s.ctx.resume();
    if (session !== s || s.source) return;
    const src = playSegment(s,s.ctx.destination);
    listen.textContent = 'STOP';
    src.onended = ()=>{ if (session===s && s.source===src) stopAudio(); };
};

// The original card stays intact. Stretch the waveform around its centerline
// in narrow bands and light the emblem from the same audio samples.
function paint(ctx, level, bins) {
    ctx.drawImage(image,0,0,1080,1920);
    ctx.save();
    ctx.globalCompositeOperation='screen';
    for (const [x,y,r,alpha] of [[540,1505,187,.5],[540,1030,520,.13],[540,265,530,.11]]) {
        const light=ctx.createRadialGradient(x,y,0,x,y,r);
        light.addColorStop(0,'rgba(255,13,32,'+alpha*level+')');
        light.addColorStop(1,'rgba(255,0,0,0)');
        ctx.fillStyle=light;
        ctx.fillRect(x-r,y-r,r*2,r*2);
    }
    ctx.restore();
    const y=1415;
    for(let x=108;x<972;x+=6) {
        const i=Math.floor(Math.abs(x-540)/432*150);
        const h=32+bins[i]*.16;
        ctx.drawImage(image,x,y-34,6,68,x,y-h,6,2*h);
    }
}

function capture(s) {
    const canvas=document.createElement('canvas');
    canvas.width=1080;
    canvas.height=1920;
    const ctx=canvas.getContext('2d',{alpha:false});
    const meter=s.ctx.createAnalyser();
    meter.fftSize=1024;
    meter.smoothingTimeConstant=.55;
    const bins=new Uint8Array(meter.frequencyBinCount);
    const dest=s.ctx.createMediaStreamDestination();
    meter.connect(dest);
    const stream=canvas.captureStream(24);
    stream.addTrack(dest.stream.getAudioTracks()[0]);
    return new Promise((resolve,reject)=>{
        const chunks=[];
        let recorder, frame, timer, cancelled=false, finished=false;
        function finish(error) {
            if (finished) return;
            finished=true;
            clearTimeout(timer);
            cancelAnimationFrame(frame);
            document.removeEventListener('visibilitychange', checkVisibility);
            stream.getTracks().forEach(t=>t.stop());
            meter.disconnect();
            s.cancel=null;
            if (error || cancelled || !chunks.length) reject(new Error('Capture interrupted'));
            else resolve(new Blob(chunks,{type:'video/mp4'}));
        }
        function checkVisibility() {
            if (document.hidden) s.cancel?.();
        }
        s.cancel=()=>{
            cancelled=true;
            s.source?.stop();
            if (recorder?.state==='recording') recorder.stop();
            else finish(true);
        };
        try {
            recorder=new MediaRecorder(stream,{mimeType:s.mime,videoBitsPerSecond:5500000,audioBitsPerSecond:160000});
            recorder.ondataavailable=e=>{ if(e.data.size) chunks.push(e.data); };
            recorder.onstop=()=>finish(false);
            recorder.onerror=()=>finish(true);
            document.addEventListener('visibilitychange',checkVisibility);
            paint(ctx,0,bins);
            recorder.start();
            const src=playSegment(s,meter);
            const began=s.ctx.currentTime;
            const length=Math.min(15,s.audio.duration-Number(start.value));
            src.onended=()=>{
                if(recorder.state==='recording') recorder.stop();
            };
            timer=setTimeout(()=>s.cancel?.(),22000);
            function draw() {
                if(recorder.state!=='recording') return;
                meter.getByteFrequencyData(bins);
                let power=0;
                for(let i=1;i<=10;i++) power+=bins[i];
                paint(ctx,Math.pow(power/2550,2),bins);
                feedback.textContent='Creating video · '+Math.max(0,Math.ceil(length-s.ctx.currentTime+began))+'s left';
                frame=requestAnimationFrame(draw);
            }
            draw();
        } catch { finish(true); }
    });
}

create.onclick=async()=>{
    const s=session;
    stopAudio();
    clearMovie();
    start.disabled=listen.disabled=true;
    create.textContent='CANCEL';
    create.onclick=()=>s.cancel?.();
    try {
        await s.ctx.resume();
        if (session!==s) return;
        const blob=await capture(s);
        if (session!==s) return;
        s.url=URL.createObjectURL(blob);
        film.src=s.url;
        film.hidden=false;
        image.hidden=true;
        offer(blob,s.url,'Frequency.mp4');
        feedback.textContent=share.hidden?'Play to preview. Save to post from Photos.':'';
    } catch {
        if(session===s) feedback.textContent='Recording stopped. Keep this window open and try again.';
    } finally {
        if(session===s) {
            stopAudio();
            start.disabled=Number(start.max)===0;
            listen.disabled=false;
            create.textContent='CREATE MP4';
            create.onclick=makeVideo;
        }
    }
};
const makeVideo=create.onclick;

export async function previewCard(track,signedUrl,pausePlayer) {
    const request=++generation;
    image.hidden=save.hidden=share.hidden=true;
    photo.disabled=video.disabled=true;
    feedback.textContent='Preparing your card…';
    dialog.showModal();
    try {
        const png=await render(track,signedUrl);
        if(request!==generation || !dialog.open) return;
        image.src=previewUrl=URL.createObjectURL(png);
        await image.decode();
        if(request!==generation || !dialog.open) return;
        image.alt=[track.title,track.artist,'From my private vault'].filter(Boolean).join(' · ');
        image.hidden=photo.disabled=video.disabled=false;
        feedback.textContent='';
        offer(png,previewUrl,'Frequency.png');
        photo.onclick=()=>{
            reset();
            offer(png,previewUrl,'Frequency.png');
        };
        video.onclick=async()=>{
            if(session) return;
            const s=session={controller:new AbortController()};
            photo.setAttribute('aria-pressed','false');
            video.setAttribute('aria-pressed','true');
            dialog.classList.add('video-mode');
            offer(null);
            try {
                s.mime=['video/mp4;codecs=avc1.42E028,mp4a.40.2','video/mp4;codecs=avc1,mp4a.40.2','video/mp4'].find(m=>window.MediaRecorder?.isTypeSupported(m));
                if(!s.mime || !HTMLCanvasElement.prototype.captureStream) {
                    feedback.textContent='MP4 recording is unavailable here. Try Safari on iPhone or use Photo.';
                    return;
                }
                pausePlayer();
                s.ctx=new AudioContext();
                feedback.textContent='Loading song…';
                await s.ctx.resume();
                const url=await signedUrl('audio',track.audio_path);
                if(!url) throw new Error();
                const response=await fetch(url,{signal:s.controller.signal});
                if(!response.ok) throw new Error();
                s.audio=await s.ctx.decodeAudioData(await response.arrayBuffer());
                if(session!==s) return;
                start.max=Math.floor(Math.max(0,s.audio.duration-15)*10)/10;
                start.value=0;
                start.disabled=Number(start.max)===0;
                listen.disabled=false;
                create.textContent='CREATE MP4';
                create.onclick=makeVideo;
                editor.hidden=false;
                selectClip();
            } catch {
                if(session===s) {
                    reset();
                    offer(png,previewUrl,'Frequency.png');
                    feedback.textContent='Could not load this audio. Try Video again or choose another track.';
                }
            }
        };
    } catch {
        if(request===generation) feedback.textContent='Could not prepare the card. Close and try again.';
    }
}
