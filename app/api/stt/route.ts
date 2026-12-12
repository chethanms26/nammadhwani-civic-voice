import { NextRequest, NextResponse } from "next/server";
import { ENABLE_SARVAM } from "@/lib/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text";
const SARVAM_STT_MODEL = "saaras:v4";
const TIMEOUT_MS = 5000;

export async function POST(req: NextRequest) {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  if (!ENABLE_SARVAM || !apiKey) {
    return NextResponse.json({ error: "Sarvam STT is not enabled." }, { status: 503 });
  }

  try {
    const incoming = await req.formData();
    const audioEntry = incoming.get("file") ?? incoming.get("audio");
    if (!(audioEntry instanceof File) || audioEntry.size === 0) {
      return NextResponse.json({ error: "Audio file is required." }, { status: 400 });
    }
    const languageCode = String(incoming.get("languageCode") ?? "unknown").trim() || "unknown";

    const upstreamForm = new FormData();
    upstreamForm.append("file", audioEntry, audioEntry.name || "report.webm");
    upstreamForm.append("model", SARVAM_STT_MODEL);
    upstreamForm.append("mode", "transcribe");
    upstreamForm.append("language_code", languageCode);

    const res = await fetch(SARVAM_STT_URL, {
      method: "POST",
      headers: {
        "api-subscription-key": apiKey,
      },
      body: upstreamForm,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error("Sarvam STT upstream error:", res.status, detail);
      return NextResponse.json({ error: "Sarvam STT request failed." }, { status: 502 });
    }

    const data = (await res.json()) as { transcript?: string; language_code?: string };
    return NextResponse.json({
      transcript: typeof data.transcript === "string" ? data.transcript : "",
      languageCode: typeof data.language_code === "string" ? data.language_code : languageCode,
    });
  } catch (err) {
    console.error("/api/stt error:", err);
    return NextResponse.json({ error: "Sarvam STT unavailable." }, { status: 502 });
  }
}
