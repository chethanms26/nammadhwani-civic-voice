import { NextRequest, NextResponse } from "next/server";
import { analyzeFallback, analyzeWithGemini, type AnalyzeInput } from "@/lib/analyze";
import { P0_VERIFICATION_ENABLED } from "@/lib/flags";
import { haversineMeters } from "@/lib/geo";
import { findWard, newTicketId, readTickets, withLock, writeTickets } from "@/lib/store";
import type { AnalyzerMode, HazardLevel, Lang, PhotoMismatchError, ReportResponse, Ticket } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LANGS: Lang[] = ["en", "kn", "hi", "ta"];
const DUPLICATE_RADIUS_M = 100;
const CRITICAL_CLUSTER_THRESHOLD = 3;
const CRITICAL_SLA_HOURS = 24;
const HAZARD_RANK: Record<HazardLevel, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

function higherHazard(a: HazardLevel, b: HazardLevel): HazardLevel {
  return HAZARD_RANK[a] >= HAZARD_RANK[b] ? a : b;
}

function isActiveOpenStatus(status: Ticket["status"]): boolean {
  return status === "OPEN" || status === "Open" || status === "IN_PROGRESS";
}

async function fileToInline(entry: FormDataEntryValue | null, fallbackType: string) {
  if (!(entry instanceof File) || entry.size === 0) return null;
  const buf = Buffer.from(await entry.arrayBuffer());
  const mimeType = (entry.type || fallbackType).split(";")[0];
  return { mimeType, base64: buf.toString("base64"), fileName: entry.name };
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
      simulateMismatch: String(form.get("simulateMismatch") ?? "") === "true",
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

    if (P0_VERIFICATION_ENABLED && input.image && !analysis.isVerified) {
      const mismatchBody: PhotoMismatchError = {
        error: analysis.verificationNote || "Photo does not match the reported civic issue.",
        code: "PHOTO_MISMATCH",
        isVerified: false,
        verificationNote: analysis.verificationNote,
        spokenPrompt: "Please retake a clear photo of the issue.",
        mode,
      };
      return NextResponse.json(mismatchBody, { status: 422 });
    }

    const wardInfo = await findWard(lat, lng);
    const now = new Date().toISOString();

    const { ticket, merged, finalId } = await withLock(async () => {
      const tickets = await readTickets();
      const dup = tickets.find(
        (t) =>
          isActiveOpenStatus(t.status) &&
          t.category === analysis.category &&
          haversineMeters(lat, lng, t.lat, t.lng) <= DUPLICATE_RADIUS_M,
      );

      let target: Ticket;
      let isMerged = false;
      let id: string;

      if (dup) {
        dup.reportCount += 1;
        dup.updatedAt = now;
        dup.isVerified = analysis.isVerified;
        dup.verificationNote = analysis.verificationNote;
        dup.hazardLevel = higherHazard(dup.hazardLevel ?? "MEDIUM", analysis.hazardLevel);
        if (dup.hazardLevel === "CRITICAL" || dup.hazardLevel === "HIGH") {
          dup.severity = "High";
        }
        dup.safetyAdvisory = analysis.safetyAdvisory ?? dup.safetyAdvisory ?? null;
        if (!dup.citizenTranscript && (analysis.citizenTranscript || liveTranscript)) {
          dup.citizenTranscript = analysis.citizenTranscript || liveTranscript;
        }
        target = dup;
        isMerged = true;
        id = dup.ticketId;
      } else {
        id = tickets.some((t) => t.ticketId === analysis.ticketId) ? newTicketId(tickets) : analysis.ticketId;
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
          status: "OPEN",
          createdAt: now,
          updatedAt: now,
          isVerified: analysis.isVerified,
          verificationNote: analysis.verificationNote,
          hazardLevel: analysis.hazardLevel,
          safetyAdvisory: analysis.safetyAdvisory,
          slaHours: analysis.hazardLevel === "CRITICAL" ? CRITICAL_SLA_HOURS : undefined,
          citizenTranscript: analysis.citizenTranscript || liveTranscript || undefined,
        };
        tickets.push(created);
        target = created;
      }

      if (P0_VERIFICATION_ENABLED) {
        const clusterMembers = tickets.filter(
          (t) =>
            isActiveOpenStatus(t.status) &&
            haversineMeters(target.lat, target.lng, t.lat, t.lng) <= DUPLICATE_RADIUS_M,
        );
        const clusterReports = clusterMembers.reduce((sum, t) => sum + t.reportCount, 0);
        target.clusterReportCount = clusterReports;
        if (clusterReports >= CRITICAL_CLUSTER_THRESHOLD) {
          for (const member of clusterMembers) {
            member.hazardLevel = "CRITICAL";
            member.severity = "High";
            member.slaHours = CRITICAL_SLA_HOURS;
            member.clusterReportCount = clusterReports;
            member.safetyAdvisory =
              member.safetyAdvisory ??
              "Clustered civic hazard (3+ reports within 100m). Exercise caution and avoid this stretch until resolved.";
            member.updatedAt = now;
          }
        } else if (target.hazardLevel === "CRITICAL") {
          target.slaHours = CRITICAL_SLA_HOURS;
        }
      }

      await writeTickets(tickets);
      return { ticket: target, merged: isMerged, finalId: id };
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
