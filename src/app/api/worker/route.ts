import { NextResponse } from "next/server";
import { db, tick } from "@/lib/server";

export const maxDuration = 60;

/** Called by Supabase Cron (pg_net) with Authorization: Bearer <vault worker_secret>. */
export async function POST(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ok = token.length >= 32 && (await db().rpc("check_worker_token", { p_token: token })).data === true;
  if (!ok) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await tick()) });
}
