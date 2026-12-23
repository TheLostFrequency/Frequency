// Deliberately disabled in the staging branch. Set only after verified migration.
export const MEDIA_ENDPOINT = '';
export const r2Enabled = Boolean(MEDIA_ENDPOINT);

export function createMediaStorage(db, endpoint = MEDIA_ENDPOINT, fetcher = fetch) {
    async function request(route, method, bucket, path, body) {
        try {
            const { data, error } = await db.auth.getSession();
            if (error || !data?.session?.access_token) throw new Error('Sign in again.');
            const url = new URL(route, endpoint);
            if (url.protocol !== 'https:') throw new Error('Invalid media server.');
            if (bucket) { url.searchParams.set('bucket',bucket); for(const p of Array.isArray(path)?path:[path])url.searchParams.append('path',p); }
            const res = await fetcher(url, {
                method, headers: { Authorization: 'Bearer ' + data.session.access_token },
                body, cache: 'no-store', credentials: 'omit', redirect: 'error'
            });
            const result = await res.json();
            if (!res.ok) throw new Error(result.error || 'Media service unavailable.');
            return { data: result, error: null };
        } catch (error) { return { data: null, error }; }
    }
    return {
        from(bucket) {
            if (!endpoint) return db.storage.from(bucket);
            return {
                createSignedUrl(path) { return request('/sign','POST',bucket,path); },
                createSignedUrls(paths) { return request('/sign-many','POST',bucket,paths); },
                upload(path,file,options={}) {
                    if (options.upsert) return Promise.resolve({data:null,error:new Error('File replacement requires a new path.')});
                    return request('/upload','PUT',bucket,path,file);
                },
                // Metadata is removed by existing library code. Byte cleanup must
                // check all vault and Transmission references before deleting.
                remove() { return Promise.resolve({data:null,error:new Error('Physical media cleanup deferred for shared-file safety.')}); }
            };
        },
        stats() { return request('/stats','GET'); }
    };
}
