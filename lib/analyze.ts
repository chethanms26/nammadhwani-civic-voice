import { GoogleGenAI, Type, type Part } from "@google/genai";
import { CATEGORIES, LANG_META, type Analysis, type Category, type HazardLevel, type Lang, type Severity } from "./types";

export interface AnalyzeInput {
  candidateId: string;
  language: Lang;
  address: string;
  liveTranscript: string;
  audio: { mimeType: string; base64: string } | null;
  image: { mimeType: string; base64: string; fileName?: string } | null;
  simulateMismatch?: boolean;
}

const CATEGORY_LABELS: Record<Category, Record<Lang, string>> = {
  "Pothole / Road Damage": { en: "pothole / road damage", kn: "ಗುಂಡಿ / ರಸ್ತೆ ಹಾನಿ", hi: "गड्ढा / सड़क क्षति", ta: "குழி / சாலை சேதம்" },
  "Garbage / Sanitation": { en: "garbage / sanitation", kn: "ಕಸ / ನೈರ್ಮಲ್ಯ", hi: "कचरा / स्वच्छता", ta: "குப்பை / சுகாதாரம்" },
  "Streetlight Outage": { en: "streetlight outage", kn: "ಬೀದಿ ದೀಪ ಕೆಟ್ಟಿದೆ", hi: "स्ट्रीट लाइट बंद", ta: "தெருவிளக்கு எரியவில்லை" },
  "Live Electrical Hazard": { en: "live electrical hazard", kn: "ಅಪಾಯಕಾರಿ ವಿದ್ಯುತ್ ತಂತಿ", hi: "खतरनाक बिजली का तार", ta: "ஆபத்தான மின் அபாயம்" },
  "Water / Drainage Leak": { en: "water / drainage leak", kn: "ನೀರು / ಚರಂಡಿ ಸೋರಿಕೆ", hi: "पानी / नाली रिसाव", ta: "நீர் / வடிகால் கசிவு" },
};

const REPLY: Record<Lang, (cat: string, place: string, id: string) => string> = {
  en: (c, p, id) => `Your complaint about ${c} near ${p} has been registered. Ticket number ${id}. The ward officer has been notified.`,
  kn: (c, p, id) => `ನಿಮ್ಮ ದೂರು ದಾಖಲಾಗಿದೆ. ${p} ಬಳಿ ${c} ಸಮಸ್ಯೆ. ಟಿಕೆಟ್ ಸಂಖ್ಯೆ ${id}. ವಾರ್ಡ್ ಅಧಿಕಾರಿಗೆ ತಿಳಿಸಲಾಗಿದೆ.`,
  hi: (c, p, id) => `आपकी शिकायत दर्ज हो गई है। ${p} के पास ${c} की समस्या। टिकट नंबर ${id}। वार्ड अधिकारी को सूचित कर दिया गया है।`,
  ta: (c, p, id) => `உங்கள் புகார் பதிவு செய்யப்பட்டது. ${p} அருகே ${c} பிரச்சனை. டிக்கெட் எண் ${id}. வார்டு அதிகாரிக்கு தெரிவிக்கப்பட்டது.`,
};

const KEYWORDS: Array<{ category: Category; words: string[] }> = [
  { category: "Live Electrical Hazard", words: ["live wire", "electric", "shock", "sparking", "spark", "transformer", "hanging wire", "ತಂತಿ", "ವಿದ್ಯುತ್", "तार", "बिजली", "करंट", "மின்", "கம்பி"] },
  { category: "Streetlight Outage", words: ["streetlight", "street light", "lamp", "light not", "dark", "ದೀಪ", "ಲೈಟ್", "बत्ती", "लाइट", "अंधेरा", "விளக்கு", "இருட்டு"] },
  { category: "Water / Drainage Leak", words: ["water", "leak", "drain", "sewage", "sewer", "overflow", "pipe", "ನೀರು", "ಚರಂಡಿ", "पानी", "नाली", "रिसाव", "நீர்", "கழிவுநீர்", "வடிகால்"] },
  { category: "Garbage / Sanitation", words: ["garbage", "trash", "waste", "rubbish", "dump", "smell", "ಕಸ", "कचरा", "गंदगी", "குப்பை"] },
  { category: "Pothole / Road Damage", words: ["pothole", "road", "crater", "crack", "ಗುಂಡಿ", "ರಸ್ತೆ", "गड्ढा", "सड़क", "குழி", "சாலை"] },
];

