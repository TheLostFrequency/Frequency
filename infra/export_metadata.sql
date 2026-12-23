-- Run with a trusted read-only database connection, psql -X -qAt -v ON_ERROR_STOP=1.
-- Output is PRIVATE; never commit or send it through chat. This is not an Auth backup.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT jsonb_build_object(
 'version',1,'captured_at',now(),
 'tracks',coalesce((SELECT jsonb_agg(t) FROM public.tracks t),'[]'::jsonb),
 'transmissions',coalesce((SELECT jsonb_agg(t) FROM public.transmissions t),'[]'::jsonb),
 'songs',coalesce((SELECT jsonb_agg(t) FROM public.songs t),'[]'::jsonb),
 'playlists',coalesce((SELECT jsonb_agg(t) FROM public.playlists t),'[]'::jsonb),
 'playlist_songs',coalesce((SELECT jsonb_agg(t) FROM public.playlist_songs t),'[]'::jsonb),
 'playlist_tracks',coalesce((SELECT jsonb_agg(t) FROM public.playlist_tracks t),'[]'::jsonb),
 'profiles',coalesce((SELECT jsonb_agg(t) FROM public.profiles t),'[]'::jsonb),
 'vault_ids',coalesce((SELECT jsonb_agg(t) FROM frequency_private.vault_ids t),'[]'::jsonb),
 'members',coalesce((SELECT jsonb_agg(t) FROM frequency_private.members t),'[]'::jsonb),
 'controls',coalesce((SELECT jsonb_agg(t) FROM frequency_private.controls t),'[]'::jsonb),
 'vault_counter',coalesce((SELECT jsonb_agg(t) FROM frequency_private.vault_counter t),'[]'::jsonb)
);
COMMIT;
