import type { EscalationLevel, EscalationRole, Ticket } from "./types";
import { getSlaHours } from "./voiceUx";

export const ESCALATION_LADDER: readonly EscalationRole[] = [
  "Junior Engineer",
  "Assistant Engineer",
  "Executive Engineer",
];

export function getEscalationLevel(ticket: Pick<Ticket, "escalationLevel">): EscalationLevel {
  if (ticket.escalationLevel === 2) return 2;
  if (ticket.escalationLevel === 1) return 1;
  return 0;
}

export function getEscalationRole(level: EscalationLevel): EscalationRole {
  return ESCALATION_LADDER[level];
}

export function nextEscalationLevel(level: EscalationLevel): EscalationLevel {
  if (level >= 2) return 2;
  return (level + 1) as EscalationLevel;
}

export function buildEscalationWhatsAppHref(ticket: Ticket): string {
  const level = getEscalationLevel(ticket);
  const role = getEscalationRole(level);
  const sla = getSlaHours(ticket);
  const breachHeader = ticket.slaBreached
    ? `[SLA BREACH ESCALATION — ${role}]`
    : `[CIVIC TICKET ROUTING — ${role}]`;
  const lines = [
    breachHeader,
    `Ticket: ${ticket.ticketId} (${ticket.category})`,
    `Hazard: ${ticket.hazardLevel} · ${sla}h SLA · Reports: ${ticket.reportCount}`,
    `Ward ${ticket.wardInfo.wardNo} · ${ticket.wardInfo.wardName} (${ticket.wardInfo.zone}) [Illustrative civic routing]`,
    `Landmark: ${ticket.landmark}`,
    `Escalation Ladder: Junior Engineer -> Assistant Engineer -> Executive Engineer (Current: ${role})`,
    "",
    ticket.formalEnglishComplaint,
  ];
  return `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
}
