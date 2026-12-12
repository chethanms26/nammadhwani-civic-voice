import type { HazardLevel, Lang, Ticket } from "./types";

export type MissingType = "location" | "context";
export type ImmediateHazardType = "live_wire" | "open_manhole" | "sewage";

export interface ClarificationCheckInput {
  hasLocation: boolean;
  transcript: string;
  hasAudio: boolean;
  hasImage: boolean;
  clarifiedOnce: boolean;
  language: Lang;
}

export interface ClarificationCheckResult {
  needsClarification: boolean;
  missingType: MissingType | null;
  question: string;
}

const CLARIFY_LOCATION_PROMPT: Record<Lang, string> = {
  en: "Which street or landmark in Bengaluru is this near?",
  kn: "ಇದು ಬೆಂಗಳೂರಿನ ಯಾವ ರಸ್ತೆ ಅಥವಾ ಗುರುತಿನ ಹತ್ತಿರ ಇದೆ?",
  hi: "यह बेंगलुरु में किस सड़क या लैंडमार्क के पास है?",
  ta: "இது பெங்களூரில் எந்த தெரு அல்லது அடையாளத்திற்கு அருகில் உள்ளது?",
};

const CLARIFY_CONTEXT_PROMPT: Record<Lang, string> = {
  en: "What exact civic problem did you see, and is anyone in danger?",
  kn: "ನೀವು ನೋಡಿದ ಸಮಸ್ಯೆ ಏನು ಮತ್ತು ಯಾರಿಗಾದರೂ ಅಪಾಯವಿದೆಯೇ?",
  hi: "आपने कौन-सी समस्या देखी है और क्या किसी को खतरा है?",
  ta: "நீங்கள் பார்த்த பிரச்சனை என்ன, யாருக்கும் ஆபத்து உள்ளதா?",
};

/** One-turn deterministic check; returns needsClarification=false once clarifiedOnce is true so it never loops. */
export function checkNeedsClarification(input: ClarificationCheckInput): ClarificationCheckResult {
  if (input.clarifiedOnce) {
    return { needsClarification: false, missingType: null, question: "" };
  }
  if (!input.hasLocation) {
    return {
      needsClarification: true,
      missingType: "location",
      question: CLARIFY_LOCATION_PROMPT[input.language],
    };
  }
  const hasEnoughText = input.transcript.trim().length >= 8;
  if (!hasEnoughText && !input.hasImage) {
    return {
      needsClarification: true,
      missingType: "context",
      question: CLARIFY_CONTEXT_PROMPT[input.language],
    };
  }
  return { needsClarification: false, missingType: null, question: "" };
}

const KNOWN_AREA_COORDS: Array<{ keywords: string[]; lat: number; lng: number; address: string }> = [
  { keywords: ["indiranagar", "100ft", "100 feet", "ಇಂದಿರಾನಗರ"], lat: 12.9784, lng: 77.6408, address: "100 Feet Road, Indiranagar, Bengaluru" },
  { keywords: ["koramangala", "ಕೋರಮಂಗಲ", "कोरमंगला"], lat: 12.9352, lng: 77.6245, address: "4th Block, Koramangala, Bengaluru" },
  { keywords: ["jayanagar", "ಜಯನಗರ", "जयनगर"], lat: 12.9279, lng: 77.5836, address: "4th Block, Jayanagar, Bengaluru" },
  { keywords: ["hsr", "ಎಚ್‌ಎಸ್‌ಆರ್"], lat: 12.9116, lng: 77.6474, address: "HSR Layout, Bengaluru" },
  { keywords: ["malleshwaram", "ಮಲ್ಲೇಶ್ವರಂ"], lat: 13.0035, lng: 77.571, address: "Malleshwaram, Bengaluru" },
  { keywords: ["basavanagudi", "ಬಸವನಗುಡಿ"], lat: 12.9422, lng: 77.5732, address: "Basavanagudi, Bengaluru" },
  { keywords: ["whitefield", "ವೈಟ್‌ಫೀಲ್ಡ್"], lat: 12.9698, lng: 77.75, address: "Whitefield, Bengaluru" },
  { keywords: ["hebbal", "ಹೆಬ್ಬಾಳ"], lat: 13.0358, lng: 77.597, address: "Hebbal, Bengaluru" },
];

