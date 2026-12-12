"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import EscalationLadderBox from "@/components/EscalationLadderBox";
import StatusTimeline from "@/components/StatusTimeline";
import TopBar from "@/components/TopBar";
import { P1_WARD_ENABLED, P2_CONFIRM_ENABLED, P4_ESCALATION_ENABLED } from "@/lib/flags";
import {
  computeClusterCount,
  computePriorityScore,
  fileToDataUrl,
  normalizeTicketStatus,
  resetWardDemoStore,
  sortTicketsByPriority,
  updateTicketStatusInStore,
  urlToDataUrl,
  useSyncedTickets,
} from "@/lib/ticketStore";
import { DEPARTMENT_BY_CATEGORY, HAZARD_WEIGHT, LANG_META, type CanonicalTicketStatus } from "@/lib/types";

const STATUS_LABELS: Record<CanonicalTicketStatus, string> = {
  OPEN: "OPEN",
  IN_PROGRESS: "IN PROGRESS",
  AWAITING_CONFIRMATION: "AWAITING CONFIRMATION",
  RESOLVED: "RESOLVED",
};

function formatShortLocation(address: string): string {
  const parts = address
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !/^(india|karnataka|bengaluru urban|\d{6})$/i.test(p));
  return parts.slice(0, 2).join(", ") || address;
}