const BASE_SEVERITY: Record<Category, Severity> = {
  "Live Electrical Hazard": "High",
  "Pothole / Road Damage": "Medium",
  "Water / Drainage Leak": "Medium",
  "Garbage / Sanitation": "Medium",
  "Streetlight Outage": "Low",
};
const CRITICAL_WORDS = [
  "live wire", "sparking", "spark", "electrocution", "short circuit", "transformer", "hanging wire",
  "sinkhole", "collapsed", "open manhole", "manhole", "fire", "critical", "emergency",
  "ತಂತಿ", "ವಿದ್ಯುತ್", "ಬೆಂಕಿ", "बिजली", "करंट", "आग", "மின்", "தீ",
];
const URGENT = [
  "danger", "accident", "urgent", "deep", "injur", "fell", "flood", "overflow", "broken", "blocked", "huge",
  "ಅಪಾಯ", "ಗಾಯ", "खतरा", "दुर्घटना", "ஆபத்து",
];
const MISMATCH_FILENAME_RE = /mismatch|blank|wall|unrelated|wrong|fake/i;

const HIGH_ADVISORIES: Record<Category, string> = {
  "Live Electrical Hazard": "Keep a safe distance from the electrical installation and alert nearby pedestrians.",
  "Pothole / Road Damage": "Slow down near the damaged stretch and watch for two-wheelers, especially after dark.",
  "Water / Drainage Leak": "Avoid wading through overflowing water and keep children away from open drains.",
  "Garbage / Sanitation": "Avoid direct contact with accumulated waste and keep clear of stray animals nearby.",
  "Streetlight Outage": "Use a flashlight after dark and stick to well-lit pedestrian paths.",
};

export function isCategory(v: unknown): v is Category {
  return typeof v === "string" && (CATEGORIES as readonly string[]).includes(v);
}
function isSeverity(v: unknown): v is Severity {
  return v === "High" || v === "Medium" || v === "Low";
}
function isHazardLevel(v: unknown): v is HazardLevel {
  return v === "LOW" || v === "MEDIUM" || v === "HIGH" || v === "CRITICAL";
}

function deriveHazardLevel(category: Category, text: string): HazardLevel {
  if (category === "Live Electrical Hazard" || CRITICAL_WORDS.some((w) => text.includes(w))) {
    return "CRITICAL";
  }
  if (URGENT.some((w) => text.includes(w))) {
    return "HIGH";
  }
  if (category === "Streetlight Outage" || BASE_SEVERITY[category] === "Low") {
    return "LOW";
  }
  return "MEDIUM";
}

function deriveSafetyAdvisory(category: Category, hazardLevel: HazardLevel): string | null {
  if (hazardLevel === "CRITICAL") {
    if (category === "Live Electrical Hazard") {
      return "Stay at least 10 meters away from fallen or sparking wires. Do not touch nearby metal poles or puddles.";
    }
    return "Keep clear of the hazard zone, warn oncoming commuters, and avoid walking or driving over the damaged spot.";
  }
  if (hazardLevel === "HIGH") {
    return HIGH_ADVISORIES[category];
  }
  return null;
}

function verifyPhotoOffline(input: AnalyzeInput): { isVerified: boolean; verificationNote: string } {
  if (!input.image) {
    return {
      isVerified: true,
      verificationNote: "No photo attached; complaint logged from voice and location details.",
    };
  }
  if (input.simulateMismatch || MISMATCH_FILENAME_RE.test(input.image.fileName ?? "")) {
    return {
      isVerified: false,
      verificationNote: "Photo appears to show a blank wall or unrelated object that contradicts the spoken complaint.",
    };
  }
  return {
    isVerified: true,
    verificationNote: "Photo attached and accepted by offline verification.",
  };
}

/** Deterministic analyzer: no network, no keys. */
export function analyzeFallback(input: AnalyzeInput): Analysis {
  const text = input.liveTranscript.toLowerCase();
  const hit = KEYWORDS.find((k) => k.words.some((w) => text.includes(w.toLowerCase())));
  const category: Category = hit?.category ?? "Pothole / Road Damage";
  const hazardLevel = deriveHazardLevel(category, text);
  const severity: Severity =
    hazardLevel === "CRITICAL" || hazardLevel === "HIGH"
      ? "High"
      : hazardLevel === "MEDIUM"
        ? "Medium"
        : "Low";
  const safetyAdvisory = deriveSafetyAdvisory(category, hazardLevel);
  const { isVerified, verificationNote } = verifyPhotoOffline(input);
  const landmark = input.address.trim() || "the reported location";
  const id = input.candidateId;
  const label = CATEGORY_LABELS[category].en;
  const detail = input.liveTranscript.trim()
    ? ` Citizen's description: "${input.liveTranscript.trim().slice(0, 300)}".`
    : "";
  return {
    ticketId: id,
    category,
    severity,
    landmark,
    formalEnglishComplaint:
      `Respected Sir/Madam, I wish to report a ${label} issue near ${landmark}, Bengaluru. ` +
      `The problem is affecting public safety and convenience.${detail} ` +
      `Kindly arrange for prompt inspection and resolution. Reference ticket: ${id}.`,
    regionalConfirmationReply: REPLY[input.language](CATEGORY_LABELS[category][input.language], landmark, id),
    isVerified,
    verificationNote,
    hazardLevel,
    safetyAdvisory,
    citizenTranscript: input.liveTranscript.trim() || undefined,
  };
}

