import test from 'node:test';
import assert from 'node:assert/strict';
import {derive,seal,unseal} from './vault.mjs';
test('encrypted records reject wrong passwords, swapped contexts and tampering',async()=>{
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const key=await derive('private-test-passphrase',salt);
 const wrong=await derive('another-private-phrase',salt);
 const msg=new TextEncoder().encode('private song title');
 const m=await seal(key,msg,'track-1:meta'),m2=await seal(key,msg,'track-1:meta');
 assert.notDeepEqual(m.iv,m2.iv);
 assert.deepEqual(new Uint8Array(await unseal(key,m,'track-1:meta')),msg);
 await assert.rejects(unseal(wrong,m,'track-1:meta'));
 await assert.rejects(unseal(key,m,'track-2:meta'));
 const changed=new Uint8Array(m.ciphertext);changed[0]^=1;
 await assert.rejects(unseal(key,{...m,ciphertext:changed},'track-1:meta'));
 await assert.rejects(derive('short',salt));
});
