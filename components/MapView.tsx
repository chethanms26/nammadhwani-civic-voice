"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getEscalationLevel, getEscalationRole } from "@/lib/escalation";
import { P0_VERIFICATION_ENABLED, P1_WARD_ENABLED, P2_CONFIRM_ENABLED, P4_ESCALATION_ENABLED } from "@/lib/flags";
import { normalizeTicketStatus } from "@/lib/ticketStore";
import type { HazardLevel, Severity, Ticket } from "@/lib/types";

const COLORS: Record<Severity, string> = { High: "#dc2626", Medium: "#d97706", Low: "#15803d" };
const HAZARD_COLORS: Record<HazardLevel, string> = {
  CRITICAL: "#991b1b",
  HIGH: "#dc2626",
  MEDIUM: "#d97706",
  LOW: "#15803d",
};

interface Props {
  tickets: Ticket[];
  focus: { lat: number; lng: number } | null;
}

export default function MapView({ tickets, focus }: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const fittedRef = useRef(false);

  const isMapReady = () =>
    Boolean(mapRef.current && elRef.current && elRef.current.isConnected);

  useEffect(() => {
    const container = elRef.current;
    if (!container || mapRef.current) return;
    const map = L.map(container);
    if (container.isConnected) {
      map.setView([12.956, 77.61], 12, { animate: false });
    }
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.stop();
      map.off();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      fittedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer || !elRef.current?.isConnected) return;
    layer.clearLayers();
    tickets.forEach((t) => {
      if (!mapRef.current || !layerRef.current) return;
      const hazard = t.hazardLevel ?? "MEDIUM";
      const status = normalizeTicketStatus(t.status);
      const isResolved = P2_CONFIRM_ENABLED && status === "RESOLVED";
      const isAwaiting = P1_WARD_ENABLED && status === "AWAITING_CONFIRMATION";
      const isInProgress = P1_WARD_ENABLED && status === "IN_PROGRESS";
      const isCritical = P0_VERIFICATION_ENABLED && hazard === "CRITICAL" && !isAwaiting && !isResolved;
      const pinColor = isResolved
        ? "#16a34a"
        : isAwaiting
          ? "#0f766e"
          : P0_VERIFICATION_ENABLED
            ? HAZARD_COLORS[hazard]
            : COLORS[t.severity];
      const pinClass = isResolved
        ? "nd-pin resolved"
        : isCritical
          ? "nd-pin critical"
          : isInProgress
            ? "nd-pin in-progress"
            : isAwaiting
              ? "nd-pin awaiting"
              : "nd-pin";
      // Fixed marker icon: self-contained divIcon (no default PNG asset paths to break in bundles)
      const icon = L.divIcon({
        className: pinClass,
        html: `<span style="background:${pinColor}">${Number(t.reportCount)}</span>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
        popupAnchor: [0, -14],
      });
      const popup = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = P0_VERIFICATION_ENABLED
        ? `${t.ticketId} · ${hazard}${t.slaHours ? ` (${t.slaHours}h SLA)` : ""}`
        : `${t.ticketId} · ${t.severity}`;
      const body = document.createElement("div");
      body.textContent = `${t.category} — ${t.landmark}`;
      const count = document.createElement("div");
      const clusterNote =
        P0_VERIFICATION_ENABLED && t.clusterReportCount && t.clusterReportCount > t.reportCount
          ? ` (${t.clusterReportCount} in 100m cluster)`
          : "";
      count.textContent = `${t.reportCount} report${t.reportCount === 1 ? "" : "s"}${clusterNote} · Ward ${t.wardInfo.wardNo} ${t.wardInfo.wardName}`;
      popup.append(title, body, count);
      if (P1_WARD_ENABLED) {
        const st = document.createElement("div");
        st.style.marginTop = "4px";
        st.style.fontWeight = "600";
        st.textContent = `Status: ${status}${t.disputed ? " · DISPUTED" : ""}${t.proofPhotoUrl ? " · Proof uploaded" : ""}`;
        popup.append(st);
      }
      if (P4_ESCALATION_ENABLED && t.slaBreached) {
        const esc = document.createElement("div");
        esc.style.marginTop = "4px";
        esc.style.color = "#991b1b";
        esc.style.fontWeight = "700";
        esc.textContent = `Escalated: ${getEscalationRole(getEscalationLevel(t))} (SLA Breach)`;
        popup.append(esc);
      }
      if (isResolved && (t.originalPhotoUrl || t.proofPhotoUrl)) {
        const pair = document.createElement("div");
        pair.style.display = "grid";
        pair.style.gridTemplateColumns = "1fr 1fr";
        pair.style.gap = "6px";
        pair.style.marginTop = "6px";
        pair.style.minWidth = "190px";
        const makeTile = (label: string, src?: string) => {
          const box = document.createElement("div");
          const cap = document.createElement("div");
          cap.style.fontSize = "10px";
          cap.style.fontWeight = "700";
          cap.textContent = label;
          box.appendChild(cap);
          if (src) {
            const img = document.createElement("img");
            img.src = src;
            img.alt = label;
            img.style.width = "100%";
            img.style.height = "58px";
            img.style.objectFit = "cover";
            img.style.borderRadius = "4px";
            box.appendChild(img);
          } else {
            const empty = document.createElement("div");
            empty.textContent = "No photo";
            empty.style.fontSize = "10px";
            empty.style.color = "#5d6578";
            empty.style.padding = "18px 4px";
            empty.style.textAlign = "center";
            empty.style.border = "1px dashed #dfe2dc";
            empty.style.borderRadius = "4px";
            box.appendChild(empty);
          }
          return box;
        };
        pair.append(makeTile("Before", t.originalPhotoUrl), makeTile("After", t.proofPhotoUrl));
        popup.append(pair);
      }
      if (P0_VERIFICATION_ENABLED && t.safetyAdvisory) {
        const adv = document.createElement("div");
        adv.style.marginTop = "4px";
        adv.style.color = "#991b1b";
        adv.textContent = `Safety: ${t.safetyAdvisory}`;
        popup.append(adv);
      }
      if (!mapRef.current || !layerRef.current) return;
      L.marker([t.lat, t.lng], { icon }).bindPopup(popup).addTo(layer);
    });
    if (!fittedRef.current && tickets.length > 0 && isMapReady()) {
      mapRef.current!.fitBounds(
        L.latLngBounds(tickets.map((t) => [t.lat, t.lng] as [number, number])).pad(0.3),
        { animate: false },
      );
      fittedRef.current = true;
    }
  }, [tickets]);

  useEffect(() => {
    if (focus && isMapReady()) {
      mapRef.current!.setView([focus.lat, focus.lng], 16, { animate: false });
    }
  }, [focus]);

  return <div ref={elRef} className="map-box" role="region" aria-label="Neighbourhood issue map" />;
}
