import { GoogleGenAI, Type } from "@google/genai";
import { isCategory } from "./analyze";
import { CATEGORIES, type Category, type HazardLevel, type Lang, type Severity, type Ticket } from "./types";

export interface RefineResult {
  ticket: Ticket;
  patchedFields: string[];
  reply: string;
}

const CATEGORY_PATTERNS: Array<{ category: Category; words: string[] }> = [
  { category: "Live Electrical Hazard", words: ["live wire", "electric", "spark", "transformer", "shock", "ತಂತಿ", "ವಿದ್ಯುತ್", "बिजली", "तार", "மின்"] },
  { category: "Streetlight Outage", words: ["streetlight", "street light", "lamp", "light", "ದೀಪ", "लाइट", "बत्ती", "விளக்கு"] },
  { category: "Water / Drainage Leak", words: ["water", "leak", "drain", "sewage", "manhole", "pipe", "ನೀರು", "ಚರಂಡಿ", "पानी", "नाली", "நீர்"] },
  { category: "Garbage / Sanitation", words: ["garbage", "trash", "waste", "sanitation", "ಕಸ", "कचरा", "குப்பை"] },
  { category: "Pothole / Road Damage", words: ["pothole", "road", "asphalt", "crater", "ಗುಂಡಿ", "ರಸ್ತೆ", "गड्ढा", "सड़क", "குழி"] },
];

