"use client";

import { useRef, useState } from "react";
import { useLayer } from "@/lib/use-layer";

/** A button that opens a small panel next to it. */
export function Popover({
  label,
  button,
  className = "",
  buttonClass = "ghost-sm",
  align = "left",
  disabled,
  children,
}: {
  label: string;
  button: React.ReactNode;
  className?: string;
  buttonClass?: string;
  align?: "left" | "right";
  disabled?: boolean;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  return (
    <div className="popover-wrap" ref={wrap}>
      <button type="button" className={buttonClass} disabled={disabled} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        {button}
      </button>
      {open && (
        <PopoverBody label={label} className={`${className} align-${align}`} onClose={close} wrap={wrap}>
          {children(close)}
        </PopoverBody>
      )}
    </div>
  );
}

function PopoverBody({
  label,
  className,
  onClose,
  wrap,
  children,
}: {
  label: string;
  className: string;
  onClose: () => void;
  wrap: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, { onClose, outside: wrap });
  return (
    <div ref={ref} className={`popover ${className}`} role="dialog" aria-label={label} tabIndex={-1}>
      {children}
    </div>
  );
}
