"use client";
import { useEffect, useRef } from "react";
import type { Map as LMap, LayerGroup } from "leaflet";

export type MapRoute = {
  id: number; vehicle_id: string; status: string; pos_lat: number | null; pos_lng: number | null; depot_id: string;
  stops: { id: number; code: string; lat: number; lng: number; status: string; seq: number; delayed: boolean }[];
};
export type MapPoint = { lat: number; lng: number; label?: string; kind: "vehicle" | "stop" | "depot" | "dest"; color?: string };

const COLORS = ["#2bd4b4", "#f5a524", "#5b8def", "#c792ea", "#7fb77e"];
const DEPOTS: Record<string, [number, number]> = { "DEP-N": [41.9402, -87.6551], "DEP-S": [41.8497, -87.6312] };

/** Leaflet map (OpenStreetMap tiles, darkened in CSS). Draws routes with stop order, vehicle markers and depots, or a list of plain points. */
export default function FleetMap({ routes = [], points = [], selected, height = "100%" }: { routes?: MapRoute[]; points?: MapPoint[]; selected?: number | null; height?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const fitted = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !el.current) return;
      if (!map.current) {
        map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([41.895, -87.645], 12);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map.current);
        layer.current = L.layerGroup().addTo(map.current);
      }
      const g = layer.current!;
      g.clearLayers();
      const bounds: [number, number][] = [];
      const dot = (lat: number, lng: number, color: string, r: number, fill = true, label?: string, perm = false) => {
        const m = L.circleMarker([lat, lng], { radius: r, color, weight: 2, fillColor: fill ? color : "#0b1114", fillOpacity: 1 }).addTo(g);
        if (label) m.bindTooltip(label, { permanent: perm, direction: "right", className: "veh-label", offset: [8, 0] });
        bounds.push([lat, lng]);
        return m;
      };
      const pointsOnly = points.length > 0 && routes.length === 0;
      for (const [id, [lat, lng]] of Object.entries(DEPOTS)) {
        L.marker([lat, lng], { icon: L.divIcon({ className: "", html: `<div style="width:14px;height:14px;background:#e6edf0;border:2px solid #0b1114"></div>`, iconSize: [14, 14] }) })
          .bindTooltip(id === "DEP-N" ? "Depot North" : "Depot South", { className: "veh-label", direction: "right", offset: [8, 0] }).addTo(g);
        if (!pointsOnly) bounds.push([lat, lng]);
      }
      routes.forEach((r, i) => {
        const color = COLORS[i % COLORS.length];
        const dim = selected != null && selected !== r.id;
        const open = r.stops.filter((s) => !["delivered", "failed", "cancelled"].includes(s.status));
        const start: [number, number] = r.pos_lat != null && r.status === "active" ? [r.pos_lat, r.pos_lng!] : DEPOTS[r.depot_id];
        const line: [number, number][] = [start, ...open.map((s) => [s.lat, s.lng] as [number, number])];
        L.polyline(line, { color, weight: dim ? 2 : 3, opacity: dim ? 0.3 : 0.9, dashArray: r.status === "planned" ? "6 6" : undefined }).addTo(g);
        r.stops.forEach((s) => {
          const done = ["delivered", "failed"].includes(s.status);
          dot(s.lat, s.lng, s.delayed ? "#f5a524" : done ? "#4a5a62" : color, 5, done, `${s.seq}. ${s.code}${s.delayed ? " · delayed" : ""}`);
        });
        if (r.status === "active" && r.pos_lat != null) dot(r.pos_lat, r.pos_lng!, color, 9, true, r.vehicle_id, !dim);
      });
      for (const p of points) {
        const color = p.color ?? (p.kind === "vehicle" ? "#2bd4b4" : "#e6edf0");
        dot(p.lat, p.lng, color, p.kind === "vehicle" ? 9 : 6, p.kind !== "dest", p.label, p.kind === "vehicle");
      }
      if (!fitted.current && bounds.length > 1) {
        map.current!.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
        fitted.current = true;
      } else if (!fitted.current && bounds.length === 1) {
        map.current!.setView(bounds[0], 14);
        fitted.current = true;
      }
    })();
    return () => { cancelled = true; };
  }, [routes, points, selected]);

  useEffect(() => () => { map.current?.remove(); map.current = null; }, []);

  return <div ref={el} style={{ height, width: "100%" }} role="region" aria-label="Fleet map" />;
}
