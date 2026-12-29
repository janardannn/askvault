import type { Metadata } from "next";
import { Visits } from "./components/Visits";
import { sans, mono } from "./fonts";
import "./globals.css";

/** Every page is made anew for each visit, since its scripts carry a word that is only good once (see middleware.ts). */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "askvault",
  description: "Talk to your Obsidian vault. Your notes stay on your computer.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        {children}
        <div className="grain" aria-hidden />
        <Visits />
      </body>
    </html>
  );
}
