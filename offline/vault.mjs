// Device-local vault. No Supabase tokens, account credentials, plaintext music or
// signed URLs are persisted. Separate passphrase; not a replacement for cloud Auth.
const DB='frequency-offline-v1', MAX_TRACK=40_000_000, MAX_TOTAL=500_000_000;
const ITERATIONS=600_000, MAGIC='frequency-local-vault-v1';
const enc=new TextEncoder(), dec=new TextDecoder();
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=t.onerror=()=>reject(t.error || Error('Storage transaction failed'));});
export {MAX_TRACK,MAX_TOTAL};
export async function derive(passphrase,salt) {
 if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>256)throw Error('Use a separate passphrase of 12–256 characters.');
 const material=await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(key,data,context) {
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(context)},key,data);
 return {iv,ciphertext};
}
export async function unseal(key,record,context) {
 return crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:enc.encode(context)},key,record.ciphertext);
}
export async function openVault() {
 const r=indexedDB.open(DB,1);
 r.onupgradeneeded=()=>{r.result.createObjectStore('settings');r.result.createObjectStore('tracks',{keyPath:'id'});r.result.createObjectStore('audio');};
 const db=await req(r);
 const getHeader=()=>req(db.transaction('settings').objectStore('settings').get('header'));
 async function unlock(passphrase,create=false) {
  let header=await getHeader();
  if(!header) {
   if(!create)throw Error('Create your offline vault first.');
   const salt=crypto.getRandomValues(new Uint8Array(16)), key=await derive(passphrase,salt);
   const check=await seal(key,enc.encode(MAGIC),'header');
   const t=db.transaction('settings','readwrite'), complete=done(t);
   // add, not put, prevents concurrent initialization overwriting an existing key.
   try {await req(t.objectStore('settings').add({salt,check},'header'));await complete;}
   catch(e){await complete.catch(()=>{});throw Error('Vault setup changed. Unlock again.');}
   return key;
  }
  const key=await derive(passphrase,header.salt);
  try{if(dec.decode(await unseal(key,header.check,'header'))!==MAGIC)throw Error();}
  catch{throw Error('Incorrect offline passphrase or damaged vault.');}
  return key;
 }
 async function add(key,blob,meta={}) {
  if(!(blob instanceof Blob)||blob.size<1||blob.size>MAX_TRACK)throw Error('Choose an audio file up to 40 MB.');
  const id=crypto.randomUUID(), info={title:String(meta.title||'Untitled').slice(0,256),artist:String(meta.artist||'').slice(0,256),type:String(blob.type||'').slice(0,128),name:String(meta.name||'').slice(0,256),size:blob.size};
  const [metadata,audio]=await Promise.all([seal(key,enc.encode(JSON.stringify(info)),id+':meta'),seal(key,await blob.arrayBuffer(),id+':audio')]);
  const t=db.transaction(['tracks','audio','settings'],'readwrite'),complete=done(t),s=t.objectStore('settings');
  try{
   const used=(await req(s.get('used')))||0;
   if(used+blob.size>MAX_TOTAL){t.abort();throw Error('Offline vault is full (500 MB). Remove a local copy first.');}
   await req(t.objectStore('tracks').add({id,metadata,size:blob.size}));
   await req(t.objectStore('audio').add(audio,id));await req(s.put(used+blob.size,'used'));await complete;
  }catch(e){await complete.catch(()=>{});throw e;}
  return id;
 }
 async function list(key) {
  const ids=await req(db.transaction('tracks').objectStore('tracks').getAllKeys());
  const result=[];
  for(const id of ids){
   const r=await req(db.transaction('tracks').objectStore('tracks').get(id));
   if(r)result.push({id,...JSON.parse(dec.decode(await unseal(key,r.metadata,id+':meta')))});
  }
  return result;
 }
 async function read(key,id) {
  const r=await req(db.transaction('tracks').objectStore('tracks').get(id));
  if(!r)throw Error('Offline copy no longer exists.');
  const meta=JSON.parse(dec.decode(await unseal(key,r.metadata,id+':meta')));
  return {meta,blob:new Blob([await unseal(key,await req(db.transaction('audio').objectStore('audio').get(id)),id+':audio')],{type:meta.type})};
 }
 async function remove(key,id) {
  // Verify credentials, not just existence of an IndexedDB record.
  const header=await getHeader();
  if(dec.decode(await unseal(key,header.check,'header'))!==MAGIC)throw Error('Unlock first.');
  const t=db.transaction(['tracks','audio','settings'],'readwrite'),complete=done(t),tracks=t.objectStore('tracks'),s=t.objectStore('settings');
  try{const r=await req(tracks.get(id));if(r){const used=(await req(s.get('used')))||0;await req(tracks.delete(id));await req(t.objectStore('audio').delete(id));await req(s.put(Math.max(0,used-r.size),'used'));}await complete;}
  catch(e){await complete.catch(()=>{});throw e;}
 }
 return {getHeader,unlock,add,list,read,remove,close:()=>db.close()};
}
