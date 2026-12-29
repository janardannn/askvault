"use client";

import { useEffect, useImperativeHandle, useRef } from "react";
import type { Graph } from "@/lib/memory/graph";
import { Layout, type Dot } from "@/lib/memory/layout";

/* one colour for each theme, in the family of base.css, and again from the start after the last */
export const THEME_COLOURS = ["241,160,187", "134,197,244", "239,197,133", "131,219,183", "184,172,255", "244,150,128", "150,220,232", "216,206,120"];

export interface GraphHandle {
  zoom(by: number): void;
  /** Everything, or these. */
  fit(ids?: ReadonlySet<string>): void;
}

const CLICK = 5; // pixels a pointer may move and still mean a click

/** The memory as a picture. The list next to it has everything too, for keyboards and screen readers. */
export function MemoryGraph({ graph, chosen, found, onChoose, ref }: { graph: Graph; chosen: string | null; /** What fits the search. Null without one. */ found: ReadonlySet<string> | null; onChoose: (id: string | null) => void; ref?: React.Ref<GraphHandle> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layout = useRef<Layout>(null);
  layout.current ??= new Layout();
  const now = useRef({ graph, chosen, found, onChoose });
  now.current = { graph, chosen, found, onChoose };
  const redraw = useRef(() => {});
  const uncover = useRef<(id: string) => void>(() => {});
  const handle = useRef<GraphHandle>({ zoom: () => {}, fit: () => {} });
  useImperativeHandle(ref, () => ({ zoom: (by) => handle.current.zoom(by), fit: (ids) => handle.current.fit(ids) }), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const map = layout.current!;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const view = { x: 0, y: 0, scale: 1 }; // what is in the middle, and how large
    let follows = true; // the picture fits itself until someone moves it
    let glide: Dot | null = null; // on the way to what was chosen, which can still move itself
    let [width, height, raf] = [0, 0, 0];
    let hover: Dot | null = null;
    const pointers = new Map<number, { x: number; y: number }>();
    let grabbed: { dot: Dot | null; x: number; y: number; moved: boolean } | null = null;

    const toWorld = (x: number, y: number) => ({ x: (x - width / 2) / view.scale + view.x, y: (y - height / 2) / view.scale + view.y });
    /** The card covers part of the picture, and what was chosen shouldn't be behind it. */
    const free = () => (width < 700 ? { right: width, bottom: height * 0.42 } : { right: width - 390, bottom: height });
    const fitted = (ids?: ReadonlySet<string>) => {
      const b = map.bounds(ids);
      return { x: b.x, y: b.y, scale: Math.min(1.7, Math.max(0.15, Math.min((width - 90) / (b.width + 90), (height - 90) / (b.height + 90)))) };
    };

    const draw = () => {
      raf = 0;
      const { graph, chosen, found } = now.current;
      const moving = map.tick();
      if (follows) {
        const to = fitted();
        const step = moving && !calm ? 0.14 : 1;
        view.x += (to.x - view.x) * step;
        view.y += (to.y - view.y) * step;
        view.scale += (to.scale - view.scale) * step;
      }
      if (glide) {
        const step = calm ? 1 : 0.16;
        const { right, bottom } = free();
        const [dx, dy] = [glide.x + (width - right) / 2 / view.scale - view.x, glide.y + (height - bottom) / 2 / view.scale - view.y];
        view.x += dx * step;
        view.y += dy * step;
        if (!moving && Math.hypot(dx, dy) * view.scale < 0.5) glide = null;
      }
      const dpr = Math.min(devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.translate(width / 2, height / 2);
      ctx.scale(view.scale, view.scale);
      ctx.translate(-view.x, -view.y);

      const centre = hover?.id ?? chosen;
      const near = centre && graph.nodes[centre] ? new Set([centre, ...graph.nodes[centre].links, graph.nodes[centre].parent, ...Object.values(graph.nodes).filter((n) => n.parent === centre).map((n) => n.id)]) : null;
      const strength = (id: string) => (found && !found.has(id) ? 0.13 : near && !near.has(id) ? 0.32 : 1);
      const line = (a: Dot, b: Dot, across: boolean) => {
        const lit = near?.has(a.id) && near.has(b.id) && (a.id === centre || b.id === centre);
        const alpha = Math.min(strength(a.id), strength(b.id)) * (lit ? 0.75 : across ? 0.3 : 0.24);
        ctx.strokeStyle = `rgba(${THEME_COLOURS[a.theme % THEME_COLOURS.length]},${alpha})`;
        ctx.lineWidth = (lit ? 1.6 : 1) / Math.sqrt(view.scale);
        ctx.setLineDash(across ? [4, 5] : []);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        if (across) ctx.quadraticCurveTo((a.x + b.x) / 2 + (b.y - a.y) * 0.12, (a.y + b.y) / 2 - (b.x - a.x) * 0.12, b.x, b.y);
        else ctx.lineTo(b.x, b.y);
        ctx.stroke();
      };
      for (const n of Object.values(graph.nodes)) {
        const a = map.dots.get(n.id);
        if (!a) continue;
        const parent = n.parent && map.dots.get(n.parent);
        if (parent) line(a, parent, false);
        for (const to of n.links) if (n.id < to && map.dots.has(to)) line(a, map.dots.get(to)!, true);
      }
      ctx.setLineDash([]);
      for (const d of map.dots.values()) {
        const rgb = THEME_COLOURS[d.theme % THEME_COLOURS.length];
        const alpha = strength(d.id);
        const is = d.id === chosen || d === hover;
        if (d.depth < 2 || is) {
          const glow = ctx.createRadialGradient(d.x, d.y, d.r * 0.4, d.x, d.y, d.r * (d.depth ? 2.4 : 3.2));
          glow.addColorStop(0, `rgba(${rgb},${alpha * (is ? 0.5 : 0.26)})`);
          glow.addColorStop(1, `rgba(${rgb},0)`);
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r * 3.2, 0, 7);
          ctx.fill();
        }
        ctx.fillStyle = `rgba(${rgb},${alpha * (d.depth === 0 ? 0.95 : 0.78)})`;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, 7);
        ctx.fill();
        if (d.id === chosen || graph.nodes[d.id]?.pinned) {
          ctx.strokeStyle = d.id === chosen ? "rgba(255,255,255,0.9)" : `rgba(${rgb},${alpha * 0.8})`;
          ctx.lineWidth = 1.5 / view.scale;
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r + 3.5 / view.scale, 0, 7);
          ctx.stroke();
        }
      }
      // names last, over everything. Those further down appear as one comes closer
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const font = getComputedStyle(canvas).fontFamily;
      const isNear = (d: Dot) => near?.has(d.id) || found?.has(d.id);
      const rank = (d: Dot) => (d.id === centre ? 0 : isNear(d) ? 1 + d.depth / 10 : 2 + d.depth);
      const taken: [x: number, y: number, half: number, height: number][] = [];
      for (const d of [...map.dots.values()].sort((a, b) => rank(a) - rank(b))) {
        const node = graph.nodes[d.id];
        const alpha = strength(d.id);
        const shows = d.depth === 0 || isNear(d) || view.scale > (d.depth === 1 ? 0.55 : 1.05);
        if (!node || !shows || alpha < 0.2) continue;
        const size = (d.depth === 0 ? 14 : 12) / view.scale;
        ctx.font = `${d.depth === 0 ? 600 : 450} ${size}px ${font}`;
        const words = node.title.length > 30 && d.id !== centre ? `${node.title.slice(0, 28)}…` : node.title;
        const [half, y] = [ctx.measureText(words).width / 2, d.y + d.r + 5 / view.scale];
        // one name on top of another can't be read, so the more important one stays
        if (taken.some(([tx, ty, th, theight]) => Math.abs(tx - d.x) < th + half && Math.abs(ty - y) < Math.max(theight, size) * 1.15)) continue;
        taken.push([d.x, y, half, size]);
        ctx.lineWidth = 4 / view.scale;
        ctx.strokeStyle = `rgba(8,8,12,${alpha * 0.85})`;
        ctx.strokeText(words, d.x, y);
        ctx.fillStyle = `rgba(240,239,246,${alpha * (d.depth === 0 ? 0.96 : 0.76)})`;
        ctx.fillText(words, d.x, y);
      }
      if (moving || glide) again();
    };
    const again = () => (raf ||= requestAnimationFrame(draw));
    redraw.current = again;

    const measure = () => {
      const box = canvas.getBoundingClientRect();
      [width, height] = [box.width, box.height];
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      again();
    };
    const zoomAt = (x: number, y: number, by: number) => {
      follows = false;
      glide = null;
      const before = toWorld(x, y);
      view.scale = Math.min(4, Math.max(0.12, view.scale * by));
      const after = toWorld(x, y);
      view.x += before.x - after.x;
      view.y += before.y - after.y;
      again();
    };
    handle.current = {
      zoom: (by) => zoomAt(width / 2, height / 2, by),
      fit: (ids) => {
        follows = !ids?.size;
        glide = null;
        Object.assign(view, fitted(ids?.size ? ids : undefined));
        again();
      },
    };
    uncover.current = (id) => {
      const dot = map.dots.get(id);
      if (!dot || !width) return;
      const { right, bottom } = free();
      const at = { x: (dot.x - view.x) * view.scale + width / 2, y: (dot.y - view.y) * view.scale + height / 2 };
      if (at.x > 40 && at.x < right - 40 && at.y > 30 && at.y < bottom - 40 && !follows) return;
      follows = false;
      glide = dot;
      view.scale = Math.max(view.scale, 0.8);
      again();
    };

    const place = (e: PointerEvent | WheelEvent) => {
      const box = canvas.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    const find = (p: { x: number; y: number }, touch: boolean) => {
      const at = toWorld(p.x, p.y);
      return map.at(at.x, at.y, (touch ? 18 : 7) / view.scale);
    };
    const down = (e: PointerEvent) => {
      if (e.button) return;
      const p = place(e);
      pointers.set(e.pointerId, p);
      canvas.setPointerCapture(e.pointerId);
      grabbed = pointers.size === 1 ? { dot: find(p, e.pointerType === "touch"), ...p, moved: false } : null;
      if (pointers.size > 1) map.release();
    };
    const move = (e: PointerEvent) => {
      const p = place(e);
      const before = pointers.get(e.pointerId);
      if (before && pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
        const spread = (q: { x: number; y: number }) => Math.max(1, Math.hypot(q.x - other.x, q.y - other.y));
        zoomAt((p.x + other.x) / 2, (p.y + other.y) / 2, spread(p) / spread(before));
      } else if (before && grabbed) {
        if (Math.hypot(p.x - grabbed.x, p.y - grabbed.y) > CLICK) grabbed.moved = true;
        if (grabbed.moved) {
          follows = false;
          glide = null;
          if (grabbed.dot) {
            const at = toWorld(p.x, p.y);
            map.hold(grabbed.dot.id, at.x, at.y);
          } else {
            view.x -= (p.x - before.x) / view.scale;
            view.y -= (p.y - before.y) / view.scale;
          }
          again();
        }
      } else if (!before) {
        const over = find(p, false);
        if (over !== hover) {
          hover = over;
          canvas.style.cursor = over ? "pointer" : "";
          again();
        }
      }
      if (before) pointers.set(e.pointerId, p);
    };
    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      map.release();
      if (grabbed && !grabbed.moved && e.type === "pointerup") now.current.onChoose(grabbed.dot?.id ?? null);
      grabbed = null;
      again();
    };
    const leave = () => {
      if (!hover) return;
      hover = null;
      again();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = place(e);
      if (e.ctrlKey || !e.deltaX) zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)));
      else {
        follows = false;
        glide = null;
        view.x += e.deltaX / view.scale;
        view.y += e.deltaY / view.scale;
        again();
      }
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("wheel", wheel, { passive: false });
    const sizes = new ResizeObserver(measure);
    sizes.observe(canvas);
    measure();
    return () => {
      sizes.disconnect();
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("wheel", wheel);
      redraw.current = () => {};
    };
  }, []);

  useEffect(() => {
    layout.current!.set(graph);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) layout.current!.settle();
    redraw.current();
  }, [graph]);
  useEffect(() => void redraw.current(), [chosen, found]);
  useEffect(() => void (chosen && uncover.current(chosen)), [chosen]);

  return <canvas ref={canvasRef} className="memory-canvas" role="img" aria-label="Your memory as a graph. The list has the same in words." />;
}
