-- Migration 7: storage buckets and policies.
-- Standard 3D models ship with the site (public/models) and are never copied per user.
-- Users store only optional thumbnails and attachments, each in a folder named by their user id.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('exploration-thumbnails', 'exploration-thumbnails', false, 512000, array['image/webp', 'image/png', 'image/jpeg']),
  ('user-attachments', 'user-attachments', false, 5242880, array['image/webp', 'image/png', 'image/jpeg', 'application/pdf', 'text/plain']),
  -- Optional home for large shared model files; read by everyone, written only with the service role (CI or the dashboard).
  ('model-assets', 'model-assets', true, 52428800, array['model/gltf-binary', 'model/gltf+json', 'application/octet-stream', 'image/ktx2', 'image/webp', 'image/png'])
on conflict (id) do nothing;

-- Thumbnails: the owner manages files in their own folder.
create policy "thumbnails: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'exploration-thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "thumbnails: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'exploration-thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "thumbnails: owner replaces" on storage.objects for update to authenticated
  using (bucket_id = 'exploration-thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'exploration-thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "thumbnails: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'exploration-thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text);
-- Anyone may read the thumbnail of an exploration that has a live share.
create policy "thumbnails: readable when shared" on storage.objects for select to anon, authenticated
  using (bucket_id = 'exploration-thumbnails' and public.is_shared_thumbnail(name));

-- Attachments: owner only.
create policy "attachments: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'user-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "attachments: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'user-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "attachments: owner replaces" on storage.objects for update to authenticated
  using (bucket_id = 'user-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'user-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "attachments: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'user-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Model assets: read by everyone. No insert, update or delete policy, so only the service role can write.
create policy "model assets: public read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'model-assets');
