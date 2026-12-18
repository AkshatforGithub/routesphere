export type Stop = {
  id: number; code: string; recipient: string; address: string; lat: number; lng: number; status: string; seq: number;
  eta: string | null; delayed: boolean; window_start: string; window_end: string; weight_kg: string; notes: string | null;
};
export type RouteRow = {
  id: number; vehicle_id: string; driver_id: string; driver_name: string; depot_id: string; status: string; planned_km: string;
  started_at: string | null; capacity_kg: string; pos_lat: number | null; pos_lng: number | null; pos_at: string | null; stops: Stop[];
};
export type ShipmentRow = {
  id: number; code: string; tracking_code: string; customer_id: string; depot_id: string; recipient: string; address: string;
  lat: number; lng: number; weight_kg: string; window_start: string; window_end: string; status: string; delayed: boolean;
  eta: string | null; vehicle_id: string | null; driver_name: string | null; version: number; notes: string | null; route_id: number | null;
};
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
export type Vehicle = {
  id: string; kind: string; capacity_kg: string; depot_id: string; status: string; service_due: string; service_overdue: boolean;
  odometer_km: number; lat: number | null; lng: number | null; position_at: string | null; route_id: number | null; route_status: string | null; driver_name: string | null;
};
export type Driver = { id: string; name: string; depot_id: string; active: boolean; route_id: number | null; vehicle_id: string | null };
export const DEPOTS: Record<string, { name: string; lat: number; lng: number }> = {
  "DEP-N": { name: "Depot North", lat: 41.9402, lng: -87.6551 },
  "DEP-S": { name: "Depot South", lat: 41.8497, lng: -87.6312 },
};
