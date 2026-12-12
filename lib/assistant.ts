import { GoogleGenAI } from "@google/genai";
import type { WardRecord } from "./store";
import { DEPARTMENT_BY_CATEGORY, type Category, type Lang, type Ticket } from "./types";

export interface AssistantResponse {
  answer: string;
  kind: "status" | "department" | "ward" | "summary" | "general";
  matchedTicketId?: string;
}

const DEPT_KEYWORDS: Array<{ category: Category; words: string[] }> = [
  { category: "Streetlight Outage", words: ["streetlight", "street light", "lamp", "light", "ದೀಪ", "लाइट", "बत्ती", "விளக்கு"] },
  { category: "Garbage / Sanitation", words: ["garbage", "trash", "waste", "sanitation", "bin", "ಕಸ", "कचरा", "குப்பை"] },
  { category: "Live Electrical Hazard", words: ["live wire", "electric", "wire", "shock", "transformer", "ತಂತಿ", "ವಿದ್ಯುತ್", "बिजली", "तार", "மின்"] },
  { category: "Water / Drainage Leak", words: ["water", "leak", "drain", "sewage", "manhole", "pipe", "ನೀರು", "ಚರಂಡಿ", "पानी", "नाली", "நீர்"] },
  { category: "Pothole / Road Damage", words: ["pothole", "road", "asphalt", "street repair", "ಗುಂಡಿ", "ರಸ್ತೆ", "गड्ढा", "सड़क", "சாலை"] },
];

function formatTicketStatus(t: Ticket): string {
  const disputeNote = t.disputed ? " (DISPUTED — reopened)" : "";
  const slaNote = t.slaHours ? `, ${t.slaHours}h SLA` : "";
  return `Ticket ${t.ticketId} (${t.category} at ${t.landmark}) is currently ${t.status}${disputeNote}. Hazard: ${t.hazardLevel}${slaNote}, Ward ${t.wardInfo.wardNo} ${t.wardInfo.wardName}, ${t.reportCount} report${t.reportCount === 1 ? "" : "s"}.`;
}

