const reportShareError=()=>window.dispatchEvent(new CustomEvent('frequency-fault',{detail:'Share'}));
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

// Rebuild the baked waveform strip with a smooth interpolation of its surroundings.
let waveformBase, waveformImage;
function cleanWaveform(ctx) {
    if (waveformImage !== image.src) {
        const canvas=document.createElement('canvas');
        canvas.width=1080; canvas.height=1920;
        const base=canvas.getContext('2d');
        base.drawImage(image,0,0);
        // Remove only the baked waveform, retaining the surrounding card texture.
        const top=1388, bottom=1442, w=1080;
        const a=base.getImageData(0,top,w,1).data;
        const b=base.getImageData(0,bottom,w,1).data;
        const strip=base.getImageData(0,top,w,bottom-top+1);
        for(let y=0;y<strip.height;y++) {
            const t=y/(bottom-top);
            const blend=Math.min(1,y/8,(bottom-top-y)/8);
            for(let x=0;x<w*4;x++) {
                const i=y*w*4+x;
                strip.data[i]=Math.round(strip.data[i]*(1-blend)+(a[x]*(1-t)+b[x]*t)*blend);
            }
        }
        base.putImageData(strip,0,top);
        waveformBase=canvas;
        waveformImage=image.src;
    }
    ctx.drawImage(waveformBase,0,0);
}

// Repaint the share-only emblem in solid red, preserving the original silhouette.
function shareEmblem(ctx) {
    ctx.save();
    ctx.scale(1080/928,1920/1648);
    const points=[[335,1383],[399,1365],[405,1356],[412,1370],[425,1333],[440,1370],[464,1277],[487,1370],[502,1333],[515,1370],[522,1356],[529,1365],[593,1383],[531,1400],[508,1413],[502,1390],[487,1427],[464,1352],[441,1427],[426,1390],[420,1413],[397,1400]];
    ctx.fillStyle='#ff001e';
    ctx.beginPath();
    points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    ctx.closePath();ctx.fill();
    ctx.beginPath();ctx.moveTo(464,1387);ctx.lineTo(479,1432);ctx.lineTo(464,1482);ctx.lineTo(449,1432);ctx.closePath();ctx.fill();
    ctx.restore();
}

async function render(track, signedUrl) {
    const [frame,cover,logo] = await Promise.all([
        loadImage('assets/share-frame.webp'),
        artwork(track,signedUrl),
        track.cover_path ? null : loadImage('assets/logo.png?v=68'),
        document.fonts.load('100px "Ethnocentric Rg"').catch(()=>[])
    ]);
    const canvas=document.createElement('canvas');
    canvas.width=1080; canvas.height=1920;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(frame,0,0,1080,1920);
    if (cover) tintFrame(ctx,cover);
    shareEmblem(ctx);
    ctx.scale(1080/941,1920/1672);
    ctx.fillStyle='#080708';ctx.fillRect(145,246,651,657);
    const art=cover || logo;
    const scale=Math.min(651/art.width,657/art.height)*(cover ? 1 : .65);
    const w=art.width*scale,h=art.height*scale;
    ctx.drawImage(art,470.5-w/2,574.5-h/2,w,h);
    drawTitle(ctx,(track.title?.trim() || 'Untitled').toUpperCase());
    const artist=(track.artist?.trim() || 'Unknown artist').toUpperCase();
    letter(ctx,artist,1138,Math.min(30,750/artist.length),700,1.6,artist.length<8?22:3);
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
    if (session) cancelAnimationFrame(session.frame);
    preview.hidden=true;
    if(session?.url && film.hasAttribute('src')) film.hidden=false;
    image.hidden=!film.hidden;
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
    s.began=s.ctx.currentTime+(destination===s.ctx.destination ? 0 : .09);
    src.start(s.began, Number(start.value), Math.min(15,s.audio.duration-Number(start.value)));
    return src;
}

start.oninput = selectClip;
listen.onclick = async()=>{
    if (session.source) return stopAudio();
    film.pause();
    if (!film.hidden) {
        film.hidden=true;
        image.hidden=false;
    }
    const s = session;
    await s.ctx.resume();
    if (session !== s || s.source) return;
    const envelope=clipEnvelope(s);
    const src = playSegment(s,s.ctx.destination);
    animatePreview(s,src,envelope);
    listen.textContent = 'STOP';
    src.onended = ()=>{ if (session===s && s.source===src) stopAudio(); };
};

// Measure the selected PCM directly. The center is the current beat, with
// recent sound travelling outwards. Both playback paths use the audio clock.
function clipEnvelope(s) {
    const audio=s.audio, rate=audio.sampleRate;
    const from=Math.round(Number(start.value)*rate);
    const end=Math.min(audio.length,from+15*rate);
    const channels=Array.from({length:Math.min(2,audio.numberOfChannels)},(_,i)=>audio.getChannelData(i));
    const step=Math.round(rate/120);
    const values=new Float32Array(Math.ceil((end-from)/step));
    for(let i=0;i<values.length;i++) {
        const a=from+i*step, b=Math.min(end,a+step);
        let sum=0;
        for(const channel of channels) {
            for(let j=a;j<b;j++) sum+=channel[j]*channel[j];
        }
        values[i]=Math.sqrt(sum/((b-a)*channels.length));
    }
    const sorted=values.slice().sort();
    const ref=Math.max(.002,sorted[Math.floor(sorted.length*.96)]);
    return seconds=>{
        if(seconds<0) return 0;
        const index=Math.max(0,Math.min(values.length-1,seconds*rate/step));
        const i=Math.floor(index);
        const rms=values[i]+((values[i+1]??values[i])-values[i])*(index-i);
        return Math.min(1,Math.pow(rms/ref,1.4));
    };
}

