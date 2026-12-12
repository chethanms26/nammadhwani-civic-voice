import { NextRequest, NextResponse } from "next/server";
import { P3B_REFINE_ENABLED } from "@/lib/flags";
import { refineTicketFallback, refineTicketWithGemini } from "@/lib/refine";
import { readTickets, withLock, writeTickets } from "@/lib/store";
import type { AnalyzerMode, Lang, Ticket } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LANGS: Lang[] = ["en", "kn", "hi", "ta"];

interface RefineBody {
  ticketId?: string;
  instruction?: string;
  language?: string;
  ticketSnapshot?: Ticket;
}

export async function POST(req: NextRequest) {
  if (!P3B_REFINE_ENABLED) {
    return NextResponse.json({ error: "Voice refinement feature is disabled." }, { status: 404 });
  }
  try {
    const body = (await req.json()) as RefineBody;
    const ticketId = String(body.ticketId ?? "").trim();
    const instruction = String(body.instruction ?? "").trim().slice(0, 600);
    if (!ticketId || !instruction) {
      return NextResponse.json({ error: "ticketId and instruction are required." }, { status: 400 });
    }
    const langRaw = String(body.language ?? "en");
    const language: Lang = LANGS.includes(langRaw as Lang) ? (langRaw as Lang) : "en";

    const apiKey = process.env.GEMINI_API_KEY?.trim();

    const out = await withLock(async () => {
      const tickets = await readTickets();
      const idx = tickets.findIndex((t) => t.ticketId === ticketId);
      const baseTicket = idx >= 0 ? tickets[idx] : body.ticketSnapshot;
      if (!baseTicket) return null;

      let mode: AnalyzerMode = "demo";
      let refined;
      if (apiKey) {
        try {
          refined = await refineTicketWithGemini(baseTicket, instruction, language, apiKey);
          mode = "live";
        } catch (err) {
          console.error("Gemini refine failed, using fallback:", err);
          refined = refineTicketFallback(baseTicket, instruction, language);
          mode = "fallback";
        }
      } else {
        refined = refineTicketFallback(baseTicket, instruction, language);
      }

      if (idx >= 0) {
        tickets[idx] = refined.ticket;
        await writeTickets(tickets);
      }
      return { ...refined, mode };
    });

    if (!out) {
      return NextResponse.json({ error: `Ticket ${ticketId} not found.` }, { status: 404 });
    }
    return NextResponse.json(out);
  } catch (err) {
    console.error("/api/refine error:", err);
    return NextResponse.json({ error: "Could not refine ticket." }, { status: 500 });
  }
}
