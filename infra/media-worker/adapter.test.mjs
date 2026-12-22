import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const code=await readFile(new URL('../../js/media-storage.js',import.meta.url),'utf8');
const {createMediaStorage,r2Enabled}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const api='https://media.example';
test('disabled adapter preserves existing Supabase methods',()=>{
 const store={upload(){},remove(){},createSignedUrl(){}};
 const db={storage:{from(name){assert.equal(name,'audio');return store;}}};
 assert.equal(r2Enabled,false);
 assert.equal(createMediaStorage(db).from('audio'),store);
});
test('R2 signs, uploads and obtains budget with current session, never forwards to another origin',async()=>{
 const calls=[];
 const db={auth:{getSession:async()=>({data:{session:{access_token:'test-session'}}})}};
 const fetcher=async(url,options)=>{calls.push([url,options]);return Response.json({signedUrl:'https://media.example/media',path:'x'});};
 const adapter=createMediaStorage(db,api,fetcher);
 assert.equal((await adapter.from('audio').createSignedUrl('a/b')).error,null);
 assert.equal((await adapter.from('covers').upload('a/c',new Blob(['image']))).error,null);
 assert.equal((await adapter.stats()).error,null);
 assert.equal(calls.length,3);
 for(const [url,options] of calls){assert.equal(url.origin,api);assert.equal(options.headers.Authorization,'Bearer test-session');assert.equal(options.redirect,'error');}
 assert.equal(calls[0][0].searchParams.get('path'),'a/b');
 assert((await adapter.from('audio').remove(['a/b'])).error);
 assert((await adapter.from('audio').upload('a/b',new Blob(),{upsert:true})).error);
 assert.equal(calls.length,3);
});
test('logged-out and gateway failure do not silently fall back to Supabase',async()=>{
 const loggedOut={auth:{getSession:async()=>({data:{session:null}})}};
 assert((await createMediaStorage(loggedOut,api,()=>{throw Error('unexpected fetch')}).from('audio').createSignedUrl('a/b')).error);
 const db={auth:{getSession:async()=>({data:{session:{access_token:'test'}}})}};
 assert((await createMediaStorage(db,api,async()=>Response.json({error:'denied'},{status:403})).from('audio').createSignedUrl('a/b')).error);
});
