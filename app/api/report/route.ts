import { NextRequest, NextResponse } from "next/server";
import { analyzeFallback, analyzeWithGemini, type AnalyzeInput } from "@/lib/analyze";
import { haversineMeters } from "@/lib/geo";
import { findWard, newTicketId, readTickets, withLock, writeTickets } from "@/lib/store";
import type { AnalyzerMode, Lang, ReportResponse, Ticket } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LANGS: Lang[] = ["en", "kn", "hi", "ta"];
const DUPLICATE_RADIUS_M = 100;

async function fileToInline(entry: FormDataEntryValue | null, fallbackType: string) {
  if (!(entry instanceof File) || entry.size === 0) return null;
  const buf = Buffer.from(await entry.arrayBuffer());
  const mimeType = (entry.type || fallbackType).split(";")[0];
  return { mimeType, base64: buf.toString("base64") };
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const lat = Number(form.get("lat"));
    const lng = Number(form.get("lng"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return NextResponse.json({ error: "A valid location (lat/lng) is required." }, { status: 400 });
    }
    const langRaw = String(form.get("language") ?? "en");
    const language: Lang = LANGS.includes(langRaw as Lang) ? (langRaw as Lang) : "en";
    const address = String(form.get("address") ?? "").slice(0, 300);
    const liveTranscript = String(form.get("liveTranscript") ?? "").slice(0, 1000);

    const input: AnalyzeInput = {
      candidateId: newTicketId(await readTickets()),
      language,
      address,
      liveTranscript,
      audio: await fileToInline(form.get("audio"), "audio/webm"),
      image: await fileToInline(form.get("image"), "image/jpeg"),
    };

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    let mode: AnalyzerMode = "demo";
    let analysis;
    if (apiKey) {
      try {
        analysis = await analyzeWithGemini(input, apiKey);
        mode = "live";
      } catch (err) {
        console.error("Gemini analysis failed, using fallback:", err);
        analysis = analyzeFallback(input);
        mode = "fallback";
      }
    } else {
      analysis = analyzeFallback(input);
    }

    const wardInfo = await findWard(lat, lng);
    const now = new Date().toISOString();

    const { ticket, merged, finalId } = await withLock(async () => {
      const tickets = await readTickets();
      const dup = tickets.find(
        (t) =>
          t.status === "Open" &&
          t.category === analysis.category &&
          haversineMeters(lat, lng, t.lat, t.lng) <= DUPLICATE_RADIUS_M,
      );
      if (dup) {
        dup.reportCount += 1;
        dup.updatedAt = now;
        await writeTickets(tickets);
        return { ticket: dup, merged: true, finalId: dup.ticketId };
      }
      const id = tickets.some((t) => t.ticketId === analysis.ticketId) ? newTicketId(tickets) : analysis.ticketId;
      const created: Ticket = {
        ticketId: id,
        category: analysis.category,
        severity: analysis.severity,
        landmark: analysis.landmark,
        formalEnglishComplaint: analysis.formalEnglishComplaint.split(analysis.ticketId).join(id),
        regionalConfirmationReply: analysis.regionalConfirmationReply.split(analysis.ticketId).join(id),
        language,
        lat,
        lng,
        address,
        wardInfo,
        reportCount: 1,
        status: "Open",
        createdAt: now,
        updatedAt: now,
      };
      tickets.push(created);
      await writeTickets(tickets);
      return { ticket: created, merged: false, finalId: id };
    });

    const body: ReportResponse = {
      ticket,
      isDuplicateMerged: merged,
      regionalConfirmationReply: analysis.regionalConfirmationReply.split(analysis.ticketId).join(finalId),
      language,
      mode,
    };
    return NextResponse.json(body);
  } catch (err) {
    console.error("/api/report error:", err);
    return NextResponse.json({ error: "Could not process the report. Please try again." }, { status: 500 });
  }
}
