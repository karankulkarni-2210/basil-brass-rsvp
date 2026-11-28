import { NextResponse } from "next/server";
import { eventByToken, eventView } from "@/lib/view";


export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const ev = await eventByToken((await params).token);
  if (!ev) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true, ...(await eventView(ev)) }, { headers: { "cache-control": "no-store" } });
}
