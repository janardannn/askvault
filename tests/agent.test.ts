import { DirectChatTransport } from "ai";
import { beforeEach, expect, test, vi } from "vitest";
import { createVaultAgent, type VaultAgentOptions } from "@/lib/agent";
import { resetCatalogForTests } from "@/lib/catalog";
import { fitToBudget } from "@/lib/context";

/* eslint-disable @typescript-eslint/no-explicit-any */
let sent: any[] = [];
beforeEach(() => {
  sent = [];
  resetCatalogForTests();
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    const u = String(url?.url ?? url);
    if (u.includes("/endpoints")) return Response.json({ data: { endpoints: [] } });
    if (u.includes("/models"))
      return Response.json({
        data: [{ id: "small/model", name: "Small: Model", context_length: 32000, pricing: { prompt: "0", completion: "0" } }],
      });
    sent.push(JSON.parse(init.body));
    const chunks = [
      { id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: "ok" } }] },
      { id: "x", model: "m", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ];
    return new Response(
      chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } },
    );
  });
});

async function send(messages: any[], opts: Partial<VaultAgentOptions> = {}) {
  const agent = createVaultAgent({ apiKey: "k", getModel: () => "small/model", root: {} as any, ...opts });
  const stream = await new DirectChatTransport({ agent } as any).sendMessages({ messages } as any);
  const reader = stream.getReader();
  while (!(await reader.read()).done);
  return sent[0];
}
const user = (id: string, text: string) => ({ id, role: "user", parts: [{ type: "text", text }] });

test("a long chat is trimmed to the model's window and keeps the latest question", async () => {
  const messages: any[] = [];
  for (let i = 0; i < 40; i++) {
    messages.push(user("u" + i, `turn ${i} ` + "x".repeat(8000)));
    messages.push({ id: "a" + i, role: "assistant", parts: [{ type: "text", text: "reply" }] });
  }
  messages.push(user("last", "final question"));
  const onCompact = vi.fn();
  const body = await send(messages, { onCompact });
  expect(JSON.stringify(body.messages).length / 4).toBeLessThan(21_000);
  expect(JSON.stringify(body.messages)).toContain("final question");
  expect(onCompact).toHaveBeenCalledOnce();
});

test("agent preferences reach the model", async () => {
  const body = await send([user("1", "hi")], { getExtra: () => "ALWAYS ANSWER IN RHYME" });
  expect(JSON.stringify(body.messages)).toContain("ALWAYS ANSWER IN RHYME");
});

test("providers that train on data are refused unless the user allows them", async () => {
  expect((await send([user("1", "hi")])).provider.data_collection).toBe("deny");
  sent = [];
  expect((await send([user("1", "hi")], { allowTraining: () => true })).provider.data_collection).toBe("allow");
});

test("older tool results are cleared when one turn grows too big, the newest stays", () => {
  const result = (id: string) => ({
    role: "tool",
    content: [{ type: "tool-result", toolCallId: id, toolName: "t", output: { type: "json", value: id.repeat(8000) } }],
  });
  const out = fitToBudget([{ role: "user", content: "q" }, result("a"), result("b"), result("c")], 3000).messages;
  expect(out).toHaveLength(4);
  expect(JSON.stringify(out[1])).toContain("removed to save space");
  expect(JSON.stringify(out[3])).toContain("cccc");
});
