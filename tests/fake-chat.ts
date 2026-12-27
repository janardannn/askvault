/** A chat with a scripted model behind the real transport, and everything that was sent to it. */
import { readUIMessageStream, type UIMessage } from "ai";
import { vi } from "vitest";
import { aboutChat } from "@/lib/about-app";
import { resetCatalogForTests } from "@/lib/catalog";
import type { Engine } from "@/lib/engine/protocol";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { createVaultTransport, type VaultTransportOptions } from "@/lib/transport";
import { engineFor } from "./engine-fakes";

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
  resetCatalogForTests();
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    const u = String(url?.url ?? url);
    if (u.includes("/endpoints")) return Response.json({ data: { endpoints: [] } });
    if (u.includes("/models")) return Response.json({ data: MODELS });
    sent.push(JSON.parse(init.body));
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

export async function ask(messages: any[], opts: Partial<VaultTransportOptions> = {}) {
  const engine = opts.engine ?? ((await engineFor(VAULT)).engine as unknown as Engine);
  const about = { model: "small/model", chosenBy: "the user, for all chats" as const, effort: { asked: "usual" as const, own: false }, settings: DEFAULT_SETTINGS, vaultId: "here", messages: [] };
  const transport = createVaultTransport({
    apiKey: "k", getModel: () => "small/model", engine, vaultId: "here", getLeftOut: () => [], getLeftOutAnywhere: () => [], onError: (e) => String(e),
    getAbout: async () => aboutChat({ ...about, status: await engine.status() }), ...opts,
  });
  const stream = await transport.sendMessages({ messages, trigger: "submit-message", chatId: "c", messageId: undefined, abortSignal: undefined });
  let reply: UIMessage | undefined;
  for await (const m of readUIMessageStream({ stream, onError: () => {} })) reply = m;
  return reply as any;
}

export const user = (id: string, text: string) => ({ id, role: "user", parts: [{ type: "text", text }] });
