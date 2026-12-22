// The frame contains the approved grooves, waveform, emblem and footer.
// Compose locally. Only the flattened PNG is handed to the native share sheet.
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

dialog.addEventListener('close',()=>{
    generation++;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl=file=null;
    image.removeAttribute('src');
    save.removeAttribute('href');
});
share.addEventListener('click',async()=>{
    if (!file) return;
    try { await navigator.share({files:[file]}); }
    catch(error) {
        if (error.name!=='AbortError') feedback.textContent='Sharing is unavailable here. Use Save to download your card.';
    }
});

export async function previewCard(track,signedUrl) {
    const request=++generation;
    image.hidden=save.hidden=share.hidden=true;
    feedback.textContent='Preparing your card…';
    dialog.showModal();
    try {
        const blob=await render(track,signedUrl);
        if(request!==generation || !dialog.open) return;
        previewUrl=URL.createObjectURL(blob);
        image.src=save.href=previewUrl;
        image.alt=[track.title,track.artist,'From my private vault'].filter(Boolean).join(' · ');
        image.hidden=save.hidden=false;
        feedback.textContent='';
        if (navigator.share && navigator.canShare && window.File) {
            file=new File([blob],'Frequency.png',{type:'image/png'});
            share.hidden=!navigator.canShare({files:[file]});
        }
    } catch {
        if(request===generation) feedback.textContent='Could not prepare the card. Close and try again.';
    }
}