/** Deterministic civic Q&A + voice status check from wards.json and active tickets (no API key required). */
export function answerCivicQuestionFallback(
  question: string,
  tickets: Ticket[],
  wards: WardRecord[],
  activeTicketId?: string,
): AssistantResponse {
  const q = question.trim();
  const lower = q.toLowerCase();

  // 1. Direct ticket ID or 4-digit suffix lookup
  const fullIdMatch = q.match(/BBMP-\d{4}-\d+/i);
  if (fullIdMatch) {
    const found = tickets.find((t) => t.ticketId.toUpperCase() === fullIdMatch[0].toUpperCase());
    if (found) return { answer: formatTicketStatus(found), kind: "status", matchedTicketId: found.ticketId };
  }
  const shortNumMatch = q.match(/\b(\d{4,5})\b/);
  if (shortNumMatch && /(status|ticket|check|track|ಸ್ಥಿತಿ|ಸ್ಟೇಟಸ್|स्टेटस|स्थिति)/i.test(lower)) {
    const found = tickets.find((t) => t.ticketId.endsWith(`-${shortNumMatch[1]}`));
    if (found) return { answer: formatTicketStatus(found), kind: "status", matchedTicketId: found.ticketId };
  }

  // 2. Department lookup from category keywords
  const deptHit = DEPT_KEYWORDS.find((d) => d.words.some((w) => lower.includes(w.toLowerCase())));
  if (deptHit && /(department|handles|handle|office|who|which|ಇಲಾಖೆ|ವಿಭಾಗ|विभाग|कौन|துறை)/i.test(lower)) {
    const dept = DEPARTMENT_BY_CATEGORY[deptHit.category];
    const activeCount = tickets.filter((t) => t.category === deptHit.category && t.status !== "RESOLVED").length;
    return {
      answer: `${dept} handles ${deptHit.category} complaints (illustrative civic routing). Currently ${activeCount} active ticket${activeCount === 1 ? "" : "s"} in this category.`,
      kind: "department",
    };
  }

  // 3. Status check for current / active ticket or area
  if (/(status|my ticket|my complaint|progress|resolved|fixed|update|ಸ್ಥಿತಿ|ಸ್ಟೇಟಸ್|ದೂರು|स्टेटस|शिकायत|நிலை)/i.test(lower)) {
    if (activeTicketId) {
      const active = tickets.find((t) => t.ticketId === activeTicketId);
      if (active) return { answer: formatTicketStatus(active), kind: "status", matchedTicketId: active.ticketId };
    }
    const wardTicket = tickets.find((t) => lower.includes(t.wardInfo.wardName.toLowerCase()));
    if (wardTicket) {
      return { answer: formatTicketStatus(wardTicket), kind: "status", matchedTicketId: wardTicket.ticketId };
    }
    if (tickets.length > 0) {
      const latest = [...tickets].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      return { answer: formatTicketStatus(latest), kind: "status", matchedTicketId: latest.ticketId };
    }
    return { answer: "No active tickets found yet.", kind: "status" };
  }

  // 4. Ward lookup from wards.json (illustrative civic routing)
  const matchedWard = wards.find(
    (w) => lower.includes(w.wardName.toLowerCase()) || new RegExp(`\\b${w.wardNo}\\b`).test(lower),
  );
  if (matchedWard) {
    const wardTickets = tickets.filter((t) => t.wardInfo.wardNo === matchedWard.wardNo && t.status !== "RESOLVED");
    return {
      answer: `Ward ${matchedWard.wardNo} (${matchedWard.wardName}, ${matchedWard.zone}): ${matchedWard.officer}, contact ${matchedWard.contact} (illustrative civic routing). Active tickets in this ward: ${wardTickets.length}.`,
      kind: "ward",
    };
  }

  // 5. Active tickets / critical summary
  if (/(how many|count|critical|open|active|tickets|issues|list|wards|ಎಷ್ಟು|कितने)/i.test(lower)) {
    const active = tickets.filter((t) => t.status !== "RESOLVED");
    const critical = active.filter((t) => t.hazardLevel === "CRITICAL");
    const disputed = active.filter((t) => t.disputed);
    return {
      answer: `There are ${active.length} active tickets (${critical.length} CRITICAL, ${disputed.length} DISPUTED) across ${wards.length} mapped Bengaluru wards.`,
      kind: "summary",
    };
  }

  // 6. Fallback category mention even without "department"
  if (deptHit) {
    const dept = DEPARTMENT_BY_CATEGORY[deptHit.category];
    return {
      answer: `${deptHit.category} issues are routed to ${dept} (illustrative civic routing).`,
      kind: "department",
    };
  }

  return {
    answer: `You can ask about a ticket status (e.g. "${activeTicketId ?? tickets[0]?.ticketId ?? "BBMP-2026-1042"}"), which department handles streetlights/garbage/potholes, or ward officer details for Indiranagar, Koramangala, or Jayanagar.`,
    kind: "general",
  };
}

export async function answerCivicQuestionWithGemini(
  question: string,
  tickets: Ticket[],
  wards: WardRecord[],
  activeTicketId: string | undefined,
  language: Lang,
  apiKey: string,
): Promise<AssistantResponse> {
  const fb = answerCivicQuestionFallback(question, tickets, wards, activeTicketId);
  const ai = new GoogleGenAI({ apiKey });
  const compactTickets = tickets.map((t) => ({
    ticketId: t.ticketId,
    category: t.category,
    status: t.status,
    disputed: Boolean(t.disputed),
    hazardLevel: t.hazardLevel,
    slaHours: t.slaHours,
    landmark: t.landmark,
    wardNo: t.wardInfo.wardNo,
    wardName: t.wardInfo.wardName,
    reportCount: t.reportCount,
  }));
  const prompt = [
    "Answer the citizen's civic question in 1-2 short sentences using ONLY the provided wards.json and active tickets data.",
    `Respond in language code: ${language}.`,
    `Active/current citizen ticketId: ${activeTicketId ?? "none"}.`,
    `Departments by category: ${JSON.stringify(DEPARTMENT_BY_CATEGORY)}`,
    `Wards (illustrative civic routing): ${JSON.stringify(wards)}`,
    `Tickets: ${JSON.stringify(compactTickets)}`,
    `Question: "${question}"`,
  ].join("\n");

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  });
  const text = response.text?.trim();
  return {
    answer: text || fb.answer,
    kind: fb.kind,
    matchedTicketId: fb.matchedTicketId,
  };
}
