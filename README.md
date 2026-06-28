# Backend Requirements

This document outlines the strict requirements for running and deploying the Supabase Serverless Backend.

## 1. Local Development Requirements
To run the backend on your own machine (for testing or offline development), you must have:
- **Docker Desktop:** Required to containerize and orchestrate the local Supabase environment (PostgreSQL database, Storage API, Edge Runtime).
- **Node.js (v18+) & NPM:** Required to run the Supabase CLI (`npx supabase`).

## 2. Cloud Deployment Requirements
To host the backend live on the internet, you must configure the following in your Supabase Cloud Dashboard:
- **Supabase Account & Project:** An active project created at supabase.com.
- **Storage Bucket:** A public storage bucket named exactly `course-uploads` must be created in the Storage tab to handle PDF/Video uploads.
- **Edge Function Secrets:** The Edge Functions require authentication to Google's AI servers. You must add the following secret in your Supabase Dashboard (Edge Functions -> Secrets):
  - `GEMINI_API_KEY`: An active API key from Google AI Studio. The API key must have access to `gemini-3.5-flash`.

## 3. Technology Stack
- **Database Engine:** PostgreSQL 15
- **Security:** PostgreSQL Row Level Security (RLS) Policies
- **Compute:** Deno Edge Functions
- **AI Integration:** `@google/generative-ai` SDK communicating with Google Gemini REST API.
