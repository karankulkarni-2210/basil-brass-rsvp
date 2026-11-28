import type { Metadata } from "next";
import { Suspense } from "react";
import Desk from "./desk";

export const metadata: Metadata = { title: "Event · Basil & Brass RSVP desk", robots: { index: false } };

async function Token({ params }: { params: Promise<{ token: string }> }) {
  return <Desk token={(await params).token} />;
}

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return <Suspense fallback={<p role="status">Loading event…</p>}><Token params={params} /></Suspense>;
}
