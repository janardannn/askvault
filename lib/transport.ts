/** Connects useChat to the agent, and records what each answer used and cost. */

import { DirectChatTransport, type ChatTransport, type UIMessage, type UIMessageChunk } from "ai";
import { createVaultAgent, longestFor, type VaultAgentOptions } from "./agent";
import type { Spent } from "./steady";
import type { Report } from "./analysis/types";
import { forModel, roomFor } from "./attach/send";
import { ensureCatalog, findModel } from "./catalog";
import { inputShare } from "./send-cost";
import { getContextLength } from "./context";
import { effortFor } from "./effort";
import type { MessageMeta } from "./engine/protocol";
import { withNotes, withoutMarks, type Sources } from "./keep";
import { hasAnswer, messageWithoutLeftOut, modernTools, withLastWords, withoutLeftOutElsewhere } from "./history";
import { asBackground, recall, type Recalled } from "./memory/recall";
import { withoutForgotten } from "./memory/tools";
import { catchUp } from "./settings";
import { reportsIn, withReports } from "./thorough";

export interface VaultTransportOptions extends VaultAgentOptions {
  /** The vault that is open. An old chat may be about another one. */
  vaultId: string;
  /** Folders left out of any vault, for messages that aren't about this one. */
  getLeftOutAnywhere: () => string[];
  /** Where the text of notes comes from that a saved chat only names. */
  sources?: Sources;
  /** A report that answers a question in this chat. */
  getReport?: (id: string) => Promise<Report | null>;
  /** Ids in the memory that are close to a question in meaning. */
  getClose?: (question: string) => Promise<string[]>;
  /** Gets the original error, and returns the text to show. */
  onError: (err: unknown) => string;
}

/** Shorter questions often mean the one before: "and what did it cost?" */
const SHORT = 60;
const wordsOf = (m: UIMessage) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");

