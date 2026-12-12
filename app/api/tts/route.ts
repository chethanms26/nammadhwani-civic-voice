import { NextRequest, NextResponse } from "next/server";
import { ENABLE_SARVAM } from "@/lib/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech";
const SARVAM_TTS_MODEL = "bulbul:v4-flash";
const TIMEOUT_MS = 5000;

interface TtsBody {
  text?: string;
  languageCode?: string;
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  if (!ENABLE_SARVAM || !apiKey) {
    return NextResponse.json({ error: "Sarvam TTS is not enabled." }, { status: 503 });
  }

  try {
    const body = (await req.json()) as TtsBody;
    const text = String(body.text ?? "").trim().slice(0, 2500);
    if (!text) {
      return NextResponse.json({ error: "text is required." }, { status: 400 });
    }
    const languageCode = String(body.languageCode ?? "en-IN").trim() || "en-IN";

    const res = await fetch(SARVAM_TTS_URL, {
      method: "POST",
      headers: {
        "api-subscription-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text,
        language_code: languageCode,
        model: SARVAM_TTS_MODEL,
        output_audio_codec: "wav",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error("Sarvam TTS upstream error:", res.status, detail);
      return NextResponse.json({ error: "Sarvam TTS request failed." }, { status: 502 });
    }

    const data = (await res.json()) as { audios?: string[] };
    const b64 = data.audios?.[0];
    if (!b64) {
      return NextResponse.json({ error: "Empty audio response from Sarvam TTS." }, { status: 502 });
    }

    const audioBuffer = Buffer.from(b64, "base64");
    return new NextResponse(audioBuffer, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("/api/tts error:", err);
    return NextResponse.json({ error: "Sarvam TTS unavailable." }, { status: 502 });
  }
}
