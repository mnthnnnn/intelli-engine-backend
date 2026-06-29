import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import OpenAI from "https://esm.sh/openai@4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error || "Unknown error");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
    if (!OPENAI_API_KEY) throw new Error("OPENAI_API_KEY not configured");

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const { courseId, chapterNumber, history, message } = await req.json();
    if (!courseId || typeof chapterNumber !== "number" || !message) {
      return new Response(JSON.stringify({ error: "courseId, chapterNumber, and message required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Verify course access and fetch course title
    const { data: courseRow, error: courseErr } = await supabase
      .from("courses")
      .select("title")
      .eq("id", courseId)
      .eq("user_id", userData.user.id)
      .maybeSingle();

    if (courseErr || !courseRow) {
      return new Response(JSON.stringify({ error: "Course not found or access denied" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Fetch the specific chapter context
    const { data: chapterRow, error: chapterErr } = await supabase
      .from("chapters")
      .select("title, content")
      .eq("course_id", courseId)
      .eq("chapter_number", chapterNumber)
      .maybeSingle();

    if (chapterErr || !chapterRow) {
      return new Response(JSON.stringify({ error: "Chapter not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const openai = new OpenAI({ apiKey: OPENAI_API_KEY });

    const systemPrompt = `You are a friendly, casual tutor for a course titled "${courseRow.title}".
The student is currently studying Chapter ${chapterNumber}: "${chapterRow.title}".

CHAPTER CONTENT CONTEXT:
${chapterRow.content.slice(0, 15000)}

CRITICAL RULES FOR RESPONDING:
1. Keep it EXTREMELY short and brief. Do not write essays or long lists.
2. Use simple, everyday human language. Explain it like you would to a friend in a quick text message.
3. NO academic jargon or robotic breakdowns unless specifically requested.
4. Provide the easiest possible explanation based ONLY on the chapter context provided.`;

    // Construct the messages array
    const messages = [
      { role: "system", content: systemPrompt },
      ...(Array.isArray(history) ? history : []),
      { role: "user", content: message }
    ];

    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: messages as any,
      stream: true,
    });

    const stream = new ReadableStream({
      async start(controller) {
        for await (const chunk of response) {
          const content = chunk.choices[0]?.delta?.content || "";
          if (content) controller.enqueue(new TextEncoder().encode(content));
        }
        controller.close();
      }
    });

    return new Response(stream, { headers: { ...corsHeaders, "Content-Type": "text/plain" } });
  } catch (e: any) {
    return new Response(JSON.stringify({ error: formatError(e) }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
