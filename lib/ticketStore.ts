"use client";

import { useCallback, useEffect, useState } from "react";
import { P1_WARD_ENABLED } from "./flags";
import { haversineMeters } from "./geo";
import { nextEscalationLevel, getEscalationLevel } from "./escalation";
import {
  HAZARD_WEIGHT,
  type CanonicalTicketStatus,
  type Category,
  type EscalationLevel,
  type HazardLevel,
  type ReportResponse,
  type Severity,
  type Ticket,
  type TicketStatus,
} from "./types";

const STORE_KEY = "nammadhwani:ticket-state:v1";
const LAST_RESULT_KEY = "nammadhwani:last-result:v1";
const SYNC_EVENT = "nammadhwani:tickets-updated";
const CLUSTER_RADIUS_M = 100;

interface TicketOverride {
  status?: CanonicalTicketStatus;
  proofPhotoUrl?: string;
  originalPhotoUrl?: string;
  citizenTranscript?: string;
  disputed?: boolean;
  escalationLevel?: EscalationLevel;
  slaBreached?: boolean;
  landmark?: string;
  category?: Category;
  severity?: Severity;
  hazardLevel?: HazardLevel;
  slaHours?: number;
  safetyAdvisory?: string | null;
  formalEnglishComplaint?: string;
  updatedAt?: string;
}

interface StoredState {
  overrides: Record<string, TicketOverride>;
  extraTickets: Ticket[];
}

const EMPTY_STATE: StoredState = { overrides: {}, extraTickets: [] };

export function normalizeTicketStatus(status: TicketStatus | undefined): CanonicalTicketStatus {
  if (status === "IN_PROGRESS") return "IN_PROGRESS";
  if (status === "AWAITING_CONFIRMATION") return "AWAITING_CONFIRMATION";
  if (status === "RESOLVED" || status === "Resolved") return "RESOLVED";
  return "OPEN";
}

function readStoredState(): StoredState {
  if (typeof window === "undefined" || !P1_WARD_ENABLED) return EMPTY_STATE;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    return {
      overrides: parsed.overrides && typeof parsed.overrides === "object" ? parsed.overrides : {},
      extraTickets: Array.isArray(parsed.extraTickets) ? parsed.extraTickets : [],
    };
  } catch {
    return EMPTY_STATE;
  }
}

function writeStoredState(next: StoredState): void {
  if (typeof window === "undefined" || !P1_WARD_ENABLED) return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
}

export function mergeWithStoredState(serverTickets: Ticket[]): Ticket[] {
  const stored = readStoredState();
  const byId = new Map<string, Ticket>();

  for (const t of serverTickets) {
    byId.set(t.ticketId, { ...t, status: normalizeTicketStatus(t.status) });
  }
  for (const extra of stored.extraTickets) {
    const existing = byId.get(extra.ticketId);
    if (!existing || extra.reportCount > existing.reportCount || extra.updatedAt > existing.updatedAt) {
      byId.set(extra.ticketId, { ...extra, status: normalizeTicketStatus(extra.status) });
    }
  }

  const merged: Ticket[] = [];
  for (const ticket of byId.values()) {
    const ov = stored.overrides[ticket.ticketId];
    if (!ov) {
      merged.push(ticket);
      continue;
    }
    merged.push({
      ...ticket,
      status: ov.status ?? normalizeTicketStatus(ticket.status),
      proofPhotoUrl: ov.proofPhotoUrl ?? ticket.proofPhotoUrl,
      originalPhotoUrl: ov.originalPhotoUrl ?? ticket.originalPhotoUrl,
      citizenTranscript: ov.citizenTranscript ?? ticket.citizenTranscript,
      disputed: ov.disputed !== undefined ? ov.disputed : ticket.disputed,
      escalationLevel: ov.escalationLevel ?? ticket.escalationLevel,
      slaBreached: ov.slaBreached !== undefined ? ov.slaBreached : ticket.slaBreached,
      landmark: ov.landmark ?? ticket.landmark,
      category: ov.category ?? ticket.category,
      severity: ov.severity ?? ticket.severity,
      hazardLevel: ov.hazardLevel ?? ticket.hazardLevel,
      slaHours: ov.slaHours ?? ticket.slaHours,
      safetyAdvisory: ov.safetyAdvisory !== undefined ? ov.safetyAdvisory : ticket.safetyAdvisory,
      formalEnglishComplaint: ov.formalEnglishComplaint ?? ticket.formalEnglishComplaint,
      updatedAt: ov.updatedAt && ov.updatedAt > ticket.updatedAt ? ov.updatedAt : ticket.updatedAt,
    });
  }
  return merged;
}

export function saveCitizenSubmission(
  response: ReportResponse,
  extras: { originalPhotoUrl?: string; citizenTranscript?: string },
): void {
  if (typeof window === "undefined" || !P1_WARD_ENABLED) return;
  const state = readStoredState();
  const ticket: Ticket = {
    ...response.ticket,
    status: normalizeTicketStatus(response.ticket.status),
    originalPhotoUrl: extras.originalPhotoUrl ?? response.ticket.originalPhotoUrl,
    citizenTranscript: extras.citizenTranscript || response.ticket.citizenTranscript,
  };
  const idx = state.extraTickets.findIndex((t) => t.ticketId === ticket.ticketId);
  if (idx >= 0) state.extraTickets[idx] = ticket;
  else state.extraTickets.push(ticket);

  if (extras.originalPhotoUrl || extras.citizenTranscript) {
    state.overrides[ticket.ticketId] = {
      ...state.overrides[ticket.ticketId],
      originalPhotoUrl: extras.originalPhotoUrl ?? state.overrides[ticket.ticketId]?.originalPhotoUrl,
      citizenTranscript: extras.citizenTranscript || state.overrides[ticket.ticketId]?.citizenTranscript,
    };
  }
  try {
    window.localStorage.setItem(LAST_RESULT_KEY, JSON.stringify({ ...response, ticket }));
  } catch {
    // Ignore storage quota errors.
  }
  writeStoredState(state);
}

