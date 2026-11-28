import type { Metadata } from "next";
import { Manrope } from "next/font/google";
import "./globals.css";

const sans = Manrope({ subsets: ["latin"], weight: ["300", "400", "500", "600"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: "Basil & Brass · RSVP desk",
  description: "Upload a guest list. Invitations, reminders, replies and the final headcount are handled by email.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={sans.variable}>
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
