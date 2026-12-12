export const CATEGORIES = [
  "Pothole / Road Damage",
  "Garbage / Sanitation",
  "Streetlight Outage",
  "Live Electrical Hazard",
  "Water / Drainage Leak",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const DEPARTMENT_BY_CATEGORY: Record<Category, string> = {
  "Pothole / Road Damage": "Road Infrastructure Division",
  "Garbage / Sanitation": "Solid Waste Management",
  "Streetlight Outage": "Street Lighting Division",
  "Live Electrical Hazard": "Electrical Safety Division",
  "Water / Drainage Leak": "Water & Drainage Engineering",
};

export type Severity = "High" | "Medium" | "Low";
export type HazardLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export const HAZARD_WEIGHT: Record<HazardLevel, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};
export type TicketStatus = "OPEN" | "IN_PROGRESS" | "AWAITING_CONFIRMATION" | "RESOLVED" | "Open" | "Resolved";
export type CanonicalTicketStatus = "OPEN" | "IN_PROGRESS" | "AWAITING_CONFIRMATION" | "RESOLVED";
export type EscalationLevel = 0 | 1 | 2;
export type EscalationRole = "Junior Engineer" | "Assistant Engineer" | "Executive Engineer";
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
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  isVerified: boolean;
  verificationNote: string;
  hazardLevel: HazardLevel;
  safetyAdvisory: string | null;
  slaHours?: number;
  clusterReportCount?: number;
  citizenTranscript?: string;
  originalPhotoUrl?: string;
  proofPhotoUrl?: string;
  disputed?: boolean;
  escalationLevel?: EscalationLevel;
  slaBreached?: boolean;
}

export interface Analysis {
  ticketId: string;
  category: Category;
  severity: Severity;
  landmark: string;
  formalEnglishComplaint: string;
  regionalConfirmationReply: string;
  isVerified: boolean;
  verificationNote: string;
  hazardLevel: HazardLevel;
  safetyAdvisory: string | null;
  citizenTranscript?: string;
}

export type AnalyzerMode = "live" | "demo" | "fallback";

export interface ReportResponse {
  ticket: Ticket;
  isDuplicateMerged: boolean;
  regionalConfirmationReply: string;
  language: Lang;
  mode: AnalyzerMode;
}

export interface PhotoMismatchError {
  error: string;
  code: "PHOTO_MISMATCH";
  isVerified: false;
  verificationNote: string;
  spokenPrompt: string;
  mode: AnalyzerMode;
}
