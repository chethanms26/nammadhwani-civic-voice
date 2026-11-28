"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Severity, Ticket } from "@/lib/types";

const COLORS: Record<Severity, string> = { High: "#dc2626", Medium: "#d97706", Low: "#15803d" };

interface Props {
  tickets: Ticket[];
  focus: { lat: number; lng: number } | null;
}

export default function MapView({ tickets, focus }: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const fittedRef = useRef(false);

  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current).setView([12.956, 77.61], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      fittedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    tickets.forEach((t) => {
      // Fixed marker icon: self-contained divIcon (no default PNG asset paths to break in bundles)
      const icon = L.divIcon({
        className: "nd-pin",
        html: `<span style="background:${COLORS[t.severity]}">${Number(t.reportCount)}</span>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
        popupAnchor: [0, -14],
      });
      const popup = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = `${t.ticketId} · ${t.severity}`;
      const body = document.createElement("div");
      body.textContent = `${t.category} — ${t.landmark}`;
      const count = document.createElement("div");
      count.textContent = `${t.reportCount} report${t.reportCount === 1 ? "" : "s"} · Ward ${t.wardInfo.wardNo} ${t.wardInfo.wardName}`;
      popup.append(title, body, count);
      L.marker([t.lat, t.lng], { icon }).bindPopup(popup).addTo(layer);
    });
    if (!fittedRef.current && tickets.length > 0) {
      map.fitBounds(L.latLngBounds(tickets.map((t) => [t.lat, t.lng] as [number, number])).pad(0.3));
      fittedRef.current = true;
    }
  }, [tickets]);

  useEffect(() => {
    if (focus && mapRef.current) mapRef.current.setView([focus.lat, focus.lng], 16);
  }, [focus]);

  return <div ref={elRef} className="map-box" role="region" aria-label="Neighbourhood issue map" />;
}
