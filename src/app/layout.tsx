import type { Metadata } from "next";
import { Geist } from "next/font/google";
import Link from "next/link";
import "./globals.css";
import { Leaves } from "./flourish";

const sans = Geist({ subsets: ["latin"], weight: ["200", "300", "400", "500", "600"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: "Basil & Brass · RSVP desk",
  description: "Upload a guest list. Invitations, reminders, replies and the final headcount are handled by email.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={sans.variable}>
      <body>
        <Leaves />
        <div className="wrap">
          <header className="top">
            <Link className="brand" href="/">Basil &amp; Brass</Link>
            <span className="muted small">RSVP desk · Pune</span>
          </header>
          {children}
        </div>
      </body>
    </html>
  );
}
