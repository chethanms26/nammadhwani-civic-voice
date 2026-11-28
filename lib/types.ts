export const CATEGORIES = [
  "Pothole / Road Damage",
  "Garbage / Sanitation",
  "Streetlight Outage",
  "Live Electrical Hazard",
  "Water / Drainage Leak",
] as const;
export type Category = (typeof CATEGORIES)[number];

export type Severity = "High" | "Medium" | "Low";
export type Lang = "en" | "kn" | "hi" | "ta";

export const LANG_META: Record<Lang, { label: string; name: string; speech: string }> = {
  en: { label: "English", name: "English", speech: "en-IN" },
  kn: { label: "ಕನ್ನಡ (Kannada)", name: "Kannada", speech: "kn-IN" },
  hi: { label: "हिन्दी (Hindi)", name: "Hindi", speech: "hi-IN" },
  ta: { label: "தமிழ் (Tamil)", name: "Tamil", speech: "ta-IN" },
};

export interface WardInfo {
  wardNo: number;
  wardName: string;
  zone: string;
  officer: string;
  contact: string;
}

export interface Ticket {
  ticketId: string;
  category: Category;
  severity: Severity;
  landmark: string;
  formalEnglishComplaint: string;
  regionalConfirmationReply: string;
  language: Lang;
  lat: number;
  lng: number;
  address: string;
  wardInfo: WardInfo;
  reportCount: number;
  status: "Open" | "Resolved";
  createdAt: string;
  updatedAt: string;
}

export interface Analysis {
  ticketId: string;
  category: Category;
  severity: Severity;
  landmark: string;
  formalEnglishComplaint: string;
  regionalConfirmationReply: string;
}

export type AnalyzerMode = "live" | "demo" | "fallback";

export interface ReportResponse {
  ticket: Ticket;
  isDuplicateMerged: boolean;
  regionalConfirmationReply: string;
  language: Lang;
  mode: AnalyzerMode;
}
