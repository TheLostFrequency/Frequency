import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{validPath,parseRange,canRead,sign,verify} from './worker.mjs';
const alice='12345678-1234-1234-1234-123456789abc', bob='abcd1234-1234-1234-1234-123456789abc';
const path=alice+'/sample.mp3', foreign=bob+'/sample.mp3';
const env={APP_ORIGIN:'https://thelostfrequency.github.io',MEDIA_SIGNING_SECRET:'x'.repeat(64)};
test('paths reject traversal and unrecognized bucket, allow existing nested cover',()=>{
 assert(validPath('audio',path)); assert(validPath('covers',alice+'/nested/cover.png'));
 for(const bad of [alice+'/../x',alice+'//x',alice+'/%2e%2e',alice+'/a\\b','x/a']) assert(!validPath('audio',bad));
 assert(!validPath('audio-files',path));
});
test('range requests include suffix/open ranges, reject invalid',()=>{
 assert.deepEqual(parseRange('bytes=5-10',20),{offset:5,length:6});
 assert.deepEqual(parseRange('bytes=5-',20),{offset:5,length:15});
 assert.deepEqual(parseRange('bytes=-3',20),{offset:17,length:3});
 assert.equal(parseRange(null,20),null);
 for(const bad of ['bytes=20-','bytes=10-5','bytes=-0','bytes=0-1,3-4']) assert.throws(()=>parseRange(bad,20));
});
test('owner, recipient and unauthorized reads',async()=>{
 const u={id:alice,auth:'Bearer sample'};
 assert(await canRead(env,u,'audio',path,()=>{throw Error('unexpected lookup')}));
 assert(!await canRead(env,u,'audio',foreign,async()=>[]));
 assert(await canRead(env,u,'audio',foreign,async(_,auth,url)=>url.includes('/transmissions?')&&url.includes('recipient_id=eq.'+alice)?[{id:1}]:[]));
 assert(await canRead(env,u,'audio',foreign,async(_,auth,url)=>url.includes('/tracks?')&&url.includes('user_id=eq.'+alice)?[{id:1}]:[]));
 await assert.rejects(canRead(env,u,'audio',foreign,async()=>{throw Error('backend unavailable')}));
});
test('signed capability binds bucket, path, expiry and rejects tampering',async()=>{
 const now=10000, exp=now+3600,sig=await sign(env,'audio',path,exp);
 assert(await verify(env,'audio',path,exp,sig,now));
 assert(!await verify(env,'audio',foreign,exp,sig,now));
 assert(!await verify(env,'covers',path,exp,sig,now));
 assert(!await verify(env,'audio',path,exp,sig,exp));
 assert(!await verify(env,'audio',path,exp+1,sig,now));
});
test('private GET and range response without contacting Supabase',async()=>{
 const data=new Uint8Array([0,1,2,3,4,5]), exp=Math.floor(Date.now()/1000)+3600;
 const sig=await sign(env,'audio',path,exp);
 const url=new URL('https://media.example/media');url.search=new URLSearchParams({bucket:'audio',path,exp:String(exp),sig});
 const mock={...env,MEDIA:{head:async k=>{assert.equal(k,'audio/'+path);return {size:data.length,httpEtag:'"test"'}},get:async(k,o)=>({body:o?data.slice(o.range.offset,o.range.offset+o.range.length):data})}};
 const response=await worker.fetch(new Request(url,{headers:{Origin:env.APP_ORIGIN,Range:'bytes=1-3'}}),mock);
 assert.equal(response.status,206);assert.equal(response.headers.get('Content-Range'),'bytes 1-3/6');
 assert.equal(response.headers.get('Access-Control-Allow-Origin'),env.APP_ORIGIN);assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],[1,2,3]);
 url.searchParams.set('sig','bad');assert.equal((await worker.fetch(new Request(url),mock)).status,403);
});
test('signing and upload fail closed without authorized origin or credentials',async()=>{
 const url='https://media.example/sign?bucket=audio&path='+path;
 assert.equal((await worker.fetch(new Request(url,{method:'POST'}),env)).status,403);
 assert.equal((await worker.fetch(new Request(url,{method:'POST',headers:{Origin:env.APP_ORIGIN}}),env)).status,401);
});
test('upload requires account ownership, explicit enable, quota reservation and immutable put',async()=>{
 const original=globalThis.fetch;let writes=0,reserves=0,suspended=false;
 globalThis.fetch=async url=>String(url).endsWith('/auth/v1/user')?Response.json({id:alice}):Response.json({blocked:suspended,founder:true});
 try{
 const mock={...env,UPLOADS_ENABLED:'true',SUPABASE_URL:'https://db.example',SUPABASE_KEY:'public',
  BUDGET:{idFromName:()=>1,get:()=>({fetch:async()=>{reserves++;return Response.json({used:3})}})},
  MEDIA:{put:async(k,body,opts)=>{writes++;assert.equal(k,'audio/'+path);assert.equal(body.byteLength,3);assert.deepEqual(opts.onlyIf,{etagDoesNotMatch:'*'});return {key:k}}}};
 const put=(p,ctx=mock)=>worker.fetch(new Request('https://media.example/upload?bucket=audio&path='+p,{method:'PUT',body:'abc',headers:{Origin:env.APP_ORIGIN,Authorization:'Bearer test','Content-Length':'3'}}),ctx);
 assert.equal((await put(foreign)).status,403);
 assert.equal((await put(path,{...mock,UPLOADS_ENABLED:'false'})).status,503);
 suspended=true;assert.equal((await put(path)).status,403);suspended=false;
 assert.equal(reserves,0);assert.equal(writes,0);
 assert.equal((await put(path)).status,201);assert.equal(reserves,1);assert.equal(writes,1);
 const full={...mock,BUDGET:{idFromName:()=>1,get:()=>({fetch:async()=>new Response(null,{status:507})})}};
 assert.equal((await put(path,full)).status,507);assert.equal(writes,1);
 }finally{globalThis.fetch=original;}
});
test('storage ledger refuses oversubscription and preserves earlier reservations',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {StorageBudget}=await import('./worker.mjs');
 const db=new DatabaseSync(':memory:');
 const sql={exec(query,...args){const stmt=db.prepare(query);const rows=stmt.all(...args);return {toArray:()=>rows,one:()=>rows[0]};}};
 const ledger=new StorageBudget({storage:{sql}},{INITIAL_BYTES:'7999999900'});
 const req=bytes=>new Request('https://budget.internal',{method:'POST',body:String(bytes)});
 assert.equal((await ledger.fetch(req(60))).status,200);
 assert.equal((await ledger.fetch(req(41))).status,507);
 assert.equal((await ledger.fetch(req(40))).status,200);
 assert.equal((await ledger.fetch(req(1))).status,507);
 assert.deepEqual(await (await ledger.fetch(new Request('https://budget.internal'))).json(),{used:8000000000,attempts:2,limit:8000000000,today:4,dailyLimit:1000});
 db.close();
});

