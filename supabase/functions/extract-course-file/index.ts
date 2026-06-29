import { createClient } from "npm:@supabase/supabase-js@2";
import OpenAI from "npm:openai";
import { S3Client, GetObjectCommand } from "npm:@aws-sdk/client-s3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_AI_FILE_BYTES = 20 * 1024 * 1024; // OpenAI typical limit for direct payloads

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
    const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
    if (!OPENAI_API_KEY) {
      console.warn("OPENAI_API_KEY not configured. Using MOCK data.");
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

    const { path, fileName, mimeType } = await req.json();
    if (!path || typeof path !== "string") throw new Error("path is required");
    if (!path.startsWith(`${userData.user.id}/`)) throw new Error("File access denied");

    const client = new S3Client({
      region: Deno.env.get("AWS_REGION")!,
      credentials: {
        accessKeyId: Deno.env.get("AWS_ACCESS_KEY_ID")!,
        secretAccessKey: Deno.env.get("AWS_SECRET_ACCESS_KEY")!,
      },
    });

    const command = new GetObjectCommand({
      Bucket: Deno.env.get("AWS_S3_BUCKET")!,
      Key: path,
    });

    const s3Response = await client.send(command);
    if (!s3Response.Body) throw new Error("Could not download uploaded file from S3");

    const byteArray = await s3Response.Body.transformToByteArray();
    
    const resolvedMime = mimeType || s3Response.ContentType || "application/octet-stream";
    const base64 = arrayBufferToBase64(byteArray.buffer);
    const filename = fileName || path.split("/").pop() || "uploaded-notes";

    const openai = new OpenAI({ apiKey: OPENAI_API_KEY });
    
    // For images, we can pass it natively. For text/pdfs, we'll try to pass it in a similar way, 
    // but note that OpenAI's vision API officially supports images primarily in this format.
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      messages: [
        { 
          role: "system", 
          content: "Extract study-ready source material from uploaded notes. Handle handwritten notes, scanned PDFs, photos, slides, documents. Return only clean extracted content: headings, transcript/visual notes, tables as markdown, formulas, and key points. Do not summarize away details." 
        },
        {
          role: "user",
          content: [
            { type: "text", text: `Extract all usable learning content from this file: ${filename}. If it is handwritten or scanned, OCR it carefully.` },
            { type: "image_url", image_url: { url: `data:${resolvedMime};base64,${base64}` } }
          ]
        }
      ]
    });

    const text = response.choices[0]?.message?.content?.trim() || "";
    if (text.length < 40) throw new Error("Could not extract enough readable content from this file.");

    return new Response(JSON.stringify({ text }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e: any) {
    return new Response(JSON.stringify({ error: formatError(e) }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});