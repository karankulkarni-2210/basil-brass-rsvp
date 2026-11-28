import type { Metadata } from "next";
import { Newsreader, Instrument_Sans } from "next/font/google";
import "./globals.css";

const serif = Newsreader({ subsets: ["latin"], variable: "--font-serif" });
const sans = Instrument_Sans({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: "Basil & Brass · RSVP desk",
  description: "Upload a guest list. Invitations, reminders, replies and the final headcount are handled by email.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body>
        <div className="wrap">
          <header className="top">
            <a className="brand" href="/">Basil &amp; Brass</a>
            <span className="muted small">RSVP desk · Pune</span>
          </header>
          {children}
        </div>
      </body>
    </html>
  );
}
