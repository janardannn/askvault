/** Connects useChat to the agent, and records what each answer used and cost. */

import { DirectChatTransport, type ChatTransport, type UIMessage } from "ai";
import { createVaultAgent, longestFor, type VaultAgentOptions } from "./agent";
import type { Report } from "./analysis/types";
import { forModel, roomFor } from "./attach/send";
import { ensureCatalog, findModel } from "./catalog";
import { getContextLength } from "./context";
import { effortFor } from "./effort";
import type { MessageMeta } from "./engine/protocol";
import { hasAnswer, messageWithoutLeftOut, modernTools, withLastWords, withoutLeftOutElsewhere } from "./history";
import { reportsIn, withReports } from "./thorough";

export interface VaultTransportOptions extends VaultAgentOptions {
  /** The vault that is open. An old chat may be about another one. */
  vaultId: string;
  /** Folders left out of any vault, for messages that aren't about this one. */
  getLeftOutAnywhere: () => string[];
  /** A report that answers a question in this chat. */
  getReport?: (id: string) => Promise<Report | null>;
  /** Gets the original error, and returns the text to show. */
  onError: (err: unknown) => string;
}

export function createVaultTransport(opts: VaultTransportOptions): ChatTransport<UIMessage> {
  const agent = createVaultAgent(opts);

  return {
    async sendMessages({ messages, abortSignal, ...rest }) {
      await ensureCatalog(); // it says whether the model can look at pictures, and how long it can think
      const model = opts.getModel();
      const limited = longestFor(model, opts.getOptions?.().length ?? 0) !== undefined;
      const turn = new DirectChatTransport({
        agent,
        messageMetadata: stamp({ model, vaultId: opts.vaultId, effort: effortFor(model, opts.getEffort?.() ?? "usual") ?? undefined }, limited),
        onError: opts.onError,
        // a tool that failed is for the model to deal with; the answer goes on
        redactToolErrors: false,
      });
      // instructions come from askvault alone, never from a saved or imported chat
      const reports = new Map(await Promise.all(reportsIn(messages).map(async (id) => [id, await opts.getReport?.(id)] as const)));
      const room = roomFor(await getContextLength(model), opts.getOptions?.().space);
      const said = withReports(messages, (id) => reports.get(id), { vaultId: opts.vaultId, room }).filter((m) => m.role !== "system");
      const isHere = (m: UIMessage) => (m.metadata as MessageMeta | undefined)?.vaultId === opts.vaultId;
      const sees = !!findModel(model)?.sees;
      const sendable = (await modernTools(said, agent.tools))
        .filter((m) => m.role === "user" || hasAnswer(m)) // some companies refuse a chat with an answer that is only thoughts
        .map(withLastWords)
        .map((m) => forModel(m, { sees }))
        .map((m) => (isHere(m) ? withoutLeftOutElsewhere : messageWithoutLeftOut)(m, opts.getLeftOutAnywhere())) as never[];
      return turn.sendMessages({ ...rest, messages: sendable, abortSignal });
    },
    reconnectToStream: async () => null, // there is no server to reconnect to
  };
}

/** Metadata for one answer. A turn can take many calls, so usage is a running total. */
function stamp(about: Pick<MessageMeta, "model" | "vaultId" | "effort">, limited: boolean) {
  const usage: NonNullable<MessageMeta["usage"]> = { input: 0, output: 0, cost: null };
  return ({ part }: { part: StreamPart }): MessageMeta | Partial<MessageMeta> | undefined => {
    if (part.type === "start") return { createdAt: new Date().toISOString(), ...about };
    if (part.type !== "finish-step") return undefined;
    usage.input += part.usage?.inputTokens ?? 0;
    usage.output += part.usage?.outputTokens ?? 0;
    const cost = part.providerMetadata?.openrouter?.usage?.cost;
    if (typeof cost === "number") usage.cost = (usage.cost ?? 0) + cost;
    // the raw count, since the SDK's own says 0 when nothing was reported
    const cached = part.usage?.raw?.prompt_tokens_details?.cached_tokens;
    if (typeof cached === "number") usage.cached = (usage.cached ?? 0) + cached;
    // sent after every step, so an answer that is stopped still has its cost
    // no other step follows one that ran out of room
    const cut = limited ? ("limit" as const) : ("model" as const);
    return { usage: { ...usage }, ...(part.finishReason === "length" && { cut }) };
  };
}

interface StreamPart {
  type: string;
  finishReason?: string;
  usage?: { inputTokens?: number; outputTokens?: number; raw?: { prompt_tokens_details?: { cached_tokens?: unknown } } };
  providerMetadata?: { openrouter?: { usage?: { cost?: number } } };
}