export async function analyzeWithGemini(input: AnalyzeInput, apiKey: string): Promise<Analysis> {
  const ai = new GoogleGenAI({ apiKey });
  const langName = LANG_META[input.language].name;
  const prompt = [
    "You are a civic-complaint assistant for Bengaluru (BBMP).",
    "A citizen reported a local issue by voice (audio attached, may be in Kannada, Hindi, Tamil, English or mixed) and optionally a photo.",
    `Browser live transcript (may be empty or inaccurate): "${input.liveTranscript}"`,
    `Reverse-geocoded location: "${input.address}"`,
    `Use this ticket ID exactly: ${input.candidateId}`,
    "Return JSON only. category must be one of the allowed values; severity High (danger to life, live wires, deep potholes on busy roads), Medium, or Low.",
    "landmark: a short human-readable landmark/address.",
    "formalEnglishComplaint: a polite formal complaint letter body in English, 3-4 sentences, mentioning the ticket ID.",
    `regionalConfirmationReply: a 1-2 sentence spoken confirmation written in ${langName} (native script), mentioning the category, landmark and ticket ID.`,
    "isVerified: boolean. If a photo is attached and clearly contradicts the spoken complaint (e.g., blank wall, indoor desk, selfie, unrelated object), set isVerified to false. If no photo is attached or the photo matches/plausibly relates to the complaint, set isVerified to true.",
    "verificationNote: a concise 1-sentence explanation for isVerified (if false, state what mismatch was observed in the photo).",
    'hazardLevel: one of "LOW", "MEDIUM", "HIGH", or "CRITICAL" (CRITICAL for immediate life-safety threats like live/sparking wires, open manholes, or collapsed roads).',
    "safetyAdvisory: a concise 1-sentence citizen safety instruction if hazardLevel is HIGH or CRITICAL (or immediate caution is needed), otherwise null.",
    `citizenTranscript: short transcript of what the citizen spoke in ${langName} (native script if applicable).`,
  ].join("\n");

  const parts: Part[] = [{ text: prompt }];
  if (input.audio) parts.push({ inlineData: { mimeType: input.audio.mimeType, data: input.audio.base64 } });
  if (input.image) parts.push({ inlineData: { mimeType: input.image.mimeType, data: input.image.base64 } });

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts }],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          ticketId: { type: Type.STRING },
          category: { type: Type.STRING, enum: [...CATEGORIES] },
          severity: { type: Type.STRING, enum: ["High", "Medium", "Low"] },
          landmark: { type: Type.STRING },
          formalEnglishComplaint: { type: Type.STRING },
          regionalConfirmationReply: { type: Type.STRING },
          isVerified: { type: Type.BOOLEAN },
          verificationNote: { type: Type.STRING },
          hazardLevel: { type: Type.STRING, enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"] },
          safetyAdvisory: { type: Type.STRING, nullable: true },
          citizenTranscript: { type: Type.STRING, nullable: true },
        },
        required: [
          "ticketId",
          "category",
          "severity",
          "landmark",
          "formalEnglishComplaint",
          "regionalConfirmationReply",
          "isVerified",
          "verificationNote",
          "hazardLevel",
          "safetyAdvisory",
        ],
      },
    },
  });

  const data = JSON.parse(response.text ?? "{}") as Record<string, unknown>;
  const fb = analyzeFallback(input);
  const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v.trim() : d);
  const safetyAdvisory =
    data.safetyAdvisory === null
      ? null
      : typeof data.safetyAdvisory === "string" && data.safetyAdvisory.trim()
        ? data.safetyAdvisory.trim()
        : fb.safetyAdvisory;
  return {
    ticketId: input.candidateId,
    category: isCategory(data.category) ? data.category : fb.category,
    severity: isSeverity(data.severity) ? data.severity : fb.severity,
    landmark: str(data.landmark, fb.landmark),
    formalEnglishComplaint: str(data.formalEnglishComplaint, fb.formalEnglishComplaint),
    regionalConfirmationReply: str(data.regionalConfirmationReply, fb.regionalConfirmationReply),
    isVerified: typeof data.isVerified === "boolean" ? data.isVerified : fb.isVerified,
    verificationNote: str(data.verificationNote, fb.verificationNote),
    hazardLevel: isHazardLevel(data.hazardLevel) ? data.hazardLevel : fb.hazardLevel,
    safetyAdvisory,
    citizenTranscript: typeof data.citizenTranscript === "string" && data.citizenTranscript.trim() ? data.citizenTranscript.trim() : fb.citizenTranscript,
  };
}
