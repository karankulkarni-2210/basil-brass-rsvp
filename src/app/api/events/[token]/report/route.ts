import { eventByToken } from "@/lib/view";


/** Plain-text final report: byte-identical to the host email body (same frozen snapshot). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const ev = await eventByToken((await params).token);
  if (!ev) return new Response("Not found\n", { status: 404 });
  if (!ev.report) return new Response("Replies are still open; the final report is produced at close.\n", { status: 409 });
  return new Response(ev.report.text, {
    headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="${ev.event_code}-final-headcount.txt"`, "cache-control": "no-store" },
  });
}
