import {createMediaStorage,r2Enabled} from './media-storage.js?v=1';
export function installOverseer(db,player) {
 if(!db?.rpc)return;
 const el=id=>document.getElementById(id);
 const launch=el('ov-open'), panel=el('ov'), notice=el('ov-notice'), gate=el('ov-gate');
 const num=n=>String(n).padStart(3,'0');
 const name=u=>'Vault '+num(u.number)+(u.name?'  @'+u.name:'');
 const date=v=>v?new Date(v).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'Unknown';
 let uid=null, epoch=0, latest=Date.now(), lastBeat=0, dismissed='', refreshing=false;
 async function call(cmd,vault=null,val=''){
  const {data,error}=await db.rpc('frequency_control',{cmd,vault,val:String(val)});
  if(error)throw error;
  return data;
 }
 function reset(id){
  if(id===uid)return;
  uid=id;epoch++;lastBeat=0;latest=Date.now();dismissed='';
  panel.close();launch.hidden=notice.hidden=el('ov-star').hidden=true;
  el('ov-users').replaceChildren();el('ov-errors').replaceChildren();
  el('ov-msg').value='';
 }
 async function sync(){
  const version=epoch;
  const beat=uid&&!document.hidden&&(Date.now()-latest<90000||!player.audio.paused)&&Date.now()-lastBeat>50000;
  try{
   const data=await call(!uid?'public':beat?'heartbeat':'state');
   if(version!==epoch)return;
   if(beat)lastBeat=Date.now();
   launch.hidden=!data.founder;
   if(!data.founder)panel.close();
   el('auth-signup').disabled=!data.registration;
   el('auth-signup').textContent=data.registration?'CREATE VAULT':'REGISTRATION PAUSED';
   el('ov-star').hidden=!data.badge;
   if(data.blocked){
    player.pause();
    document.querySelectorAll('dialog[open]').forEach(d=>{if(d!==gate)d.close()});
    el('ov-reason').textContent=data.maintenance?'Maintenance in progress':'Vault suspended';
    if(!gate.open)gate.showModal();
   }else gate.close();
   const note=data.announcement||(!uid&&data.maintenance?'Maintenance in progress. Sign in for founder access.':'');
   notice.hidden=!note||note===dismissed;
   el('ov-text').textContent=note;
  }catch{ if(version===epoch){launch.hidden=true;panel.close()} }
 }
 gate.oncancel=e=>e.preventDefault();
 el('ov-exit').onclick=()=>el('sign-out').click();
 notice.onclick=()=>{dismissed=el('ov-text').textContent;notice.hidden=true};
 db.auth.onAuthStateChange((event,s)=>{reset(s?.user.id||null);setTimeout(sync,0)});
 for(const event of ['pointerdown','keydown'])document.addEventListener(event,()=>{latest=Date.now()},{passive:true});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){latest=Date.now();sync()}});
 setInterval(()=>{if(!document.hidden||!player.audio.paused)sync()},60000);
 const report=kind=>{if(uid&&gate.open===false)call('fault',null,kind).catch(()=>{})};
 window.addEventListener('error',e=>{if(e.error)report('App')});
 window.addEventListener('unhandledrejection',()=>report('App'));
 player.audio.addEventListener('error',()=>{if(player.audio.currentSrc)report('Playback')});
 window.addEventListener('frequency-fault',e=>report(e.detail));
 function node(tag,value){
  const item=document.createElement(tag);item.textContent=value;return item;
 }
 function button(label,fn){
  const b=node('button',label);b.onclick=fn;return b;
 }
 async function refresh(){
  const version=epoch;
  const d=await call('dashboard');
  if(version!==epoch||!panel.open)return;
  const users=d.users||[], best=Math.max(0,...users.map(u=>u.days));
  el('ov-total').textContent=users.length;
  el('ov-top').textContent=best?users.filter(u=>u.days===best).map(name).join(', ')+' · '+best+'d':'Awaiting activity';
  const mb=Number(d.used)/1e6;
  if(r2Enabled){
   const {data:budget,error}=await createMediaStorage(db).stats();
   if(version!==epoch||!panel.open)return;
   if(error){el('ov-left').textContent='Unavailable';el('ov-space').textContent='Could not verify R2 storage budget';el('ov-usage-warning').textContent='Check provider dashboards before further uploads.';}
   else{el('ov-left').textContent=(Math.max(0,budget.limit-budget.used)/1e6).toFixed(1)+' MB';el('ov-space').textContent=(budget.used/1e6).toFixed(1)+' MB reserved of '+(budget.limit/1e9)+' GB safety budget';const warning=budget.used/budget.limit>=.9?'Storage guard nearly full. ':budget.used/budget.limit>=.75?'Storage guard above 75%. ':'';el('ov-usage-warning').textContent=warning+'Today: '+budget.today+' / '+budget.dailyLimit+' upload attempts. Provider-wide billing usage is shown in provider dashboards.';}
  }else{
  el('ov-left').textContent=Math.max(0,1000-mb).toFixed(1)+' MB';
  el('ov-space').textContent=mb.toFixed(1)+' MB used of 1 GB · Free plan';
  el('ov-usage-warning').textContent=(mb>=900?'Storage nearly full. ':mb>=750?'Storage above 75%. ':'')+'Egress usage must be checked in the Supabase dashboard.';
  }
  el('ov-users').replaceChildren();
  for(const u of users){
   const row=node('details','');
   const title=node('summary',name(u)+(u.badge?' ★':'')+(u.suspended?' · Suspended':''));
   title.append(node('small',(u.seen?'Last active ':'Last sign-in ')+date(u.seen)));
   row.append(title,button(u.badge?'Remove founder badge':'Grant founder badge',()=>change('badge',u.number,!u.badge)));
   if(u.number!==1){
    row.append(button(u.suspended?'Restore':'Suspend',()=>{
     if(confirm((u.suspended?'Restore ':'Suspend ')+name(u)+'?'))change('suspend',u.number,!u.suspended);
    }));
    if(u.suspended&&!r2Enabled)row.append(button('Delete permanently',()=>{
     const phrase='DELETE '+num(u.number);
     if(prompt('Permanently delete '+name(u)+' and its files? This cannot be undone. Type '+phrase)===phrase)change('delete',u.number,phrase);
    }));
   }
   el('ov-users').append(row);
  }
  const errors=d.faults||[];
  el('ov-ec').textContent=errors.reduce((a,f)=>a+f.hits,0);
  el('ov-errors').replaceChildren(...errors.map(f=>node('p',f.category+' × '+f.hits+' · Vault '+num(f.number)+' · '+date(f.seen))));
  if(!errors.length)el('ov-errors').textContent='No reported errors.';
  const c=d.controls;
  el('ov-msg').value=c.announcement;
  for(const key of ['maintenance','registration']){
   const b=el('ov-'+key);
   b.textContent=(key==='maintenance'?'Maintenance':'Signups')+' · '+(c[key]?'ON':'OFF');
   b.onclick=()=>{if(confirm('Turn '+(key==='maintenance'?'maintenance mode':'new registrations')+(c[key]?' off?':' on?')))change(key,null,!c[key])};
  }
 }
 async function change(cmd,vault,val){
  if(refreshing)return;
  refreshing=true;
  el('ov-status').textContent='Working…';
  try{
   if(cmd==='delete'){
    const {error}=await db.functions.invoke('frequency-delete-vault',{body:{vault,confirmation:val}});
    if(error){el('ov-status').textContent=(await error.context?.json?.())?.message||'Check the vault before retrying.';return}
   }else if(cmd)await call(cmd,vault,val);
   await refresh();
   el('ov-status').textContent=cmd?'Updated':'';
   if(cmd)sync();
  }catch{
   el('ov-status').textContent=cmd==='delete'?'Deletion incomplete. Check shared files and refresh before retrying.':'Could not verify the update. Refresh to check.';
  }finally{refreshing=false}
 }
 launch.onclick=()=>{panel.showModal();change()};
 el('ov-refresh').onclick=()=>change();
 el('ov-close').onclick=()=>panel.close();
 el('ov-post').onclick=()=>{const msg=el('ov-msg').value.trim();if(confirm(msg?'Show this announcement to all members?':'Clear the announcement?'))change('announcement',null,msg)};
}
