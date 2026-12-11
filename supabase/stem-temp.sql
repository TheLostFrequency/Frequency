-- Frequency STEM temporary upload bucket
-- Run this once in Supabase SQL Editor.
-- This bucket is separate from the private Library audio bucket.

insert into storage.buckets (id, name, public, file_size_limit)
values ('stem-temp', 'stem-temp', false, 104857600)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit;

drop policy if exists "stem temp owner access" on storage.objects;
create policy "stem temp owner access"
on storage.objects
for all
to authenticated
using (
  bucket_id = 'stem-temp'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'stem-temp'
  and (storage.foldername(name))[1] = auth.uid()::text
);
