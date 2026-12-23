// Explicit opt-in only, never automatically downloads an entire cloud vault.
import {openVault,MAX_TRACK} from '../offline/vault.mjs';
export async function saveOffline({track,passphrase,getSignedUrl,isCurrent,signal}) {
  if(!track?.audio_path||!isCurrent())throw Error('Select a song while signed in.');
  const vault=await openVault();
  try{
    const key=await vault.unlock(passphrase,false);
    if(!isCurrent()||signal.aborted)throw Error('Vault changed. Please retry.');
    const url=await getSignedUrl('audio',track.audio_path);
    if(!url||!isCurrent()||signal.aborted)throw Error('Cloud song unavailable.');
    const response=await fetch(url,{cache:'no-store',credentials:'omit',signal});
    if(!response.ok||!response.body)throw Error('Cloud song unavailable.');
    if(Number(response.headers.get('Content-Length'))>MAX_TRACK){await response.body.cancel();throw Error('Offline copies are limited to 40 MB per track.');}
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
      if(size>MAX_TRACK||!isCurrent()||signal.aborted){await reader.cancel();throw Error('Download cancelled or too large.');}chunks.push(value);}}
    finally{reader.releaseLock();}
    if(!isCurrent()||signal.aborted)throw Error('Vault changed. Please retry.');
    const blob=new Blob(chunks,{type:response.headers.get('Content-Type')||'audio/mpeg'});
    return await vault.add(key,blob,{title:track.title,artist:track.artist,name:track.audio_path.split('/').pop()});
  }finally{vault.close();}
}
