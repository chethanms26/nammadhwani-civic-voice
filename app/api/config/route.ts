import { NextResponse } from "next/server";
import { ENABLE_SARVAM } from "@/lib/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const sarvamConfigured = Boolean(ENABLE_SARVAM && process.env.SARVAM_API_KEY?.trim());
  return NextResponse.json({ sarvamConfigured });
}
