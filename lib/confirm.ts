import type { Lang } from "./types";

export type ConfirmDecision = "yes" | "no";

const NEGATIVE_PHRASES_ASCII = [
  "not fixed",
  "not resolved",
  "not done",
  "still broken",
  "still there",
  "not yet",
  "no fix",
  "sari illa",
  "agilla",
  "theek nahi",
  "thik nahi",
  "nahi hua",
];

const NEGATIVE_WORDS_ASCII = [
  "no",
  "nope",
  "nah",
  "dispute",
  "reopen",
  "illa",
  "illaa",
  "ilaa",
  "illai",
  "nahi",
  "nahin",
  "na",
];

const NEGATIVE_NATIVE = [
  "ಸರಿ ಇಲ್ಲ",
  "ಆಗಿಲ್ಲ",
  "ಇಲ್ಲ",
  "ठीक नहीं",
  "नहीं",
  "नही",
  "ना",
  "இல்லை",
];

const POSITIVE_WORDS_ASCII = [
  "yes",
  "yeah",
  "yep",
  "yup",
  "fixed",
  "resolved",
  "done",
  "ok",
  "okay",
  "good",
  "haudu",
  "houdu",
  "howdu",
  "hawdu",
  "sari",
  "haan",
  "han",
  "ha",
  "aam",
  "aama",
];

const POSITIVE_NATIVE = [
  "ಹೌದು",
  "ಸರಿಯಾಗಿದೆ",
  "ಆಗಿದೆ",
  "ಸರಿ",
  "हाँ",
  "हां",
  "ठीक है",
  "हो गया",
  "जी",
  "ஆம்",
];

function escapeRegex(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasAsciiWord(text: string, words: string[]): boolean {
  return words.some((w) => new RegExp(`\\b${escapeRegex(w)}\\b`, "i").test(text));
}

/** Deterministic keyword fallback for citizen Yes/No confirmation in English, Kannada, Hindi, and Tamil. */
export function parseConfirmAnswer(transcript: string): ConfirmDecision | null {
  const clean = transcript.trim().toLowerCase();
  if (!clean) return null;

  if (NEGATIVE_PHRASES_ASCII.some((p) => clean.includes(p))) return "no";
  if (NEGATIVE_NATIVE.some((p) => clean.includes(p))) return "no";
  if (hasAsciiWord(clean, NEGATIVE_WORDS_ASCII)) return "no";

  if (POSITIVE_NATIVE.some((p) => clean.includes(p))) return "yes";
  if (hasAsciiWord(clean, POSITIVE_WORDS_ASCII)) return "yes";

  return null;
}

export const CONFIRM_SPOKEN_ACK: Record<ConfirmDecision, Record<Lang, string>> = {
  yes: {
    en: "Thank you. Ticket marked as resolved.",
    kn: "ಧನ್ಯವಾದಗಳು. ದೂರು ಪರಿಹಾರವಾಗಿದೆ ಎಂದು ಗುರುತಿಸಲಾಗಿದೆ.",
    hi: "धन्यवाद। शिकायत को हल के रूप में चिह्नित किया गया है।",
    ta: "நன்றி. புகார் தீர்க்கப்பட்டதாக குறிக்கப்பட்டது.",
  },
  no: {
    en: "Understood. Ticket reopened and flagged as disputed for ward review.",
    kn: "ಸರಿ, ದೂರನ್ನು ಮತ್ತೆ ತೆರೆಯಲಾಗಿದೆ ಮತ್ತು ವಾರ್ಡ್ ಪರಿಶೀಲನೆಗೆ ಕಳುಹಿಸಲಾಗಿದೆ.",
    hi: "समझ गया। शिकायत फिर से खोल दी गई है और विवादित चिह्नित की गई है।",
    ta: "புரிந்தது. புகார் மீண்டும் திறக்கப்பட்டு வார்டு ஆய்வுக்கு அனுப்பப்பட்டது.",
  },
};