export function readLastCitizenResult(): ReportResponse | null {
  if (typeof window === "undefined" || !P1_WARD_ENABLED) return null;
  try {
    const raw = window.localStorage.getItem(LAST_RESULT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ReportResponse;
  } catch {
    return null;
  }
}

export function updateTicketStatusInStore(
  ticketId: string,
  patch: { status: CanonicalTicketStatus; proofPhotoUrl?: string; disputed?: boolean },
): void {
  if (typeof window === "undefined" || !P1_WARD_ENABLED) return;
  const state = readStoredState();
  const now = new Date().toISOString();
  state.overrides[ticketId] = {
    ...state.overrides[ticketId],
    status: patch.status,
    proofPhotoUrl: patch.proofPhotoUrl ?? state.overrides[ticketId]?.proofPhotoUrl,
    disputed: patch.disputed !== undefined ? patch.disputed : state.overrides[ticketId]?.disputed,
    updatedAt: now,
  };
  writeStoredState(state);
}

export function applyRefinedTicketInStore(ticket: Ticket): void {
  if (typeof window === "undefined") return;
  const state = readStoredState();
  const idx = state.extraTickets.findIndex((t) => t.ticketId === ticket.ticketId);
  if (idx >= 0) state.extraTickets[idx] = ticket;
  else state.extraTickets.push(ticket);

  state.overrides[ticket.ticketId] = {
    ...state.overrides[ticket.ticketId],
    landmark: ticket.landmark,
    category: ticket.category,
    severity: ticket.severity,
    hazardLevel: ticket.hazardLevel,
    slaHours: ticket.slaHours,
    safetyAdvisory: ticket.safetyAdvisory,
    formalEnglishComplaint: ticket.formalEnglishComplaint,
    updatedAt: ticket.updatedAt,
  };

  try {
    const last = readLastCitizenResult();
    if (last && last.ticket.ticketId === ticket.ticketId) {
      window.localStorage.setItem(LAST_RESULT_KEY, JSON.stringify({ ...last, ticket }));
    }
  } catch {
    // Ignore storage quota errors.
  }
  writeStoredState(state);
}

export function simulateSlaBreachInStore(ticket: Ticket): EscalationLevel {
  const current = getEscalationLevel(ticket);
  const next = nextEscalationLevel(current);
  if (typeof window === "undefined") return next;
  const state = readStoredState();
  const now = new Date().toISOString();
  state.overrides[ticket.ticketId] = {
    ...state.overrides[ticket.ticketId],
    escalationLevel: next,
    slaBreached: true,
    updatedAt: now,
  };
  writeStoredState(state);
  return next;
}

export function resetWardDemoStore(): void {
  if (typeof window === "undefined" || !P1_WARD_ENABLED) return;
  try {
    window.localStorage.removeItem(STORE_KEY);
    window.localStorage.removeItem(LAST_RESULT_KEY);
    window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  } catch {
    // Ignore storage errors.
  }
}

export function computeClusterCount(ticket: Ticket, allTickets: Ticket[]): number {
  const nearbySum = allTickets
    .filter((other) => haversineMeters(ticket.lat, ticket.lng, other.lat, other.lng) <= CLUSTER_RADIUS_M)
    .reduce((sum, other) => sum + Math.max(1, other.reportCount), 0);
  return Math.max(ticket.clusterReportCount ?? 0, ticket.reportCount, nearbySum);
}

export function computePriorityScore(ticket: Ticket, allTickets: Ticket[]): number {
  const weight = HAZARD_WEIGHT[ticket.hazardLevel ?? "MEDIUM"] ?? 2;
  return weight * computeClusterCount(ticket, allTickets);
}

export function sortTicketsByPriority(tickets: Ticket[]): Ticket[] {
  return [...tickets].sort((a, b) => {
    const scoreDiff = computePriorityScore(b, tickets) - computePriorityScore(a, tickets);
    if (scoreDiff !== 0) return scoreDiff;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export async function fileToDataUrl(file: File, maxDim = 640): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.readAsDataURL(file);
  });

  if (typeof document === "undefined") return rawDataUrl;

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export async function urlToDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to load sample image");
  const blob = await res.blob();
  const file = new File([blob], "after-fix.png", { type: blob.type || "image/png" });
  return fileToDataUrl(file);
}

export function useSyncedTickets() {
  const [serverTickets, setServerTickets] = useState<Ticket[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/tickets", { cache: "no-store" });
      const data = (await res.json()) as { tickets: Ticket[]; demoMode: boolean };
      setServerTickets(data.tickets);
      setTickets(mergeWithStoredState(data.tickets));
      setDemoMode(data.demoMode);
    } catch {
      // Keep current ticket state on transient fetch failures.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const syncLocal = () => {
      setTickets((prev) => mergeWithStoredState(serverTickets.length > 0 ? serverTickets : prev));
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === STORE_KEY) syncLocal();
    };
    window.addEventListener(SYNC_EVENT, syncLocal);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SYNC_EVENT, syncLocal);
      window.removeEventListener("storage", onStorage);
    };
  }, [serverTickets]);

  return { tickets, demoMode, loading, refresh };
}