export function createVaultTransport(opts: VaultTransportOptions): ChatTransport<UIMessage> {
  /** What went along from the memory, by question. Sent again in the same words, so that providers can reuse what they have read, but not once an entry in it was deleted. */
  const recalled = new Map<string, Recalled>();
  const remember = async (messages: UIMessage[]) => {
    const memory = opts.getMemory?.();
    if (!memory) return recalled.clear();
    const { nodes } = memory.graph;
    for (const [id, { ids, named }] of recalled) if ([...ids, ...named].some((n) => !nodes[n])) recalled.delete(id);
    const [question, before] = messages.filter((m) => m.role === "user").reverse();
    if (!question) return;
    const words = wordsOf(question).length < SHORT && before ? `${wordsOf(question)}\n${wordsOf(before)}` : wordsOf(question);
    recalled.set(question.id, recall(memory.graph, words, { close: (await opts.getClose?.(words)) ?? [] }));
  };
  const withMemory = (m: UIMessage): UIMessage => {
    const text = recalled.get(m.id)?.text;
    return text ? { ...m, parts: [...m.parts, { type: "text", text: asBackground(text) }] } : m;
  };
  let onSpent: ((spent: Spent) => void) | undefined; // of the answer that is being written
  const agent = createVaultAgent({ ...opts, onSpent: (spent) => onSpent?.(spent) });

  return {
    async sendMessages({ messages: shown, abortSignal, ...rest }) {
      await Promise.all([
        ensureCatalog(), // it says whether the model can look at pictures, and how long it can think
        catchUp(), // a folder can have been left out on another device, and this chat can have read it already
      ]);
      const model = opts.getModel();
      const limited = longestFor(model, opts.getOptions?.().length ?? 0) !== undefined;
      const messages = withoutMarks(opts.sources ? await withNotes(shown, opts.sources) : shown);
      await remember(messages);
      const ids = recalled.get(messages.at(-1)?.id ?? "")?.ids;
      const about = { model, vaultId: opts.vaultId, effort: effortFor(model, opts.getEffort?.() ?? "usual") ?? undefined, ...(ids?.length && { recalled: ids }) };
      const { onPart, addSpent } = stamp(about, limited);
      const turn = new DirectChatTransport({
        agent,
        messageMetadata: onPart,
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
        .map((m) => withoutForgotten(m, opts.getMemory?.()?.graph))
        .map((m) => (isHere(m) ? withoutLeftOutElsewhere : messageWithoutLeftOut)(m, opts.getLeftOutAnywhere()))
        .map(withMemory) as never[];
      // an answer that fails or is stopped ends without what it cost, so that goes along as soon as it is known
      let chunks: TransformStreamDefaultController<UIMessageChunk> | null = null;
      onSpent = (spent) => {
        const messageMetadata = addSpent(spent);
        try {
          chunks?.enqueue({ type: "message-metadata", messageMetadata });
        } catch {
          /* it was stopped just now */
        }
      };
      const stream = await turn.sendMessages({ ...rest, messages: sendable, abortSignal });
      return stream.pipeThrough(new TransformStream<UIMessageChunk, UIMessageChunk>({ start: (controller) => void (chunks = controller) }));
    },
    reconnectToStream: async () => null, // there is no server to reconnect to
  };
}

/** Metadata for one answer. A turn can take many calls, so usage is a running total. */
function stamp(about: Pick<MessageMeta, "model" | "vaultId" | "effort" | "recalled">, limited: boolean) {
  const usage: NonNullable<MessageMeta["usage"]> = { input: 0, output: 0, cost: null };
  const add = (step: { input?: number; output?: number; raw?: Raw; providerMetadata?: unknown }) => {
    const { input = 0, output = 0, raw } = step;
    usage.input += input;
    usage.output += output;
    const cost = (step.providerMetadata as { openrouter?: { usage?: { cost?: unknown } } } | undefined)?.openrouter?.usage?.cost;
    addCost(cost);
    // the raw count, since the SDK's own says 0 when nothing was reported
    const { cached_tokens: cached, cache_write_tokens: written } = raw?.prompt_tokens_details ?? {};
    if (typeof cached === "number") usage.cached = (usage.cached ?? 0) + cached;

    const { upstream_inference_prompt_cost: forInput, upstream_inference_completions_cost: forOutput } = raw?.cost_details ?? {};
    const share = inputShare(about.model ?? "", {
      input,
      output,
      ...(typeof cached === "number" && { cached }),
      ...(typeof written === "number" && { written }),
      ...(typeof forInput === "number" && typeof forOutput === "number" && { charged: { input: forInput, output: forOutput } }),
    });
    const forSent = typeof cost !== "number" ? null : cost === 0 ? 0 : share === null ? null : cost * share;
    usage.requests = (usage.requests ?? 0) + 1;
    usage.sent ??= { tokens: input, cost: forSent };
    // one that isn't known makes the sum unknown
    usage.inputCost = usage.inputCost === null || forSent === null ? null : (usage.inputCost ?? 0) + forSent;
  };
  const addCost = (cost: unknown) => {
    if (typeof cost === "number") usage.cost = (usage.cost ?? 0) + cost;
  };

  const onPart = ({ part }: { part: StreamPart }): MessageMeta | Partial<MessageMeta> | undefined => {
    if (part.type === "start") return { createdAt: new Date().toISOString(), ...about };
    // it is paid for apart from the model that asked for it
    if (part.type === "tool-result" && part.toolName === "search_web" && !Object(part.output).limit) {
      usage.web = (usage.web ?? 0) + 1;
      const { cost } = Object(part.output) as { cost?: unknown };
      addCost(cost);
      if (typeof cost === "number") usage.webCost = (usage.webCost ?? 0) + cost;
      return { usage: { ...usage } };
    }
    if (part.type !== "finish-step") return undefined;
    add({ input: part.usage?.inputTokens, output: part.usage?.outputTokens, raw: part.usage?.raw, providerMetadata: part.providerMetadata });
    // sent after every step, so an answer that is stopped still has its cost
    // no other step follows one that ran out of room
    const cut = limited ? ("limit" as const) : ("model" as const);
    return { usage: { ...usage }, ...(part.finishReason === "length" && { cut }) };
  };
  /** For a try that came to nothing. */
  const addSpent = ({ usage: used, providerMetadata }: Spent): Partial<MessageMeta> => {
    add({ input: used.inputTokens.total, output: used.outputTokens.total, raw: used.raw as Raw, providerMetadata });
    return { usage: { ...usage } };
  };
  return { onPart, addSpent };
}

type Raw =
  | {
      prompt_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null;
      cost_details?: { upstream_inference_prompt_cost?: unknown; upstream_inference_completions_cost?: unknown } | null;
    }
  | undefined;

interface StreamPart {
  type: string;
  toolName?: string;
  output?: unknown;
  finishReason?: string;
  usage?: { inputTokens?: number; outputTokens?: number; raw?: Raw };
  providerMetadata?: unknown;
}
