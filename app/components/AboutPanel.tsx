"use client";

import { AboutContent } from "./AboutContent";
import { Dialog } from "./ui/Dialog";

export function AboutPanel({ onClose }: { onClose: () => void }) {
  return (
    <Dialog label="About askvault" className="about-panel" onClose={onClose}>
      <AboutContent />
    </Dialog>
  );
}
