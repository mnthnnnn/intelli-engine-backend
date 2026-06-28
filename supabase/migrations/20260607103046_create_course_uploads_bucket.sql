INSERT INTO storage.buckets (id, name, public) VALUES ('course-uploads', 'course-uploads', true) ON CONFLICT (id) DO NOTHING;
CREATE POLICY "Public Access" ON storage.objects FOR ALL USING (bucket_id = 'course-uploads') WITH CHECK (bucket_id = 'course-uploads');
