"use client";

import { useSpotlight } from "@/lib/use-spotlight";
import { ConstellationField } from "../ConstellationField";
import { Gem } from "../Gem";

/** What every screen before the notes are open has in common. */
export function GateFrame({ wide = false, active = false, children }: { wide?: boolean; active?: boolean; children: React.ReactNode }) {
  useSpotlight();
  return (
    <main className="gate">
      <div className="aurora" aria-hidden />
      <ConstellationField density={0.9} active={active} />
      <div className={`gate-card glass spotlight ${wide ? "gate-wide" : ""}`}>{children}</div>
    </main>
  );
}

export function GateBrand({ children }: { children?: React.ReactNode }) {
  return (
    <div className="brand">
      <Gem size={46} />
      <div>
        <h1>askvault</h1>
        <p className="tagline">{children ?? "Talk to your notes. They stay on your computer."}</p>
      </div>
    </div>
  );
}

export const ErrorText = ({ text }: { text: string | null }) =>
  text ? (
    <p className="error" role="alert">
      {text}
    </p>
  ) : null;

export const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : "That didn’t work. Try again.");
