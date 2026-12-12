"use client";

import {
  buildEscalationWhatsAppHref,
  ESCALATION_LADDER,
  getEscalationLevel,
  getEscalationRole,
} from "@/lib/escalation";
import { normalizeTicketStatus, simulateSlaBreachInStore } from "@/lib/ticketStore";
import type { Ticket } from "@/lib/types";
import { getSlaHours } from "@/lib/voiceUx";

interface Props {
  ticket: Ticket;
}

export default function EscalationLadderBox({ ticket }: Props) {
  const status = normalizeTicketStatus(ticket.status);
  const level = getEscalationLevel(ticket);
  const role = getEscalationRole(level);
  const sla = getSlaHours(ticket);
  const breached = Boolean(ticket.slaBreached);
  const waHref = buildEscalationWhatsAppHref(ticket);
  const atMax = level >= 2;

  return (
    <div className={`escalation-box${breached ? " breached" : ""}`} role="region" aria-label="SLA escalation ladder">
      <div className="ticket-head" style={{ alignItems: "center" }}>
        <div>
          <strong>SLA Breach Ladder ({sla}h SLA)</strong>
        </div>
        <span className={`escalation-badge${breached ? " breached" : ""}`}>
          {breached ? `ESCALATED · ${role}` : `Assigned: ${role}`}
        </span>
      </div>

      <div className="ladder-steps" aria-label="Escalation tiers">
        {ESCALATION_LADDER.map((tier, idx) => {
          const isCurrent = idx === level;
          const isPassed = idx < level;
          return (
            <div
              key={tier}
              className={`ladder-step${isCurrent ? " current" : ""}${isPassed ? " passed" : ""}${breached && isCurrent ? " breached" : ""}`}
            >
              <span>{idx + 1}. {tier}</span>
            </div>
          );
        })}
      </div>

      <div className="actions" style={{ marginTop: 6 }}>
        <button
          type="button"
          className="btn"
          disabled={status === "RESOLVED" || atMax}
          onClick={() => simulateSlaBreachInStore(ticket)}
        >
          {status === "RESOLVED"
            ? "Resolved (SLA closed)"
            : atMax
              ? "Max tier reached (Executive Engineer)"
              : "⏱ Simulate SLA breach"}
        </button>
        <a
          className="btn wa"
          href={waHref}
          target="_blank"
          rel="noopener noreferrer"
        >
          Escalate via WhatsApp
        </a>
      </div>
    </div>
  );
}