export function resolveFallbackLocationFromText(replyText: string): { lat: number; lng: number; address: string } {
  const clean = replyText.trim();
  const lower = clean.toLowerCase();
  const match = KNOWN_AREA_COORDS.find((a) => a.keywords.some((k) => lower.includes(k)));
  if (match) {
    return {
      lat: match.lat,
      lng: match.lng,
      address: clean ? `${clean}, Bengaluru` : match.address,
    };
  }
  return {
    lat: 12.9716,
    lng: 77.5946,
    address: clean ? `${clean}, Bengaluru` : "Bengaluru Central (clarified by citizen)",
  };
}

const HAZARD_RULES: Array<{ type: ImmediateHazardType; words: string[] }> = [
  {
    type: "live_wire",
    words: [
      "live wire",
      "electric",
      "shock",
      "spark",
      "hanging wire",
      "transformer",
      "short circuit",
      "ತಂತಿ",
      "ವಿದ್ಯುತ್",
      "ಕರೆಂಟ್",
      "तार",
      "बिजली",
      "करंट",
      "மின்",
      "கம்பி",
    ],
  },
  {
    type: "open_manhole",
    words: [
      "open manhole",
      "manhole",
      "sinkhole",
      "uncovered drain",
      "ಮ್ಯಾನ್‌ಹೋಲ್",
      "ಮ್ಯಾನ್ ಹೋಲ್",
      "ಗುಂಡಿ ತೆರೆದಿದೆ",
      "मैनहोल",
      "खुला गड्ढा",
      "மேன்ஹோல்",
    ],
  },
  {
    type: "sewage",
    words: [
      "sewage",
      "sewer",
      "gutter",
      "drain overflow",
      "dirty water",
      "ಚರಂಡಿ",
      "ಕೊಳಚೆ",
      "सीवर",
      "गटर",
      "नाली",
      "சாக்கடை",
      "கழிவுநீர்",
    ],
  },
];

const IMMEDIATE_TIPS: Record<ImmediateHazardType, Record<Lang, string>> = {
  live_wire: {
    en: "Safety warning: Stay at least 10 meters away from live or hanging wires and do not touch nearby poles or water.",
    kn: "ಎಚ್ಚರಿಕೆ: ವಿದ್ಯುತ್ ತಂತಿಗಳಿಂದ ಕನಿಷ್ಠ 10 ಮೀಟರ್ ದೂರವಿರಿ ಮತ್ತು ಹತ್ತಿರದ ಕಂಬಗಳು ಅಥವಾ ನೀರನ್ನು ಮುಟ್ಟಬೇಡಿ.",
    hi: "चेतावनी: बिजली के तार से कम से कम 10 मीटर दूर रहें और पास के खंभे या पानी को न छुएं।",
    ta: "எச்சரிக்கை: மின் கம்பியிலிருந்து குறைந்தது 10 மீட்டர் தூரத்தில் இருங்கள்; அருகிலுள்ள கம்பம் அல்லது நீரைத் தொடாதீர்கள்.",
  },
  open_manhole: {
    en: "Safety warning: Keep clear of the open manhole and alert approaching pedestrians and two-wheelers.",
    kn: "ಎಚ್ಚರಿಕೆ: ತೆರೆದ ಮ್ಯಾನ್‌ಹೋಲ್‌ನಿಂದ ದೂರವಿರಿ ಮತ್ತು ಹತ್ತಿರ ಬರುವ ಪಾದಚಾರಿಗಳು ಮತ್ತು ಬೈಕ್ ಸವಾರರಿಗೆ ಎಚ್ಚರಿಸಿ.",
    hi: "चेतावनी: खुले मैनहोल से दूर रहें और पास आने वाले राहगीरों व दोपहिया वाहनों को सावधान करें।",
    ta: "எச்சரிக்கை: திறந்த மேன்ஹோலில் இருந்து விலகி இருங்கள்; வருபவர்களை எச்சரிக்கவும்.",
  },
  sewage: {
    en: "Safety warning: Avoid stepping into sewage water and keep children away from the overflowing drain.",
    kn: "ಎಚ್ಚರಿಕೆ: ಚರಂಡಿ ನೀರಿನಲ್ಲಿ ನಡೆಯಬೇಡಿ ಮತ್ತು ಮಕ್ಕಳನ್ನು ತೆರೆದ ಚರಂಡಿಯಿಂದ ದೂರವಿಡಿ.",
    hi: "चेतावनी: सीवर के पानी में न जाएं और बच्चों को खुली नाली से दूर रखें।",
    ta: "எச்சரிக்கை: கழிவுநீரில் நடக்காதீர்கள்; குழந்தைகளை திறந்த வடிகாலில் இருந்து விலக்கி வையுங்கள்.",
  },
};

