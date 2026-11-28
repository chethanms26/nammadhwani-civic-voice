import { NextResponse } from "next/server";
import { readTickets } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const tickets = await readTickets();
  return NextResponse.json({ tickets, demoMode: !process.env.GEMINI_API_KEY?.trim() });
}
