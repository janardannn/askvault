"use client";

const STEP = 24;

/** The line between two panels: drag it, or use the arrow keys. */
export function Resizer({
  label,
  side,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  /** Which side of the line the resized panel is on. */
  side: "left" | "right";
  value: number;
  min: number;
  max: number;
  onChange: (width: number) => void;
}) {
  const sign = side === "left" ? 1 : -1;
  const set = (w: number) => onChange(Math.round(Math.min(max, Math.max(min, w))));

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const el = e.currentTarget;
    const from = e.clientX;
    el.setPointerCapture(e.pointerId);
    el.focus();
    const move = (m: PointerEvent) => set(value + sign * (m.clientX - from));
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const next = {
      ArrowLeft: value - sign * STEP,
      ArrowRight: value + sign * STEP,
      Home: min,
      End: max,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    set(next);
  }

  return (
    <div
      className="resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}
