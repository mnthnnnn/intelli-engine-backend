import { createClient } from "npm:@supabase/supabase-js@2";
import { GoogleGenerativeAI } from "npm:@google/generative-ai";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_AI_FILE_BYTES = 50 * 1024 * 1024;

function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    return String(value.message || value.error || value.details || JSON.stringify(value));
  }
  return String(error || "Unknown error");
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
    if (!GEMINI_API_KEY) {
      console.warn("GEMINI_API_KEY not configured. Using MOCK data.");
      return new Response(JSON.stringify({ text: "Mock extracted text from PDF. This is placeholder data because the AI API key is missing." }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const { path, fileName, mimeType, fileSize } = await req.json();
    if (!path || typeof path !== "string") throw new Error("path is required");
    if (!path.startsWith(`${userData.user.id}/`)) throw new Error("File access denied");
    if (Number(fileSize || 0) > MAX_AI_FILE_BYTES) {
      throw new Error("This file is too large for AI extraction. Please upload a smaller file or split large videos into shorter clips.");
    }

    const { data: fileBlob, error: downloadErr } = await supabase.storage.from("course-uploads").download(path);
    if (downloadErr || !fileBlob) throw downloadErr || new Error("Could not download uploaded file");
    if (fileBlob.size > MAX_AI_FILE_BYTES) {
      throw new Error("This file is too large for AI extraction. Please upload a smaller file or split large videos into shorter clips.");
    }

    const resolvedMime = mimeType || fileBlob.type || "application/octet-stream";
    const base64 = arrayBufferToBase64(await fileBlob.arrayBuffer());
    const filename = fileName || path.split("/").pop() || "uploaded-notes";

    const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({
      model: "gemini-3.5-flash",
      systemInstruction: "Extract study-ready source material from uploaded notes. Handle handwritten notes, scanned PDFs, photos, slides, documents, audio, and video. Return only clean extracted content: headings, transcript/visual notes, tables as markdown, formulas, and key points. Do not summarize away details."
    });

    const aiRes = await model.generateContent([
      `Extract all usable learning content from this file: ${filename}. If it is video or audio, include the transcript and visible slide/whiteboard text. If it is handwritten or scanned, OCR it carefully.`,
      { inlineData: { mimeType: resolvedMime, data: base64 } }
    ]);

    const text = aiRes.response.text().trim();
    if (text.length < 40) throw new Error("Could not extract enough readable content from this file.");

    return new Response(JSON.stringify({ text }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e: any) {
    if (e.message && e.message.includes("not found")) {
      try {
        const key = Deno.env.get("GEMINI_API_KEY");
        const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`);
        const listJson = await listRes.json();
        const models = (listJson.models || []).map((m: any) => m.name.replace('models/', '')).filter((n: string) => n.includes("flash") || n.includes("pro")).join(', ');
        return new Response(JSON.stringify({ error: `Model not found. Your API key only supports: ${models}` }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      } catch (err) {
        // fallback
      }
    }
    return new Response(JSON.stringify({ error: formatError(e) }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});