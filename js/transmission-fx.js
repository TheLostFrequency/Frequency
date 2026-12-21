// Sound is unlocked on an explicit gesture. The visual sequence also works silently.
let audio;
export function armSound() {
    try {
        audio ||= new AudioContext();
        if (audio.state === 'suspended') audio.resume().catch(() => {});
    } catch {}
}
function cue(incoming) {
    if (audio?.state !== 'running') return;
    const start = audio.currentTime;
    for (const [offset, from, to, length, gain] of [
        [0, 65, 106, 2.25, .065], [.5, incoming ? 450 : 165, incoming ? 165 : 450, 1.38, .025],
        [1.83, 100, 46, .52, .1], [2, 660, 660, .32, .025], [2.13, 990, 990, .32, .018]
    ]) {
        const osc = audio.createOscillator(), volume = audio.createGain(), t = start + offset;
        osc.frequency.setValueAtTime(from,t);
        osc.frequency.exponentialRampToValueAtTime(to,t+length);
        volume.gain.setValueAtTime(0,t);
        volume.gain.linearRampToValueAtTime(gain,t+length*.24);
        volume.gain.exponentialRampToValueAtTime(.0001,t+length);
        osc.connect(volume).connect(audio.destination);
        osc.start(t); osc.stop(t+length);
    }
}
const ramp = v => Math.max(0,Math.min(1,v));
const ease = v => ramp(v)**2 * (3-2*ramp(v));
let playing = false;
export async function animateSignal(incoming) {
    const canvas = document.getElementById('tx-light');
    if (playing || !canvas?.clientWidth || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    playing = true;
    try {
        cue(incoming);
        const start = performance.now();
        const particles = Array.from({length:135},()=>[Math.random(),Math.random()-.5,Math.random()+.6]);
        await new Promise(resolve => {
            const done = setTimeout(resolve,2600);
            function frame(now) {
                const t = (now-start)/1000;
                if (t>=2.55 || !canvas.clientWidth || document.hidden) {
                    clearTimeout(done); resolve(); return;
                }
                const w = canvas.clientWidth, h = canvas.clientHeight, scale = Math.min(2,devicePixelRatio);
                if (canvas.width!==Math.round(w*scale) || canvas.height!==Math.round(h*scale)) {
                    canvas.width=Math.round(w*scale); canvas.height=Math.round(h*scale);
                }
                const style=getComputedStyle(canvas);
                const sky=h*Number(style.getPropertyValue('--sky')), base=h*Number(style.getPropertyValue('--source'));
                const a=incoming?sky:base, b=incoming?base:sky, p=ease((t-.52)/1.32), head=a+(b-a)*p;
                const power=ease(t/.48)*ease((2.55-t)/.62), unit=Math.min(w,h)/800;
                ctx.setTransform(scale,0,0,scale,w*scale/2,0);
                ctx.clearRect(-w/2,0,w,h);
                ctx.globalCompositeOperation='source-over';
                ctx.fillStyle='rgba(0,0,0,'+power*.22+')'; ctx.fillRect(-w/2,0,w,h);
                ctx.globalCompositeOperation='lighter';
                ctx.shadowColor='#ff1022'; ctx.shadowBlur=12*scale;
                for(let k=0;k<3;k++){
                    const f=(t*.86+k/3)%1;
                    if(f>p) continue;
                    const radius=(.05+.18*Math.sin(Math.PI*f))*Math.min(w,h);
                    ctx.beginPath(); ctx.ellipse(0,a+(b-a)*f,radius,radius*.14,0,0,Math.PI*2);
                    ctx.strokeStyle='rgba(255,28,46,'+power*.8+')'; ctx.lineWidth=1.3; ctx.stroke();
                }
                ctx.globalAlpha=power;
                for(const [width,color] of [[22,'#a005142b'],[7,'#ff001e'],[2,'#fff2e7']]){
                    ctx.lineWidth=Math.max(1,width*unit);ctx.strokeStyle=color;
                    ctx.beginPath();ctx.moveTo(0,a);ctx.lineTo(0,head);ctx.stroke();
                }
                ctx.shadowBlur=0;
                ctx.fillStyle='#ff4657';
                for(const [seed,x,speed] of particles){
                    const f=(seed+t*.68*speed)%1;
                    if(f<p)ctx.fillRect(x*unit*(20+95*Math.sin(f*Math.PI)),a+(b-a)*f,1.4,3*unit);
                }
                for(const y of [a,head]){
                    const r=unit*(75+80*Math.exp(-(((t-1.86)/.14)**2)));
                    const g=ctx.createRadialGradient(0,y,0,0,y,r);
                    g.addColorStop(0,'white');g.addColorStop(.1,'#ff343e');g.addColorStop(.4,'#ff031950');g.addColorStop(1,'#ff001000');
                    ctx.fillStyle=g;ctx.fillRect(-r,y-r,2*r,2*r);
                    ctx.fillStyle='#ff8a84';ctx.fillRect(-r*.62,y-1,r*1.24,2);
                }
                ctx.globalAlpha=1;
                requestAnimationFrame(frame);
            }
            requestAnimationFrame(frame);
        });
    } finally {
        canvas.width=canvas.width;
        playing=false;
    }
}
