import { promises as fs } from "fs";
import os from "os";
import path from "path";
import type { Ticket, WardInfo } from "./types";
import { haversineMeters } from "./geo";

const DATA_DIR = path.join(process.cwd(), "data");
const TICKETS_FILE = path.join(DATA_DIR, "tickets.json");
const FALLBACK_TICKETS_FILE = path.join(os.tmpdir(), "tickets.json");
const WARDS_FILE = path.join(DATA_DIR, "wards.json");

let activeTicketsFile = TICKETS_FILE;

let queue: Promise<unknown> = Promise.resolve();
/** Serialises read-modify-write cycles on tickets.json. */
export function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

function isReadOnlyFileSystemError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EROFS" || code === "EACCES" || code === "EPERM";
}

async function activateFallbackTicketsFile(): Promise<void> {
  try {
    await fs.access(FALLBACK_TICKETS_FILE);
  } catch {
    const initial = await fs.readFile(TICKETS_FILE, "utf8").catch(() => "[]");
    await fs.writeFile(FALLBACK_TICKETS_FILE, initial, "utf8");
  }
  activeTicketsFile = FALLBACK_TICKETS_FILE;
}

async function getTicketsFile(): Promise<string> {
  if (activeTicketsFile !== FALLBACK_TICKETS_FILE) {
    try {
      await fs.access(FALLBACK_TICKETS_FILE);
      activeTicketsFile = FALLBACK_TICKETS_FILE;
    } catch {
      // The writable fallback has not been initialized yet.
    }
  }
  return activeTicketsFile;
}

export async function readTickets(): Promise<Ticket[]> {
  try {
    const raw = await fs.readFile(await getTicketsFile(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Ticket[]) : [];
  } catch {
    return [];
  }
}

export async function writeTickets(tickets: Ticket[]): Promise<void> {
  const write = async (file: string) => {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(tickets, null, 2), "utf8");
    await fs.rename(tmp, file);
  };

  try {
    const file = await getTicketsFile();
    if (file === TICKETS_FILE) await fs.mkdir(DATA_DIR, { recursive: true });
    await write(file);
  } catch (error) {
    if (!isReadOnlyFileSystemError(error) || activeTicketsFile === FALLBACK_TICKETS_FILE) throw error;
    await activateFallbackTicketsFile();
    await write(FALLBACK_TICKETS_FILE);
  }
}

export interface WardRecord extends WardInfo {
  lat: number;
  lng: number;
}

export async function readWards(): Promise<WardRecord[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(WARDS_FILE, "utf8"));
    return Array.isArray(parsed) ? (parsed as WardRecord[]) : [];
  } catch {
    return [];
  }
}

export async function findWard(lat: number, lng: number): Promise<WardInfo> {
  const wards = await readWards();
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
