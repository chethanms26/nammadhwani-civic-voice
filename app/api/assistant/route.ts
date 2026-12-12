import { NextRequest, NextResponse } from "next/server";
import { answerCivicQuestionFallback, answerCivicQuestionWithGemini } from "@/lib/assistant";
import { P3B_REFINE_ENABLED } from "@/lib/flags";
import { readTickets, readWards } from "@/lib/store";
import type { AnalyzerMode, Lang, Ticket } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LANGS: Lang[] = ["en", "kn", "hi", "ta"];

interface AssistantBody {
  question?: string;
  language?: string;
  activeTicketId?: string;
  clientTickets?: Ticket[];
}

export async function POST(req: NextRequest) {
  if (!P3B_REFINE_ENABLED) {
    return NextResponse.json({ error: "Civic Q&A assistant is disabled." }, { status: 404 });
  }
  try {
    const body = (await req.json()) as AssistantBody;
    const question = String(body.question ?? "").trim().slice(0, 600);
    if (!question) {
      return NextResponse.json({ error: "Please enter or speak a question." }, { status: 400 });
    }
    const langRaw = String(body.language ?? "en");
    const language: Lang = LANGS.includes(langRaw as Lang) ? (langRaw as Lang) : "en";

    const [serverTickets, wards] = await Promise.all([readTickets(), readWards()]);
    const byId = new Map<string, Ticket>();
    for (const t of serverTickets) byId.set(t.ticketId, t);
    if (Array.isArray(body.clientTickets)) {
      for (const ct of body.clientTickets) {
        if (ct && typeof ct.ticketId === "string") byId.set(ct.ticketId, ct);
      }
    }
    const tickets = Array.from(byId.values());

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    let mode: AnalyzerMode = "demo";
    let result;
    if (apiKey) {
      try {
        result = await answerCivicQuestionWithGemini(
          question,
          tickets,
          wards,
          body.activeTicketId,
          language,
          apiKey,
        );
        mode = "live";
      } catch (err) {
        console.error("Gemini assistant failed, using fallback:", err);
        result = answerCivicQuestionFallback(question, tickets, wards, body.activeTicketId);
        mode = "fallback";
      }
    } else {
      result = answerCivicQuestionFallback(question, tickets, wards, body.activeTicketId);
    }

    return NextResponse.json({ ...result, mode });
  } catch (err) {
    console.error("/api/assistant error:", err);
    return NextResponse.json({ error: "Could not answer question." }, { status: 500 });
  }
}