export function detectImmediateSafetyTip(
  text: string,
  language: Lang,
): { hazardType: ImmediateHazardType; tip: string } | null {
  const lower = text.trim().toLowerCase();
  if (!lower) return null;
  const hit = HAZARD_RULES.find((r) => r.words.some((w) => lower.includes(w.toLowerCase())));
  if (!hit) return null;
  return {
    hazardType: hit.type,
    tip: IMMEDIATE_TIPS[hit.type][language],
  };
}

const DEFAULT_SLA_BY_HAZARD: Record<HazardLevel, number> = {
  CRITICAL: 24,
  HIGH: 48,
  MEDIUM: 72,
  LOW: 120,
};

export function getSlaHours(ticket: Pick<Ticket, "slaHours" | "hazardLevel">): number {
  if (typeof ticket.slaHours === "number" && ticket.slaHours > 0) return ticket.slaHours;
  return DEFAULT_SLA_BY_HAZARD[ticket.hazardLevel ?? "MEDIUM"] ?? 72;
}

const DEFAULT_SPOKEN_TIP: Record<Lang, string> = {
  en: "Please stay safe near the site.",
  kn: "ದಯವಿಟ್ಟು ಆ ಸ್ಥಳದ ಬಳಿ ಎಚ್ಚರಿಕೆಯಿಂದಿರಿ.",
  hi: "कृपया उस स्थान के पास सावधानी बरतें।",
  ta: "தயவுசெய்து அந்த இடத்தின் அருகே கவனமாக இருங்கள்.",
};

/** Builds a Web Speech Synthesis summary covering ticket ID, ward, SLA, and safety tip in the user's language. */
export function buildSpokenTicketSummary(ticket: Ticket, regionalReply: string, language: Lang): string {
  const sla = getSlaHours(ticket);
  const wardLabel = `Ward ${ticket.wardInfo.wardNo} ${ticket.wardInfo.wardName}`;
  const immediateTip = detectImmediateSafetyTip(
    `${ticket.category} ${ticket.citizenTranscript ?? ""} ${ticket.formalEnglishComplaint}`,
    language,
  )?.tip;
  const tip =
    language === "en"
      ? ticket.safetyAdvisory || immediateTip || DEFAULT_SPOKEN_TIP.en
      : immediateTip || (ticket.safetyAdvisory ? ticket.safetyAdvisory : DEFAULT_SPOKEN_TIP[language]);

  if (language === "kn") {
    return `ಟಿಕೆಟ್ ಸಂಖ್ಯೆ ${ticket.ticketId}. ವಾರ್ಡ್ ${ticket.wardInfo.wardNo} ${ticket.wardInfo.wardName}. ಪರಿಹಾರ ಗಡುವು ${sla} ಗಂಟೆಗಳು. ${tip}`;
  }
  if (language === "hi") {
    return `टिकट नंबर ${ticket.ticketId}। वार्ड ${ticket.wardInfo.wardNo} ${ticket.wardInfo.wardName}। समाधान समय सीमा ${sla} घंटे। ${tip}`;
  }
  if (language === "ta") {
    return `டிக்கெட் எண் ${ticket.ticketId}. வார்டு ${ticket.wardInfo.wardNo} ${ticket.wardInfo.wardName}. தீர்வு கால அவகாசம் ${sla} மணி நேரம். ${tip}`;
  }
  return `${regionalReply} Ticket ID ${ticket.ticketId}, assigned to ${wardLabel}, ${sla} hour SLA. ${tip}`;
}
