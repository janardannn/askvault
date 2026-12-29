/** Shared fakes for interface tests: browser bits jsdom lacks, and a fake OpenRouter. */
import { vi } from "vitest";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function stubBrowser() {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  window.matchMedia = (globalThis as any).matchMedia;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // everything is in view
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private tell: (seen: { isIntersecting: boolean }[]) => void) {}
    observe() { this.tell([{ isIntersecting: true }]); }
    disconnect() {}
  });
  Element.prototype.scrollIntoView = () => {};
  HTMLCanvasElement.prototype.getContext = (() => null) as any;
}

export const freeModel = (id: string, name: string, extra: object = {}) => ({
  id, name, context_length: 128_000, pricing: { prompt: "0", completion: "0" },
  architecture: { output_modalities: ["text"] }, expiration_date: null, ...extra,
});

/** `end` is what comes with the last piece, such as what it used. */
export function sse(text: string, end: object = {}): Response {
  const chunks = [
    { id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: text } }] },
    { id: "x", model: "m", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], ...end },
  ];
  return new Response(
    chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  );
}

/** The body of a request as it was before it was packed. */
export async function bodyOf(init: RequestInit): Promise<any> {
  if (typeof init.body === "string") return JSON.parse(init.body);
  return new Response((init.body as Blob).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

/** What was asked for the name of a chat, which happens by itself after its first answer. Empty it before a test that looks. */
export const namings: any[] = [];

/** Routes catalogue and uptime calls, and hands chat calls to `chat`. */
export function stubOpenRouter(models: object[], chat: (body: any) => Response | Promise<Response>) {
  const bodies: any[] = [];
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    const u = String(url?.url ?? url);
    if (u.includes("/endpoints") || u.includes("/api/models/"))
      return Response.json({ data: { endpoints: [{ uptime_last_1d: 100, uptime_last_30m: 100 }] } });
    if (u.includes("/models")) return Response.json({ data: models });
    const body = await bodyOf(init);
    if (String(body?.messages?.[0]?.content).startsWith("You name chats")) {
      namings.push(body);
      return new Response(null, { status: 500 });
    }
    bodies.push(body);
    return chat(body);
  });
  return bodies;
}

export async function until<T>(check: () => T | null | undefined | false, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting: " + check);
    await new Promise((r) => setTimeout(r, 20));
  }
}
