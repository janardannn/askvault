"use client";

import { useEffect, useRef } from "react";

/**
 * Notes as drifting stars, with lines between those that are close. Calm at
 * rest. While the assistant searches (`active`) it wakes up: faster, brighter,
 * longer lines. `ripple()` sends a wave through it, when a question goes out.
 *
 * One still picture for people who prefer less motion, and it rests while hidden.
 */

/* the colours of kinds.css: notes most of all, then chats, reports, memory and the web */
const KINDS: [share: number, rgb: string][] = [
  [0.58, "164,148,255"],
  [0.76, "134,197,244"],
  [0.87, "239,197,133"],
  [0.95, "241,160,187"],
  [1, "131,219,183"],
];
const kindOf = () => {
  const x = Math.random();
  return KINDS.find(([share]) => x < share)?.[1] ?? KINDS[0][1];
};

/** How long a wave takes to cross the screen, in milliseconds. */
const WAVE = 1900;
const waves = new Set<(x: number, y: number) => void>();
/** Sends a wave through the stars from this place in the window. */
export function ripple(x: number, y: number) {
  for (const start of waves) start(x, y);
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  tw: number;
  twSpeed: number;
  rgb: string;
}

export function ConstellationField({
  active = false,
  density = 1,
  quiet = false,
}: {
  active?: boolean;
  density?: number;
  quiet?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let intensity = 0;
    let frameCount = 0;
    let raf = 0;
    let hidden = false;

    const pointer = { x: -9999, y: -9999, on: false };
    let wave: { x: number; y: number; at: number } | null = null;
    const rand = (a: number, b: number) => a + Math.random() * (b - a);

    function seed() {
      const target = Math.min(
        150,
        Math.max(30, Math.round(((width * height) / 15000) * density)),
      );
      particles = Array.from({ length: target }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: rand(-0.12, 0.12),
        vy: rand(-0.12, 0.12),
        r: rand(0.6, 1.9),
        tw: Math.random() * Math.PI * 2,
        twSpeed: rand(0.5, 1.5),
        rgb: kindOf(),
      }));
    }

    function resize() {
      const rect = canvas!.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      canvas!.width = Math.floor(width * dpr);
      canvas!.height = Math.floor(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
      if (reduce) draw(false);
    }

    function draw(animate: boolean) {
      const ctx2 = ctx!;
      frameCount++;
      const target = activeRef.current ? 1 : 0;
      if (animate) intensity += (target - intensity) * 0.045;
      else intensity = activeRef.current ? 0.5 : 0.12;

      const speed = 1 + intensity * 1.7;
      const linkDist = 118 + intensity * 64;
      const linkAlpha = 0.16 + intensity * 0.24;

      ctx2.clearRect(0, 0, width, height);
      ctx2.globalCompositeOperation = "lighter";

      const age = wave ? (performance.now() - wave.at) / WAVE : 1;
      if (age >= 1) wave = null;
      const front = age * Math.hypot(width, height);

      for (const p of particles) {
        if (animate) {
          p.x += p.vx * speed;
          p.y += p.vy * speed;
          if (p.x < -24) p.x = width + 24;
          else if (p.x > width + 24) p.x = -24;
          if (p.y < -24) p.y = height + 24;
          else if (p.y > height + 24) p.y = -24;
        }
        const twinkle = animate
          ? 0.6 + 0.4 * Math.sin(frameCount * 0.02 * p.twSpeed + p.tw)
          : 0.85;
        let lit = 0;
        if (wave) {
          const dx = p.x - wave.x;
          const dy = p.y - wave.y;
          const away = Math.hypot(dx, dy) || 1;
          lit = Math.max(0, 1 - Math.abs(away - front) / 130) * (1 - age);
          p.x += (dx / away) * lit * 1.6;
          p.y += (dy / away) * lit * 1.6;
        }
        const a = Math.min(1, (0.45 + intensity * 0.4) * twinkle + lit * 0.7);
        const r = p.r * (1 + intensity * 0.35 + lit * 0.9) * 4;
        const g = ctx2.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, `rgba(${p.rgb},${a})`);
        g.addColorStop(1, `rgba(${p.rgb},0)`);
        ctx2.fillStyle = g;
        ctx2.beginPath();
        ctx2.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx2.fill();
      }

      ctx2.lineWidth = 1;
      const linkDist2 = linkDist * linkDist;
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < linkDist2) {
            const alpha = linkAlpha * (1 - Math.sqrt(d2) / linkDist);
            ctx2.strokeStyle = `rgba(${a.rgb},${alpha})`;
            ctx2.beginPath();
            ctx2.moveTo(a.x, a.y);
            ctx2.lineTo(b.x, b.y);
            ctx2.stroke();
          }
        }
        if (animate && pointer.on) {
          const dx = a.x - pointer.x;
          const dy = a.y - pointer.y;
          const pd = 170;
          const d2 = dx * dx + dy * dy;
          if (d2 < pd * pd) {
            const alpha = (0.22 + intensity * 0.28) * (1 - Math.sqrt(d2) / pd);
            ctx2.strokeStyle = `rgba(${a.rgb},${alpha})`;
            ctx2.beginPath();
            ctx2.moveTo(a.x, a.y);
            ctx2.lineTo(pointer.x, pointer.y);
            ctx2.stroke();
          }
        }
      }
      ctx2.globalCompositeOperation = "source-over";
    }

    function loop() {
      raf = requestAnimationFrame(loop);
      if (!hidden) draw(true);
    }

    function onMove(e: PointerEvent) {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.on = true;
    }
    function onLeave() {
      pointer.on = false;
      pointer.x = pointer.y = -9999;
    }
    function onVis() {
      hidden = document.hidden;
    }

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const startWave = (x: number, y: number) => void (wave = { x, y, at: performance.now() });
    if (!reduce) {
      waves.add(startWave);
      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerleave", onLeave);
      document.addEventListener("visibilitychange", onVis);
      raf = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(raf);
      waves.delete(startWave);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [density]);

  return (
    <canvas
      ref={canvasRef}
      className="constellation"
      style={{ opacity: quiet ? 0.32 : 1 }}
      aria-hidden
    />
  );
}
