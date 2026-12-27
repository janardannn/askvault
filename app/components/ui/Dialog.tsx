"use client";

import { useRef } from "react";
import { useLayer } from "@/lib/use-layer";
import { IconButton } from "./Icon";

/** Keeps focus inside, closes on Escape or a click outside, and gives focus back. */
export function Dialog({
  label,
  className = "",
  onClose,
  children,
}: {
  label: string;
  className?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, { onClose, trap: true });
  return (
    <div className="backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`dialog ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
        <IconButton icon="close" label="Close" className="dialog-close" onClick={onClose} />
      </div>
    </div>
  );
}
