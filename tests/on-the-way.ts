/** Everything the browser sends to the made-up askvault server, the way somebody in between would see it. */
import { vi } from "vitest";
import { PACKED } from "@/lib/api";
import type { FakeServer } from "./fake-server";

const unzipped = (bytes: Uint8Array<ArrayBuffer>) =>
  new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text().catch(() => "");

/** A text, and whatever else can be made of the parts of it without a key: what is only encoded or packed isn't locked. */
export async function allReadableIn(text: string): Promise<string> {
  const found = [text];
  for (const [part] of text.matchAll(/[A-Za-z0-9+/]{16,}={0,2}/g)) {
    const bytes = Uint8Array.from(Buffer.from(part, "base64"));
    found.push(Buffer.from(bytes).toString("latin1"), await unzipped(bytes), await unzipped(bytes.slice(12)));
  }
  return found.join("\n");
}

/** Takes the place of `fetch`, and passes everything on to the server. Addresses are written down as well as contents. */
export function watchTheWay(server: FakeServer) {
  const sent: { what: string; body: string }[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const packed = new Headers(init.headers).get(PACKED) === "gzip";
    const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
    sent.push({ what: `${init.method ?? "GET"} ${input instanceof Request ? input.url : input}`, body: packed ? await unzipped(bytes) : new TextDecoder().decode(bytes) });
    return server.fetch(input, init);
  });
  return { sent, readable: () => allReadableIn(sent.map((s) => `${s.what}\n${s.body}`).join("\n")) };
}
