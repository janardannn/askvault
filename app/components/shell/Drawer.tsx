"use client";

import { useRef } from "react";
import { useLayer } from "@/lib/use-layer";
import { IconButton } from "../ui/Icon";

/** A side panel on a narrow window: slides over the chat and closes like a dialog. */
export function Drawer({ side, label, onClose, children }: { side: "left" | "right"; label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, { onClose, trap: true });
  return (
    <div className="backdrop drawer-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`drawer drawer-${side}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {side === "left" && <IconButton icon="close" label="Close sidebar" className="drawer-close" onClick={onClose} />}
        {children}
      </div>
    </div>
  );
}
