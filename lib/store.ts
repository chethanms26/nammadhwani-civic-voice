import { promises as fs } from "fs";
import path from "path";
import type { Ticket, WardInfo } from "./types";
import { haversineMeters } from "./geo";

const DATA_DIR = path.join(process.cwd(), "data");
const TICKETS_FILE = path.join(DATA_DIR, "tickets.json");
const WARDS_FILE = path.join(DATA_DIR, "wards.json");

let queue: Promise<unknown> = Promise.resolve();
/** Serialises read-modify-write cycles on tickets.json. */
export function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export async function readTickets(): Promise<Ticket[]> {
  try {
    const raw = await fs.readFile(TICKETS_FILE, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Ticket[]) : [];
  } catch {
    return [];
  }
}

export async function writeTickets(tickets: Ticket[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${TICKETS_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(tickets, null, 2), "utf8");
  await fs.rename(tmp, TICKETS_FILE);
}

interface WardRecord extends WardInfo {
  lat: number;
  lng: number;
}

export async function findWard(lat: number, lng: number): Promise<WardInfo> {
  let wards: WardRecord[] = [];
  try {
    wards = JSON.parse(await fs.readFile(WARDS_FILE, "utf8")) as WardRecord[];
  } catch {
    /* fall through to default */
  }
  if (wards.length === 0) {
    return { wardNo: 0, wardName: "Unmapped", zone: "BBMP Central", officer: "BBMP Control Room", contact: "+91 80 0000 0000" };
  }
  let best = wards[0];
  let bestD = Infinity;
  for (const w of wards) {
    const d = haversineMeters(lat, lng, w.lat, w.lng);
    if (d < bestD) {
      bestD = d;
      best = w;
    }
  }
  return { wardNo: best.wardNo, wardName: best.wardName, zone: best.zone, officer: best.officer, contact: best.contact };
}

export function newTicketId(existing: Ticket[]): string {
  const ids = new Set(existing.map((t) => t.ticketId));
  for (let i = 0; i < 50; i++) {
    const id = `BBMP-2026-${Math.floor(1000 + Math.random() * 9000)}`;
    if (!ids.has(id)) return id;
  }
  return `BBMP-2026-${Date.now() % 100000}`;
}