const preview=document.createElement('canvas');
preview.width=1080;
preview.height=1920;
preview.hidden=true;
preview.setAttribute('aria-label','Animated clip preview');
preview.style.cssText='display:block;margin:auto;max-width:100%;height:auto;border-radius:6px';
image.after(preview);
function animatePreview(s,src,envelope) {
    preview.style.width=getComputedStyle(image).width;
    image.hidden=true;
    preview.hidden=false;
    const ctx=preview.getContext('2d');
    function draw() {
        if(session!==s || s.source!==src) return;
        paint(ctx,envelope,s.ctx.currentTime-s.began);
        s.frame=requestAnimationFrame(draw);
    }
    draw();
}

function paint(ctx,envelope,t) {
    const level=envelope(t);
    cleanWaveform(ctx);
    ctx.save();
    ctx.globalCompositeOperation='screen';
    for (const [x,y,r,alpha] of [[540,1600,187,.25],[540,1030,520,.13],[540,265,530,.11]]) {
        const light=ctx.createRadialGradient(x,y,0,x,y,r);
        light.addColorStop(0,'rgba(150,0,20,'+alpha*level+')');
        light.addColorStop(1,'rgba(255,0,0,0)');
        ctx.fillStyle=light;
        ctx.fillRect(x-r,y-r,2*r,2*r);
    }
    ctx.restore();

    // Fill the baked-in line with the surrounding dark background.
    const y=1415;
    // The strip is reconstructed before the glow, without an opaque black overlay.
    const color=ctx.createLinearGradient(94,0,986,0);
    for(const [p,c] of [[0,'#62000a'],[.26,'#ff9625'],[.5,'#ff1428'],[.74,'#ff9625'],[1,'#62000a']]) color.addColorStop(p,c);
    ctx.save();
    ctx.strokeStyle=color;
    ctx.lineWidth=4;
    ctx.lineCap='round';
    ctx.shadowColor='#ff2812';
    ctx.shadowBlur=12;
    ctx.beginPath();
    for(let i=-55;i<=55;i++) {
        const d=Math.abs(i)/55;
        const amplitude=envelope(t-d*.52);
        const h=1+Math.pow(1-d,.85)*(14*level+56*amplitude);
        const x=540+8*i;
        ctx.moveTo(x,y-h);
        ctx.lineTo(x,y+h);
    }
    ctx.stroke();
    ctx.shadowBlur=0;
    ctx.lineWidth=1.4;
    ctx.strokeStyle='rgba(255,220,146,.72)';
    ctx.stroke();
    ctx.fillStyle=color;
    ctx.fillRect(94,y-1,892,2);
    ctx.restore();
}

function capture(s) {
    const canvas=document.createElement('canvas');
    canvas.width=1080;
    canvas.height=1920;
    const ctx=canvas.getContext('2d',{alpha:false});
    const envelope=clipEnvelope(s);
    const dest=s.ctx.createMediaStreamDestination();

    const stream=canvas.captureStream(30);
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
            recorder=new MediaRecorder(stream,{mimeType:s.mime,videoBitsPerSecond:14000000,audioBitsPerSecond:192000});
            recorder.ondataavailable=e=>{ if(e.data.size) chunks.push(e.data); };
            recorder.onstop=()=>finish(false);
            recorder.onerror=()=>finish(true);
            document.addEventListener('visibilitychange',checkVisibility);
            paint(ctx,envelope,0);
            recorder.start();
            const src=playSegment(s,dest);
            const began=s.began;
            const length=Math.min(15,s.audio.duration-Number(start.value));
            src.onended=()=>{
                if(recorder.state==='recording') recorder.stop();
            };
            timer=setTimeout(()=>s.cancel?.(),22000);
            function draw() {
                if(recorder.state!=='recording') return;
                // Account for the recorder warmup when stamping canvas frames.
                paint(ctx,envelope,s.ctx.currentTime-began+.08);
                feedback.textContent='Creating video · '+Math.min(15,Math.max(0,Math.ceil(length-s.ctx.currentTime+began)))+'s left';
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
    s.userCancelled=false; create.onclick=()=>{s.userCancelled=true;s.cancel?.()};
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
        if(session===s && !s.userCancelled) reportShareError();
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
                    reportShareError();
                    reset();
                    offer(png,previewUrl,'Frequency.png');
                    feedback.textContent='Could not load this audio. Try Video again or choose another track.';
                }
            }
        };
    } catch {
        if(request===generation) reportShareError();
        if(request===generation) feedback.textContent='Could not prepare the card. Close and try again.';
    }
}
