/** A chat with a scripted model behind the real transport, and everything that was sent to it. */
import { readUIMessageStream, type UIMessage } from "ai";
import { vi } from "vitest";
import { aboutChat } from "@/lib/about-app";
import { resetCatalogForTests } from "@/lib/catalog";
import type { Engine } from "@/lib/engine/protocol";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { createVaultTransport, type VaultTransportOptions } from "@/lib/transport";
import { engineFor } from "./engine-fakes";
import { bodyOf } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Step {
  text?: string;
  reasoning?: object[]; // reasoning_details, one per piece
  calls?: [name: string, input: object | string][]; // a string is sent as it is, valid or not
  usage?: object;
  finish?: string; // why it stopped, when that isn't the usual reason
  status?: number;
  error?: string;
}

/** The body of every request to the model since the script began. */
export let sent: any[] = [];

/** What the small model that runs web searches was sent, and what comes back. */
export const web = { sent: [] as any[], answer: (_body: any): Response | Promise<Response> => Response.json(found()) };

/** An answer of OpenRouter's to one web search. */
export const found = (pages: { title: string; url: string; content?: string }[] = [{ title: "Tide tables", url: "https://tides.example/kochi", content: "High tide is at 6:12." }], query = "kochi tides", cost: number | null = 0.0081) => ({
  output: [
    { type: "openrouter:web_search", status: "completed", action: { type: "search", query, sources: pages.map(({ url }) => ({ type: "url", url })) } },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: "The pages give a time for high tide.", annotations: pages.map((p) => ({ type: "url_citation", start_index: 0, end_index: 0, ...p })) }] },
  ],
  usage: { cost },
});

const model = (id: string, context_length: number, input_cache_write?: string) => ({ id, name: `Made up: ${id}`, context_length, pricing: { prompt: "0", completion: "0", input_cache_write } });
const MODELS = [
  model("small/model", 32_000), model("wide/model", 1_000_000),
  // these charge for keeping what they read
  ...["qwen/keeps", "openai/keeps", "google/keeps"].map((id) => model(id, 200_000, "0.000001")), model("qwen/forgets", 200_000),
  { ...model("thinks/some", 200_000), reasoning: { supported_efforts: ["xhigh", "high", "low", "none"], default_effort: "high" }, top_provider: { max_completion_tokens: 8_000 } },
];

/** A fake model that follows a script, one entry per request. */
export function script(...steps: Step[]) {
  sent = [];
  web.sent = [];
  resetCatalogForTests();
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    const u = String(url?.url ?? url);
    if (u.includes("/endpoints") || u.includes("/api/models/")) return Response.json({ data: { endpoints: [] } });
    if (u.includes("/models")) return Response.json({ data: MODELS });
    if (u.endsWith("/responses")) {
      init.signal?.throwIfAborted();
      web.sent.push(await bodyOf(init));
      return web.answer(web.sent.at(-1));
    }
    sent.push(await bodyOf(init));
    const step = steps[Math.min(sent.length, steps.length) - 1];
    if (step.status)
      return Response.json({ error: { code: step.status, message: step.error } }, { status: step.status, headers: { "retry-after-ms": "1" } });
    const tool_calls = step.calls?.map(([name, args], index) => ({
      index, id: `call-${sent.length}-${index}`, type: "function",
      function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
    }));
    const chunk = (delta: object, finish_reason: string | null, usage?: object) => ({ id: "x", model: "m", choices: [{ index: 0, delta, finish_reason }], usage });
    const chunks = [
      ...(step.reasoning ?? []).map((detail) => chunk({ role: "assistant", content: "", reasoning_details: [detail] }, null)),
      chunk({ role: "assistant", content: step.text ?? "", tool_calls }, null),
      chunk({}, step.finish ?? (step.calls ? "tool_calls" : "stop"), step.usage),
    ];
    return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", {
      headers: { "content-type": "text/event-stream" },
    });
  });
}

export const VAULT = {
  "Work/Plan.md": "---\ntags: plan\ndate: 2024-03-01\n---\n# Plan\nLaunch in spring. See [[Diary]].",
  "Work/Old.md": "---\ntags: plan\ndate: 2020-01-01\n---\n# Old plan\nLaunch someday.",
  "Journal/Diary.md": "---\ndate: 2024-03-02\n---\n# Diary\nThe launch scares me. See [[Plan]].",
};

export const ask = async (messages: any[], opts: Partial<VaultTransportOptions> = {}) => (await chatWith(opts))(messages);

/** For several questions in one chat, or one that is stopped. */
export async function chatWith(opts: Partial<VaultTransportOptions>) {
  const engine = opts.engine ?? ((await engineFor(VAULT)).engine as unknown as Engine);
  const about = { model: "small/model", chosenBy: "the user, for all chats" as const, effort: { asked: "usual" as const, own: false }, settings: DEFAULT_SETTINGS, vaultId: "here", messages: [] };
  const transport = createVaultTransport({
    getModel: () => "small/model", engine, vaultId: "here", getLeftOut: () => [], getLeftOutAnywhere: () => [], onError: (e) => String(e),
    getAbout: async () => aboutChat({ ...about, status: await engine.status() }), ...opts,
  });
  return async (messages: any[], abortSignal?: AbortSignal) => {
    const stream = await transport.sendMessages({ messages, trigger: "submit-message", chatId: "c", messageId: undefined, abortSignal });
    let reply: UIMessage | undefined;
    for await (const m of readUIMessageStream({ stream, onError: () => {} })) reply = m;
    return reply as any;
  };
}

export const user = (id: string, text: string) => ({ id, role: "user", parts: [{ type: "text", text }] });
