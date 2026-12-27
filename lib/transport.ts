/** Connects useChat to the agent, and records what each answer used and cost. */

import { DirectChatTransport, type ChatTransport, type UIMessage } from "ai";
import { createVaultAgent, type VaultAgentOptions } from "./agent";
import type { MessageMeta } from "./engine/protocol";
import { answerWithoutLeftOut, modernTools } from "./history";

export interface VaultTransportOptions extends VaultAgentOptions {
  /** The vault that is open. An old chat may be about another one. */
  vaultId: string;
  /** Folders left out of any vault, for answers that aren't about this one. */
  getLeftOutAnywhere: () => string[];
  /** Gets the original error, and returns the text to show. */
  onError: (err: unknown) => string;
}

export function createVaultTransport(opts: VaultTransportOptions): ChatTransport<UIMessage> {
  const agent = createVaultAgent(opts);

  return {
    async sendMessages({ messages, abortSignal, ...rest }) {
      const turn = new DirectChatTransport({
        agent,
        messageMetadata: stamp(opts.getModel(), opts.vaultId),
        onError: opts.onError,
        // a tool that failed is for the model to deal with; the answer goes on
        redactToolErrors: false,
      });
      // instructions come from askvault alone, never from a saved or imported chat
      const said = messages.filter((m) => m.role !== "system");
      const isHere = (m: UIMessage) => (m.metadata as MessageMeta | undefined)?.vaultId === opts.vaultId;
      const sendable = (await modernTools(said, agent.tools)).map((m) =>
        isHere(m) ? m : answerWithoutLeftOut(m, opts.getLeftOutAnywhere()),
      ) as never[];
      return turn.sendMessages({ ...rest, messages: sendable, abortSignal });
    },
    reconnectToStream: async () => null, // there is no server to reconnect to
  };
}

/** Metadata for one answer. A turn can take many calls, so usage is a running total. */
function stamp(model: string, vaultId: string) {
  const usage: NonNullable<MessageMeta["usage"]> = { input: 0, output: 0, cost: null };
  return ({ part }: { part: StreamPart }): MessageMeta | Partial<MessageMeta> | undefined => {
    if (part.type === "start") return { createdAt: new Date().toISOString(), model, vaultId };
    if (part.type !== "finish-step") return undefined;
    usage.input += part.usage?.inputTokens ?? 0;
    usage.output += part.usage?.outputTokens ?? 0;
    const cost = part.providerMetadata?.openrouter?.usage?.cost;
    if (typeof cost === "number") usage.cost = (usage.cost ?? 0) + cost;
    // the raw count, since the SDK's own says 0 when nothing was reported
    const cached = part.usage?.raw?.prompt_tokens_details?.cached_tokens;
    if (typeof cached === "number") usage.cached = (usage.cached ?? 0) + cached;
    // sent after every step, so an answer that is stopped still has its cost
    return { usage: { ...usage } };
  };
}

interface StreamPart {
  type: string;
  usage?: { inputTokens?: number; outputTokens?: number; raw?: { prompt_tokens_details?: { cached_tokens?: unknown } } };
  providerMetadata?: { openrouter?: { usage?: { cost?: number } } };
}