export default function WardPage() {
  const { tickets, demoMode, loading, refresh } = useSyncedTickets();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [wardError, setWardError] = useState("");

  const sortedTickets = useMemo(() => sortTicketsByPriority(tickets), [tickets]);

  const counts = useMemo(() => {
    const out = { OPEN: 0, IN_PROGRESS: 0, AWAITING_CONFIRMATION: 0, RESOLVED: 0, DISPUTED: 0 };
    for (const t of sortedTickets) {
      out[normalizeTicketStatus(t.status)] += 1;
      if (t.disputed) out.DISPUTED += 1;
    }
    return out;
  }, [sortedTickets]);

  const markInProgress = (ticketId: string) => {
    setWardError("");
    updateTicketStatusInStore(ticketId, { status: "IN_PROGRESS" });
  };

  const uploadProofPhoto = async (ticketId: string, file: File) => {
    setWardError("");
    setBusyId(ticketId);
    try {
      const proofPhotoUrl = await fileToDataUrl(file);
      updateTicketStatusInStore(ticketId, {
        status: "AWAITING_CONFIRMATION",
        proofPhotoUrl,
        disputed: false,
      });
    } catch {
      setWardError("Could not read the proof photo. Please try another image.");
    } finally {
      setBusyId(null);
    }
  };

  const applySampleAfterPhoto = async (ticketId: string) => {
    setWardError("");
    setBusyId(ticketId);
    try {
      const proofPhotoUrl = await urlToDataUrl("/demo/after-fix-road.png");
      updateTicketStatusInStore(ticketId, {
        status: "AWAITING_CONFIRMATION",
        proofPhotoUrl,
        disputed: false,
      });
    } catch {
      setWardError("Could not load the sample After Fix photo.");
    } finally {
      setBusyId(null);
    }
  };

  const handleReset = () => {
    resetWardDemoStore();
    void refresh();
  };

  if (!P1_WARD_ENABLED) {
    return (
      <>
        <TopBar active="ward" />
        <main className="wrap ward-wrap">
          <section className="card">
            <h2>Ward Officer Dashboard Disabled</h2>
            <p className="mic-hint">Set NEXT_PUBLIC_P1_WARD=true to enable the ward officer view.</p>
            <Link href="/" className="btn">Back to Citizen View</Link>
          </section>
        </main>
      </>
    );
  }

  return (
    <>
      <TopBar
        active="ward"
        right={
          <button type="button" className="btn btn-topbar" onClick={handleReset}>
            Reset demo
          </button>
        }
      />

      <main className="wrap ward-wrap">
        {demoMode && (
          <div className="badge-demo">
            Ward Officer Queue — Offline/Demo Sync Active (sorted by Hazard × Cluster Count)
          </div>
        )}

        <section className="card ward-summary" aria-label="Ward queue summary">
          <div>
            <h2>Ward Officer Priority Queue</h2>
            <p className="mic-hint" style={{ margin: 0 }}>
              Sorted by hazard weight (CRITICAL 4, HIGH 3, MEDIUM 2, LOW 1) × 100m cluster count.
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span className="status-pill OPEN">OPEN: {counts.OPEN}</span>
            <span className="status-pill IN_PROGRESS">IN PROGRESS: {counts.IN_PROGRESS}</span>
            <span className="status-pill AWAITING_CONFIRMATION">AWAITING: {counts.AWAITING_CONFIRMATION}</span>
            {P2_CONFIRM_ENABLED && (
              <>
                <span className="status-pill RESOLVED">RESOLVED: {counts.RESOLVED}</span>
                {counts.DISPUTED > 0 && <span className="status-pill DISPUTED">DISPUTED: {counts.DISPUTED}</span>}
              </>
            )}
          </div>
        </section>

        {wardError && (
          <div className="error" role="alert">
            {wardError}
          </div>
        )}

        {loading && sortedTickets.length === 0 ? (
          <section className="card">Loading ward tickets…</section>
        ) : (
          sortedTickets.map((t) => {
            const status = normalizeTicketStatus(t.status);
            const hazard = t.hazardLevel ?? "MEDIUM";
            const weight = HAZARD_WEIGHT[hazard] ?? 2;
            const clusterCount = computeClusterCount(t, sortedTickets);
            const priority = computePriorityScore(t, sortedTickets);
            const dept = DEPARTMENT_BY_CATEGORY[t.category];
            const nativeTranscript = t.citizenTranscript || t.regionalConfirmationReply;

            return (
              <article key={t.ticketId} className="card ward-card" aria-label={`Ticket ${t.ticketId}`}>
                <div className="ticket-head">
                  <div>
                    <div className="ticket-id">{t.ticketId}</div>
                    <div className="mic-hint">{t.category}</div>
                  </div>
                  <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                    <span className="priority-pill">
                      Priority {priority} ({weight} × {clusterCount})
                    </span>
                    <span className={`sev ${hazard}`}>{hazard}</span>
                    {t.slaHours && <span className="sla-pill">{t.slaHours}h SLA</span>}
                    <span className={`status-pill ${status}`}>{STATUS_LABELS[status]}</span>
                    {P2_CONFIRM_ENABLED && t.disputed && (
                      <span className="status-pill DISPUTED">DISPUTED</span>
                    )}
                    {P4_ESCALATION_ENABLED && t.slaBreached && (
                      <span className="escalation-badge breached">
                        SLA BREACH L{t.escalationLevel ?? 1}
                      </span>
                    )}
                  </div>
                </div>

                {P2_CONFIRM_ENABLED && t.disputed && (
                  <div className="error" role="alert">
                    <b>DISPUTED:</b> Citizen reported the issue is not fixed and reopened this ticket for re-inspection.
                  </div>
                )}

                <StatusTimeline status={status} />

                <div className="ward-meta-grid">
                  <div>
                    <b>Ward / Zone:</b> Ward {t.wardInfo.wardNo} · {t.wardInfo.wardName} ({t.wardInfo.zone})
                  </div>
                  <div>
                    <b>Department:</b> {dept}
                  </div>
                  <div>
                    <b>GPS:</b> {t.lat.toFixed(5)}, {t.lng.toFixed(5)} — {formatShortLocation(t.landmark)}
                  </div>
                  <div>
                    <b>AI Verification:</b> {t.isVerified ? "Verified" : "Flagged"} — {t.verificationNote}
                  </div>
                </div>

                <div className="transcript-pair">
                  <div className="transcript-box">
                    <div className="transcript-label">Citizen Transcript ({LANG_META[t.language].label})</div>
                    <div>{nativeTranscript}</div>
                  </div>
                  <div className="transcript-box">
                    <div className="transcript-label">English Complaint</div>
                    <div>{t.formalEnglishComplaint}</div>
                  </div>
                </div>

                <div className="photo-grid">
                  <div className="photo-box">
                    <div className="transcript-label">Original Photo (Before)</div>
                    {t.originalPhotoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={t.originalPhotoUrl} alt={`Original photo for ${t.ticketId}`} className="ward-photo" />
                    ) : (
                      <div className="photo-empty">No original photo attached</div>
                    )}
                  </div>

                  {t.proofPhotoUrl && (
                    <div className="photo-box">
                      <div className="transcript-label">Proof of Resolution (After)</div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={t.proofPhotoUrl} alt={`Proof of resolution for ${t.ticketId}`} className="ward-photo" />
                    </div>
                  )}
                </div>

                <div className="actions" style={{ marginTop: 12 }}>
                  {status === "OPEN" && (
                    <button
                      type="button"
                      className="btn primary-sm"
                      onClick={() => markInProgress(t.ticketId)}
                    >
                      Mark In Progress
                    </button>
                  )}

                  {status === "IN_PROGRESS" && (
                    <>
                      <label className="btn primary-sm">
                        {busyId === t.ticketId ? "Uploading…" : "📷 Upload Proof of Resolution (After)"}
                        <input
                          className="file-input"
                          type="file"
                          accept="image/*"
                          capture="environment"
                          disabled={busyId === t.ticketId}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void uploadProofPhoto(t.ticketId, file);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="chip"
                        disabled={busyId === t.ticketId}
                        onClick={() => void applySampleAfterPhoto(t.ticketId)}
                      >
                        🧪 Use sample &quot;After Fix&quot; photo
                      </button>
                    </>
                  )}

                  {status === "AWAITING_CONFIRMATION" && (
                    <span className="audio-ok" style={{ fontWeight: 600 }}>
                      ✓ Proof uploaded — synced to Citizen View &amp; Map as AWAITING_CONFIRMATION
                    </span>
                  )}

                  {status === "RESOLVED" && (
                    <span className="audio-ok" style={{ fontWeight: 600 }}>
                      ✓ Confirmed resolved by citizen
                    </span>
                  )}
                </div>

                {P4_ESCALATION_ENABLED && <EscalationLadderBox ticket={t} />}
              </article>
            );
          })
        )}
      </main>
    </>
  );
}
