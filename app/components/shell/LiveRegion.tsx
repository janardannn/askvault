"use client";

import { useAnnouncement } from "@/lib/use-announce";

export function LiveRegion() {
  return (
    <div className="visually-hidden" role="status" aria-live="polite">
      {useAnnouncement()}
    </div>
  );
}