test('batch signing checks every foreign path and authenticates only once',async()=>{
 const original=globalThis.fetch;let authCalls=0,controlCalls=0;
 globalThis.fetch=async url=>{if(String(url).endsWith('/auth/v1/user')){authCalls++;return Response.json({id:alice});}if(String(url).includes('frequency_control')){controlCalls++;return Response.json({blocked:false});}return Response.json([]);};
 try{
 const u=new URL('https://media.example/sign-many');u.searchParams.set('bucket','audio');u.searchParams.append('path',path);u.searchParams.append('path',foreign);
 const r=await worker.fetch(new Request(u,{method:'POST',headers:{Origin:env.APP_ORIGIN,Authorization:'Bearer test'}}),{...env,SUPABASE_URL:'https://db.example',SUPABASE_KEY:'public'});
 assert.equal(r.status,200);const rows=await r.json();assert(rows[0].signedUrl);assert.equal(rows[1].signedUrl,null);assert.equal(authCalls,1);assert.equal(controlCalls,1);
 }finally{globalThis.fetch=original;}
});
test('full GET avoids extra R2 HEAD operation',async()=>{
 const exp=Math.floor(Date.now()/1000)+3600,sig=await sign(env,'audio',path,exp);
 const u=new URL('https://media.example/media');u.search=new URLSearchParams({bucket:'audio',path,exp:String(exp),sig});
 let gets=0;const r=await worker.fetch(new Request(u),{...env,MEDIA:{head:async()=>{throw Error('unexpected HEAD')},get:async()=>{gets++;return {body:new Uint8Array([1,2]),size:2,httpEtag:'"etag"'}}}});
 assert.equal(r.status,200);assert.equal(gets,1);assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[1,2]);
});

test('daily write guard refuses further uploads even when space remains',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {StorageBudget}=await import('./worker.mjs');
 const db=new DatabaseSync(':memory:');
 const sql={exec(query,...args){const rows=db.prepare(query).all(...args);return {toArray:()=>rows,one:()=>rows[0]};}};
 const ledger=new StorageBudget({storage:{sql}},{INITIAL_BYTES:'100'});
 sql.exec('INSERT INTO daily VALUES (?,?)',new Date().toISOString().slice(0,10),1000);
 const out=await ledger.fetch(new Request('https://budget.internal',{method:'POST',body:'1'}));assert.equal(out.status,429);
 const stats=await (await ledger.fetch(new Request('https://budget.internal'))).json();assert.equal(stats.used,100);assert.equal(stats.today,1000);db.close();
});
