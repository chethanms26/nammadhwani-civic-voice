"use client";

import type { CanonicalTicketStatus } from "@/lib/types";

const STEPS = [
  "Reported",
  "Assigned",
  "In progress",
  "Awaiting confirmation",
  "Resolved",
] as const;

function activeIndexFor(status: CanonicalTicketStatus): number {
  if (status === "RESOLVED") return 4;
  if (status === "AWAITING_CONFIRMATION") return 3;
  if (status === "IN_PROGRESS") return 2;
  return 1; // Reported + Assigned to ward
}

export default function StatusTimeline({ status }: { status: CanonicalTicketStatus }) {
  const activeIdx = activeIndexFor(status);
  return (
    <ol className="timeline" aria-label="Complaint status timeline">
      {STEPS.map((label, idx) => {
        const isDone = idx < activeIdx || (status === "RESOLVED" && idx === 4);
        const isCurrent = idx === activeIdx && status !== "RESOLVED";
        return (
          <li
            key={label}
            className={`timeline-step${isDone ? " done" : ""}${isCurrent ? " current" : ""}`}
          >
            <span className="timeline-dot" aria-hidden="true">
              {isDone ? "✓" : idx + 1}
            </span>
            <span className="timeline-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
