// Private R2 media gateway. No production deployment until the migration checklist passes.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 8_000_000_000;
const MAX = { audio: 40_000_000, covers: 8_000_000 };
const TTL = 3600;
const DAILY_WRITES = 1000;
const enc = new TextEncoder();
const fail = (status, message) => Object.assign(new Error(message), {status});
export function validPath(bucket, path) {
  if (!Object.hasOwn(MAX, bucket) || typeof path !== 'string' || path.length > 512) return false;
  const parts = path.split('/');
  return parts.length >= 2 && parts.length <= 8 && UUID.test(parts[0]) &&
    parts.slice(1).every(p => /^[a-zA-Z0-9._-]+$/.test(p) && !['.', '..'].includes(p));
}
export function parseRange(range, size) {
  if (!range) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!m || !size || (!m[1] && !m[2])) throw fail(416, 'Invalid range');
  if ((m[1]&&!Number.isSafeInteger(Number(m[1])))||(m[2]&&!Number.isSafeInteger(Number(m[2])))) throw fail(416,'Invalid range');
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) throw fail(416, 'Invalid range');
  return {offset:start, length:end-start+1};
}
function cors(request, env) {
  const h = new Headers({'Cache-Control':'private, no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'});
  if (request.headers.get('Origin') === env.APP_ORIGIN) {
    h.set('Access-Control-Allow-Origin', env.APP_ORIGIN);
    h.set('Access-Control-Allow-Methods','GET, HEAD, POST, PUT, OPTIONS');
    h.set('Access-Control-Allow-Headers','Authorization, Content-Type, Range');
    h.set('Access-Control-Expose-Headers','Content-Length, Content-Range, Accept-Ranges, ETag');
  }
  return h;
}
function json(data,status,headers) {
  const h = new Headers(headers); h.set('Content-Type','application/json');
  return new Response(JSON.stringify(data),{status,headers:h});
}
async function supabase(env, auth, path, options={}) {
  const response = await fetch(env.SUPABASE_URL + path, {
    ...options, headers:{apikey:env.SUPABASE_KEY,Authorization:auth,'Content-Type':'application/json'}
  });
  if (!response.ok) throw fail(response.status === 401 ? 401 : 503,'Vault authorization unavailable');
  return response.json();
}
async function identity(request,env) {
  const auth = request.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) throw fail(401,'Sign in first');
  const user = await supabase(env,auth,'/auth/v1/user');
  if (!UUID.test(user.id || '')) throw fail(401,'Invalid account');
  const state = await supabase(env,auth,'/rest/v1/rpc/frequency_control',{
    method:'POST',body:JSON.stringify({cmd:'state',vault:null,val:''})
  });
  if (state?.blocked !== false) throw fail(403,'Vault unavailable');
  return {id:user.id,auth,founder:state.founder === true};
}
export async function canRead(env,user,bucket,path,lookup=supabase) {
  if (!validPath(bucket,path)) return false;
  if (path.split('/')[0] === user.id) return true;
  const col = bucket === 'audio' ? 'audio_path' : 'cover_path';
  for (const [table,owner] of [['tracks','user_id'],['transmissions','recipient_id']]) {
    const params = new URLSearchParams({select:'id',[owner]:'eq.'+user.id,[col]:'eq.'+path,limit:'1'});
    const rows = await lookup(env,user.auth,'/rest/v1/'+table+'?'+params);
    if (Array.isArray(rows) && rows.length) return true;
  }
  return false;
}
async function key(env) {
  if (typeof env.MEDIA_SIGNING_SECRET !== 'string' || env.MEDIA_SIGNING_SECRET.length < 43) throw fail(503,'Media service not configured');
  return crypto.subtle.importKey('raw',enc.encode(env.MEDIA_SIGNING_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
function payload(bucket,path,exp) {return enc.encode(JSON.stringify([bucket,path,exp]));}
export async function sign(env,bucket,path,exp) {
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',await key(env),payload(bucket,path,exp))),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function verify(env,bucket,path,exp,sig,now=Math.floor(Date.now()/1000)) {
  if (!validPath(bucket,path) || !Number.isSafeInteger(exp) || exp<=now || exp>now+TTL || !/^[a-f0-9]{64}$/.test(sig||'')) return false;
  return crypto.subtle.verify('HMAC',await key(env),Uint8Array.from(sig.match(/../g),s=>parseInt(s,16)),payload(bucket,path,exp));
}
function mime(bucket, path) {
  const ext = path.split('.').pop().toLowerCase();
  const types = bucket==='audio' ? {mp3:'audio/mpeg',m4a:'audio/mp4',aac:'audio/aac',wav:'audio/wav',flac:'audio/flac',ogg:'audio/ogg',opus:'audio/ogg',mp4:'audio/mp4',aif:'audio/aiff',aiff:'audio/aiff',webm:'audio/webm'} : {jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',avif:'image/avif',heic:'image/heic',heif:'image/heif'};
  return Object.hasOwn(types,ext) ? types[ext] : 'application/octet-stream';
}
async function serve(request,env,url,h) {
  const bucket=url.searchParams.get('bucket'), path=url.searchParams.get('path'), exp=Number(url.searchParams.get('exp'));
  if (!await verify(env,bucket,path,exp,url.searchParams.get('sig'))) throw fail(403,'Expired or invalid media link');
  const objectKey=bucket+'/'+path;
  // Ordinary full reads (especially cover artwork) use one R2 operation.
  if(request.method==='GET' && !request.headers.has('Range')){
    const obj=await env.MEDIA.get(objectKey);
    if(!obj)throw fail(404,'Media not found');
    h.set('Content-Type',mime(bucket,path));h.set('Content-Length',String(obj.size));
    h.set('Accept-Ranges','bytes');h.set('ETag',obj.httpEtag);
    return new Response(obj.body,{status:200,headers:h});
  }
  const head=await env.MEDIA.head(objectKey);
  if (!head) throw fail(404,'Media not found');
  h.set('Content-Type',mime(bucket,path)); h.set('Accept-Ranges','bytes'); h.set('ETag',head.httpEtag);
  let range;
  try {range=parseRange(request.headers.get('Range'),head.size);}
  catch { h.set('Content-Range','bytes */'+head.size); return new Response(null,{status:416,headers:h}); }
  h.set('Content-Length',String(range?.length ?? head.size));
  if(range) h.set('Content-Range','bytes '+range.offset+'-'+(range.offset+range.length-1)+'/'+head.size);
  if(request.method==='HEAD') return new Response(null,{status:range?206:200,headers:h});
  const obj=await env.MEDIA.get(objectKey,range?{range}:undefined);
  if(!obj) throw fail(404,'Media not found');
  return new Response(obj.body,{status:range?206:200,headers:h});
}
// One global ledger. Conservative reservations survive failures; reconciliation is offline only.
export class StorageBudget {
  constructor(state,env) {this.sql=state.storage.sql; this.env=env;
    this.sql.exec('CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY, used INTEGER NOT NULL, attempts INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS daily (day TEXT PRIMARY KEY, attempts INTEGER NOT NULL)');
  }
  async fetch(request) {
    const baseline=Number(this.env.INITIAL_BYTES);
    if (!this.env.INITIAL_BYTES || !Number.isSafeInteger(baseline) || baseline<0 || baseline>LIMIT) return new Response('Baseline not configured',{status:503});
    this.sql.exec('INSERT OR IGNORE INTO budget VALUES (1, ?, 0)',baseline);
    if (request.method==='POST') {
      const bytes=Number(await request.text());
      if (!Number.isSafeInteger(bytes)||bytes<=0||bytes>MAX.audio) return new Response('Invalid size',{status:400});
      const day=new Date().toISOString().slice(0,10);
      // All statements below are synchronous in this single Durable Object.
      this.sql.exec('INSERT OR IGNORE INTO daily VALUES (?,0)',day);
      if(this.sql.exec('SELECT attempts FROM daily WHERE day=?',day).one().attempts>=DAILY_WRITES)return new Response('Daily upload limit reached',{status:429});
      this.sql.exec('UPDATE daily SET attempts=attempts+1 WHERE day=?',day);
      const updated=this.sql.exec('UPDATE budget SET used=used+?, attempts=attempts+1 WHERE id=1 AND used+?<=? AND attempts<500000 RETURNING used',bytes,bytes,LIMIT).toArray();
      if (!updated.length) return new Response('Storage safety limit reached',{status:507});
    } else if(request.method!=='GET') return new Response(null,{status:405});
    const day=new Date().toISOString().slice(0,10);const today=this.sql.exec('SELECT attempts FROM daily WHERE day=?',day).toArray()[0]?.attempts||0;
    return Response.json({...this.sql.exec('SELECT used, attempts FROM budget WHERE id=1').one(),limit:LIMIT,today,dailyLimit:DAILY_WRITES});
  }
}
function budget(env){return env.BUDGET.get(env.BUDGET.idFromName('frequency-global-v1'));}
export default {async fetch(request,env) {
  const h=cors(request,env), url=new URL(request.url);
  try {
    if (request.method==='OPTIONS') return new Response(null,{status:204,headers:h});
    if (url.pathname==='/media' && ['GET','HEAD'].includes(request.method)) return await serve(request,env,url,h);
    if(request.headers.get('Origin')!==env.APP_ORIGIN) throw fail(403,'Origin not allowed');
    const user=await identity(request,env);
    if(url.pathname==='/stats' && request.method==='GET') {
      if(!user.founder) throw fail(403,'Founder access required');
      const result=await budget(env).fetch('https://budget.internal/');
      if(!result.ok) throw fail(503,'Storage budget unavailable');
      return json(await result.json(),200,h);
    }
    const bucket=url.searchParams.get('bucket'),path=url.searchParams.get('path');
    if(url.pathname==='/sign-many' && request.method==='POST'){
      const paths=[...new Set(url.searchParams.getAll('path'))];
      if(!paths.length||paths.length>8||paths.some(p=>!validPath(bucket,p)))throw fail(400,'Invalid media paths');
      const exp=Math.floor(Date.now()/1000)+TTL, result=[];
      for(const p of paths){
        if(!await canRead(env,user,bucket,p)){result.push({path:p,signedUrl:null,error:'Not authorized'});continue;}
        const link=new URL('/media',url.origin);link.search=new URLSearchParams({bucket,path:p,exp:String(exp),sig:await sign(env,bucket,p,exp)});
        result.push({path:p,signedUrl:link.href,error:null});
      }
      return json(result,200,h);
    }
    if(!validPath(bucket,path)) throw fail(400,'Invalid media path');
    if(url.pathname==='/sign' && request.method==='POST') {
      if(!await canRead(env,user,bucket,path)) throw fail(403,'Media not in your vault');
      const exp=Math.floor(Date.now()/1000)+TTL;
      const link=new URL('/media',url.origin); link.search=new URLSearchParams({bucket,path,exp:String(exp),sig:await sign(env,bucket,path,exp)});
      return json({signedUrl:link.href,expiresIn:TTL},200,h);
    }
    if(url.pathname==='/upload' && request.method==='PUT') {
      if(env.UPLOADS_ENABLED!=='true') throw fail(503,'Uploads not enabled');
      if(path.split('/')[0]!==user.id) throw fail(403,'Wrong vault');
      const bytes=Number(request.headers.get('Content-Length'));
      if(!Number.isSafeInteger(bytes)||bytes<=0||bytes>MAX[bucket]) throw fail(413,'File exceeds upload size limit');
      const type=mime(bucket,path);
      if(type==='application/octet-stream') throw fail(415,'Unsupported file type');
      const reserve=await budget(env).fetch('https://budget.internal/',{method:'POST',body:String(bytes)});
      if(!reserve.ok) throw fail(reserve.status,'Storage safety limit or service unavailable');
      const body=await request.arrayBuffer();
      if(body.byteLength!==bytes) throw fail(400,'File size mismatch');
      const result=await env.MEDIA.put(bucket+'/'+path,body,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:type}});
      if(!result) throw fail(409,'File already exists');
      return json({path},201,h);
    }
    // Never delete directly: received tracks may point at a sender's object.
    throw fail(405,'Operation not supported');
  } catch(e) {return json({error:e.status?e.message:'Media service unavailable'},e.status||503,h);}
}};
