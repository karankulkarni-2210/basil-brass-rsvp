import { connection, NextResponse } from "next/server";
import { outbound, REQUIRED_ENV } from "@/lib/server";


/** Lists only the NAMES of missing settings, never values. */
export async function GET() {
  await connection(); // read env at request time, not build time
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  return NextResponse.json({ ok: missing.length === 0, missing, gemini_model: process.env.GEMINI_MODEL || "gemini-3.8-flash", outbound: outbound() });
}
