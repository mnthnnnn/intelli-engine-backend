CREATE POLICY "Public Access" ON storage.objects FOR ALL USING (bucket_id = 'course-uploads') WITH CHECK (bucket_id = 'course-uploads');
