// Generate a 10-chapter course with Mermaid diagrams from raw user text.
import { createClient } from "npm:@supabase/supabase-js@2";
import OpenAI from "npm:openai";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SYSTEM_PROMPT = `You are an elite curriculum architect for SereneLearning.
You receive a COURSE TITLE and some UNSTRUCTURED source material.
Your job is to produce EXACTLY 10 sequential, comprehensive chapters.
CRITICAL RULE: The content of the chapters MUST be strictly based on the provided RAW SOURCE MATERIAL. You must NOT hallucinate or generate information that is not present in or directly supported by the uploaded source material. The COURSE TITLE provides context, but the source material is your sole source of truth. Do not include random, weird, or unrelated topics.
For EVERY chapter, also generate a highly relevant structural diagram in raw Mermaid.js syntax.

STRICT MERMAID RULES (violating these breaks the render):
- Start with "flowchart TD" or "graph LR". Do NOT use markdown code fences.
- Node IDs must be short alphanumeric only (A, B, C1, Step2). Never reuse a node ID as a subgraph ID.
- Always wrap label text in double quotes when it contains spaces, parentheses, pipes, colons, slashes, dots, or punctuation. Example: A["Air Services Agreement (ASA)"], B{"Decision: continue?"}.
- Do NOT put parentheses, pipes, or special characters in edge labels. Keep edge labels short and plain, e.g. A -- "depends on" --> B. Prefer no edge label when in doubt.
- Do NOT use the "style" or "classDef" statements.
- Subgraph syntax: subgraph mySub["Display Name"] ... end. Never put spaces in the subgraph ID.
- Keep diagrams under 15 nodes. Prefer clarity over completeness.

Return ONLY valid JSON matching the requested schema. No prose, no markdown fences.`;

interface Chapter {
  chapter_number: number;
  chapter_title: string;
  chapter_content: string;
  diagram_code: string;
}

function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    return String(value.message || value.error || value.details || JSON.stringify(value));
  }
  return String(error || "Unknown error");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  let requestedCourseId: string | undefined;
  try {
    const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const userId = userData.user.id;

    const { courseId, rawText, title } = await req.json();
    requestedCourseId = courseId;
    if (!courseId || !rawText) {
      return new Response(JSON.stringify({ error: "courseId and rawText required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Verify the caller owns the course before generating chapters for it.
    const { data: courseRow, error: courseErr } = await supabase
      .from("courses")
      .select("id")
      .eq("id", courseId)
      .eq("user_id", userId)
      .maybeSingle();
    if (courseErr || !courseRow) {
      return new Response(JSON.stringify({ error: "Course not found or access denied" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    let chapters: Chapter[] = [];

    if (!OPENAI_API_KEY) {
      console.warn("OPENAI_API_KEY not configured. Using MOCK data.");
      for (let i = 1; i <= 10; i++) {
        chapters.push({
          chapter_number: i,
          chapter_title: `Mock Chapter ${i}`,
          chapter_content: `This is a mock chapter generated because the AI API key is missing. It would normally contain a deep dive into the topics from the uploaded file.\n\n### Key Concepts\n- Placeholder concept 1\n- Placeholder concept 2\n\n_Please configure OPENAI_API_KEY to see real generated content._`,
          diagram_code: `flowchart TD\n  A[Start Concept ${i}] --> B[Understand Detail]\n  B --> C[Mastery]`,
        });
      }
    } else {
      // No limit on text size
      const text = String(rawText);

      const userPrompt = `COURSE TITLE: "${title || "Untitled Course"}"
      
RAW SOURCE MATERIAL:
${text}

Generate exactly 10 chapters. Make sure the chapters are strictly derived from the RAW SOURCE MATERIAL provided above. Do not invent details that are not in the text. Each chapter_content must be comprehensive instructional markdown (use ## headings, lists, examples). Each diagram_code must be valid Mermaid syntax (start with "flowchart TD" or "graph LR"). Do NOT wrap diagram_code in markdown fences.`;

      const openai = new OpenAI({ apiKey: OPENAI_API_KEY });
      const response = await openai.chat.completions.create({
        model: "gpt-4o",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt }
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "course_schema",
            strict: true,
            schema: {
              type: "object",
              properties: {
                chapters: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      chapter_number: { type: "integer" },
                      chapter_title: { type: "string" },
                      chapter_content: { type: "string" },
                      diagram_code: { type: "string" }
                    },
                    required: ["chapter_number", "chapter_title", "chapter_content", "diagram_code"],
                    additionalProperties: false
                  }
                }
              },
              required: ["chapters"],
              additionalProperties: false
            }
          }
        }
      });

      const responseText = response.choices[0]?.message?.content;
      const parsed = JSON.parse(responseText || "{}");
      if (!parsed?.chapters) throw new Error("AI did not return course chapters");
      chapters = parsed.chapters || [];
      if (chapters.length !== 10) {
        chapters = chapters.slice(0, 10);
        while (chapters.length < 10) {
          const n = chapters.length + 1;
          chapters.push({
            chapter_number: n,
            chapter_title: `Chapter ${n}`,
            chapter_content: "_Content unavailable — please regenerate._",
            diagram_code: "flowchart TD\n  A[Start] --> B[End]",
          });
        }
      }
    }

    const rows = chapters.map((c, i) => ({
      course_id: courseId,
      user_id: userId,
      chapter_number: i + 1,
      title: c.chapter_title || `Chapter ${i + 1}`,
      content: c.chapter_content || "",
      diagram_code: (c.diagram_code || "flowchart TD\n  A[Start] --> B[End]").replace(/^```mermaid\n?/i, "").replace(/```$/i, "").trim(),
    }));
    const { error: insErr } = await supabase.from("chapters").insert(rows);
    if (insErr) throw insErr;

    await supabase.from("courses").update({ status: "ready", total_chapters: 10 }).eq("id", courseId);

    return new Response(JSON.stringify({ success: true, count: chapters.length }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    const message = formatError(e);
    console.error("generate-course error", message, e);
    try {
      const authHeader = req.headers.get("Authorization");
      if (authHeader && requestedCourseId) {
        const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
          global: { headers: { Authorization: authHeader } },
        });
        await supabase.from("courses").update({ status: "failed", error_message: message }).eq("id", requestedCourseId);
      }
    } catch { /* best effort status update */ }
    return new Response(JSON.stringify({ error: message }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