function extractLandmarkPatch(instruction: string): string | null {
  const patterns = [
    /(?:change|update|set|move)\s+(?:the\s+)?(?:landmark|location|address)\s+(?:to|as)\s+(.+?)(?=\s+(?:and|aur|matte|pinne|mark|make|set|urgency|urgent|critical|high|medium|low|category|priority)\b|[.,;]|$)/i,
    /(?:landmark|location|address)\s*(?:na|ko|ku|to|is|:|=)\s+(.+?)(?=\s+(?:ge|ko|karo|kar\s+do|maadi|madi|madu|change|and|aur|matte|mark|make|urgent|critical|priority)\b|[.,;]|$)/i,
  ];
  for (const re of patterns) {
    const m = instruction.match(re);
    if (m && m[1]) {
      const cleaned = m[1]
        .trim()
        .replace(/\s+(?:ge|ko|na|karo|maadi|madi|madu)$/i, "")
        .replace(/^["']|["']$/g, "")
        .trim();
      if (cleaned.length >= 2) return cleaned.slice(0, 140);
    }
  }
  return null;
}

function extractHazardPatch(instruction: string): HazardLevel | null {
  const lower = instruction.toLowerCase();
  if (/(critical|emergency|life[- ]?threat|ತಕ್ಷಣ|ತುರ್ತು|अति\s*आवश्यक|आपात)/i.test(lower)) {
    return "CRITICAL";
  }
  if (/(urgent|high|serious|severe|danger|joragi|ಬೇಗ|ಅಪಾಯ|जल्दी|जरूरी|खतरा|அவசரம்)/i.test(lower)) {
    return "HIGH";
  }
  if (/(medium|moderate|normal)/i.test(lower)) {
    return "MEDIUM";
  }
  if (/(low|minor)/i.test(lower)) {
    return "LOW";
  }
  return null;
}

function hazardToSeverity(h: HazardLevel): Severity {
  if (h === "CRITICAL" || h === "HIGH") return "High";
  if (h === "MEDIUM") return "Medium";
  return "Low";
}

function hazardToSla(h: HazardLevel): number {
  if (h === "CRITICAL") return 24;
  if (h === "HIGH") return 48;
  if (h === "MEDIUM") return 72;
  return 120;
}

/** Deterministic code-switched/keyword ticket patcher with zero keys and zero network. */
export function refineTicketFallback(ticket: Ticket, instruction: string, language: Lang): RefineResult {
  const clean = instruction.trim();
  const patchedFields: string[] = [];
  const next: Ticket = { ...ticket, updatedAt: new Date().toISOString() };

  const newLandmark = extractLandmarkPatch(clean);
  if (newLandmark) {
    if (ticket.landmark && next.formalEnglishComplaint.includes(ticket.landmark)) {
      next.formalEnglishComplaint = next.formalEnglishComplaint.split(ticket.landmark).join(newLandmark);
    } else {
      next.formalEnglishComplaint = `${next.formalEnglishComplaint} Updated landmark: ${newLandmark}.`;
    }
    next.landmark = newLandmark;
    patchedFields.push("landmark");
  }

  const newHazard = extractHazardPatch(clean);
  if (newHazard) {
    next.hazardLevel = newHazard;
    next.severity = hazardToSeverity(newHazard);
    next.slaHours = hazardToSla(newHazard);
    if ((newHazard === "CRITICAL" || newHazard === "HIGH") && !next.safetyAdvisory) {
      next.safetyAdvisory =
        newHazard === "CRITICAL"
          ? "Urgent civic hazard escalated by citizen. Keep clear of the spot until resolved."
          : "Marked urgent by citizen. Exercise caution near the affected stretch.";
    }
    patchedFields.push("hazardLevel", "severity", "slaHours");
  }

  if (/(category|issue|problem|type|actually|badal|ಬದಲ|बदल)/i.test(clean)) {
    const lower = clean.toLowerCase();
    const catHit = CATEGORY_PATTERNS.find((c) => c.words.some((w) => lower.includes(w.toLowerCase())));
    if (catHit && catHit.category !== next.category) {
      next.category = catHit.category;
      patchedFields.push("category");
    }
  }

  if (patchedFields.length === 0 && clean) {
    next.formalEnglishComplaint = `${next.formalEnglishComplaint} Citizen refinement: "${clean.slice(0, 200)}".`;
    patchedFields.push("formalEnglishComplaint");
  }

  const summaryEn =
    patchedFields.length > 0
      ? `Updated ${ticket.ticketId} (${patchedFields.join(", ")}). Landmark: ${next.landmark}, hazard: ${next.hazardLevel}.`
      : `Ticket ${ticket.ticketId} unchanged.`;

  const replyByLang: Record<Lang, string> = {
    en: summaryEn,
    kn: `ಟಿಕೆಟ್ ${ticket.ticketId} ನವೀಕರಿಸಲಾಗಿದೆ. ಗುರುತು: ${next.landmark}, ತೀವ್ರತೆ: ${next.hazardLevel}.`,
    hi: `टिकट ${ticket.ticketId} अपडेट हो गया है। स्थान: ${next.landmark}, स्तर: ${next.hazardLevel}।`,
    ta: `டிக்கெட் ${ticket.ticketId} புதுப்பிக்கப்பட்டது. இடம்: ${next.landmark}, நிலை: ${next.hazardLevel}.`,
  };

  return {
    ticket: next,
    patchedFields,
    reply: replyByLang[language] ?? summaryEn,
  };
}

export async function refineTicketWithGemini(
  ticket: Ticket,
  instruction: string,
  language: Lang,
  apiKey: string,
): Promise<RefineResult> {
  const fb = refineTicketFallback(ticket, instruction, language);
  const ai = new GoogleGenAI({ apiKey });
  const prompt = [
    "You patch an existing Bengaluru civic ticket JSON based on a citizen's spoken follow-up (may be English or code-switched Kannada/Hindi/Tamil + English).",
    `Current ticket: ${JSON.stringify({
      ticketId: ticket.ticketId,
      category: ticket.category,
      severity: ticket.severity,
      hazardLevel: ticket.hazardLevel,
      landmark: ticket.landmark,
      formalEnglishComplaint: ticket.formalEnglishComplaint,
    })}`,
    `Citizen follow-up instruction: "${instruction}"`,
    "Return JSON only with updated fields. Keep unchanged fields as they are.",
  ].join("\n");

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          landmark: { type: Type.STRING },
          category: { type: Type.STRING, enum: [...CATEGORIES] },
          hazardLevel: { type: Type.STRING, enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"] },
          formalEnglishComplaint: { type: Type.STRING },
          reply: { type: Type.STRING },
        },
        required: ["landmark", "category", "hazardLevel", "formalEnglishComplaint", "reply"],
      },
    },
  });

  const data = JSON.parse(response.text ?? "{}") as Record<string, unknown>;
  const next: Ticket = { ...fb.ticket, updatedAt: new Date().toISOString() };
  const patchedFields = new Set<string>(fb.patchedFields);

  if (typeof data.landmark === "string" && data.landmark.trim() && data.landmark.trim() !== ticket.landmark) {
    next.landmark = data.landmark.trim();
    patchedFields.add("landmark");
  }
  if (isCategory(data.category) && data.category !== ticket.category) {
    next.category = data.category;
    patchedFields.add("category");
  }
  const h = data.hazardLevel;
  if ((h === "LOW" || h === "MEDIUM" || h === "HIGH" || h === "CRITICAL") && h !== ticket.hazardLevel) {
    next.hazardLevel = h;
    next.severity = hazardToSeverity(h);
    next.slaHours = hazardToSla(h);
    patchedFields.add("hazardLevel");
    patchedFields.add("severity");
    patchedFields.add("slaHours");
  }
  if (typeof data.formalEnglishComplaint === "string" && data.formalEnglishComplaint.trim()) {
    next.formalEnglishComplaint = data.formalEnglishComplaint.trim();
  }
  const reply = typeof data.reply === "string" && data.reply.trim() ? data.reply.trim() : fb.reply;

  return {
    ticket: next,
    patchedFields: Array.from(patchedFields),
    reply,
  };
}
