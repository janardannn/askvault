/**
 * Asks a model again when it fails before anyone has seen a word of its answer,
 * and carries out tool calls that it wrote down as text. What a person gets to
 * see is an answer, or a sentence that says why there is none.
 */

import type { LanguageModelMiddleware } from "ai";
import { LONGEST_STEP } from "./api";
import { BadAnswer, waitFor, wasCutOff, worthAnotherTry } from "./errors";
import { afterThoughts, isMarkup, safeLength, verdictOn, withoutEnding, writtenCalls, type ToolShape } from "./written-calls";

type Stream = NonNullable<LanguageModelMiddleware["wrapStream"]>;
type Asked = Parameters<Stream>[0];
type Params = Asked["params"];
type Answer = Awaited<ReturnType<Asked["model"]["doStream"]>>["stream"];
type Part = Answer extends ReadableStream<infer P> ? P : never;

/** One that ends this late was ended by askvault's server, and asking again would only cost the same once more. */
const TOO_LONG = LONGEST_STEP - 10_000;

/** What one try used and cost. */
export type Spent = Extract<Part, { type: "finish" }>;

export const TRIES = 3;

export interface SteadyOptions {
  /** Which try is running, from the second on. null once an answer comes in. */
  onTry?: (number: number | null) => void;
  /** A try that came to nothing was paid for all the same. Told at once, since the person can stop before there is an answer. */
  onSpent?: (spent: Spent) => void;
}

export function steady(options: SteadyOptions = {}): LanguageModelMiddleware {
  return {
    specificationVersion: "v3",
    wrapStream: async ({ model, params }) => {
      const parts = answerFrom(model, params, options);
      return {
        stream: new ReadableStream<Part>({
          async pull(controller) {
            try {
              const { done, value } = await parts.next();
              if (done) controller.close();
              else controller.enqueue(value);
            } catch (err) {
              controller.error(err);
            }
          },
          cancel: async () => void (await parts.return(undefined)),
        }),
      };
    },
  };
}

async function* answerFrom(model: Asked["model"], params: Params, { onTry, onSpent }: SteadyOptions): AsyncGenerator<Part, void> {
  let ask = params;
  for (let n = 1; ; n++) {
    let shown = false;
    let problem: unknown;
    const began = Date.now();
    try {
      const { stream } = await model.doStream(ask);
      for await (const part of readAnswer(stream, ask, onSpent)) {
        if (!shown && n > 1) onTry?.(null);
        shown = true;
        yield part;
      }
      return;
    } catch (err) {
      problem = err;
    }
    params.abortSignal?.throwIfAborted();
    if (Date.now() - began >= TOO_LONG && wasCutOff(problem)) problem = new BadAnswer("too-long", problem);
    // words before a call that can't be read stay true when the model goes on after them
    const garbled = problem instanceof BadAnswer && problem.kind === "garbled";
    const again = worthAnotherTry(problem);
    const wait = waitFor(problem, n);
    if ((shown && !garbled) || n === TRIES || !again || wait === null) {
      if (n > 1) onTry?.(null);
      yield { type: "error", error: shown && again && !garbled ? new BadAnswer("halfway", problem) : problem };
      return;
    }
    onTry?.(n + 1);
    if (garbled) ask = { ...params, prompt: [...params.prompt, reminder(params)] };
    await pause(wait, params.abortSignal);
  }
}

/** For the next try only. It never becomes a part of the chat. */
const reminder = ({ toolChoice }: Params): Params["prompt"][number] => ({
  role: "user",
  content: [
    {
      type: "text",
      text:
        toolChoice?.type === "none"
          ? "(askvault: your last reply was a tool call, and no more tools can be used for this question. Answer it now in plain words, from what you already have.)"
          : "(askvault: your last reply had a tool call written out as text, which can't be read. Call the tools the regular way, or answer in plain words.)",
    },
  ],
});

/** Gives nothing until there is something worth showing, and throws when an answer can't be used. */
async function* readAnswer(stream: Answer, params: Params, onSpent: SteadyOptions["onSpent"]): AsyncGenerator<Part, void> {
  const tools = (params.tools ?? []).filter((t) => t.type === "function") as ToolShape[];
  const mayCall = params.toolChoice?.type !== "none";
  const waiting: Part[] = []; // thoughts and the like, which nobody sees by themselves
  let said = ""; // in this answer, up to now
  let text: { start: Part & { type: "text-start" }; held: string; open: boolean } | null = null;
  let shown = false;
  let called = false;
  let wrote = false; // a call as text
  let refused = false; // a call that wasn't allowed any more
  let thought = false; // the answer began with thoughts in it
  let failed: BadAnswer | null = null; // it is only read on for what it cost
  const show = function* (...parts: Part[]) {
    shown = true;
    yield* waiting.splice(0);
    yield* parts;
  };
  /** Shows held text up to `length`. */
  const release = function* (length: number) {
    if (!text || !length) return;
    const words = text.held.slice(0, length);
    text.held = text.held.slice(length);
    said += words;
    yield* show(...(text.open ? [] : [text.start]), { type: "text-delta", id: text.start.id, delta: words });
    text.open = true;
  };
  /** Decides about what was held back, once no more of it can come. */
  const settle = function* () {
    if (!text) return;
    if (!said.trim()) text.held = afterThoughts(text.held) ?? "";
    text.held = withoutEnding(text.held);
    const held = safeLength(said, text.held, tools) < text.held.length ? text.held : "";
    // the same call can come the regular way too, with its markup left in the text
    const calls = held && mayCall && !called ? writtenCalls(held, tools) : [];
    if (held.trim() && !calls.length) {
      const verdict = verdictOn(said, held, tools);
      if (called && (verdict !== "text" || isMarkup(held))) text.held = "";
      else if (verdict !== "text") failed = new BadAnswer(verdict === "page" ? "broken" : "garbled", held);
    }
    if (!calls.length && !failed && text.held.trim()) yield* release(text.held.length);
    if (text.open) yield { type: "text-end", id: text.start.id } as Part;
    text = null;
    for (const { name, input } of calls) {
      called = wrote = true;
      yield* show({ type: "tool-call", toolCallId: `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`, toolName: name, input });
    }
  };

  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value: part } = await reader.read();
      if (done) break;
      if (part.type === "finish") {
        yield* settle();
        const problem = failed ?? problemWith(part, { shown, called, refused });
        if (problem) {
          onSpent?.(part);
          throw problem;
        }
        const unified = wrote ? "tool-calls" : refused ? "stop" : part.finishReason.unified;
        yield* show({ ...part, finishReason: { ...part.finishReason, unified } });
        return;
      }
      if (part.type === "error") throw failed ?? part.error;
      if (failed) continue;
      if (part.type === "text-start") {
        yield* settle();
        text = { start: part, held: "", open: false };
      } else if (part.type === "text-delta" && text) {
        text.held += part.delta;
        const words = said.trim() ? text.held : afterThoughts(text.held);
        if (words === null) continue; // still thinking
        if (words !== text.held) thought = true;
        text.held = thought && !said ? words.trimStart() : words;
        yield* release(safeLength(said, text.held, tools));
      } else if (part.type === "text-end") yield* settle();
      else if (part.type.startsWith("tool-") && !mayCall) refused = true;
      else if (part.type.startsWith("tool-") || part.type === "file" || part.type === "source") {
        if (part.type === "tool-call") called = true;
        yield* show(part);
      } else if (shown) yield part;
      else waiting.push(part);
    }
    throw failed ?? new BadAnswer("broken");
  } finally {
    void reader.cancel().catch(() => {}); // nobody reads on
  }
}

/** Why an answer that ended leaves the person with nothing, or with half of it. */
function problemWith({ finishReason: { unified, raw } }: Spent, { shown, called, refused }: { shown: boolean; called: boolean; refused: boolean }): BadAnswer | null {
  if (called || unified === "length") return null; // running out of room has its own notice
  if (unified === "content-filter") return new BadAnswer("filtered");
  if (refused) return shown ? null : new BadAnswer("garbled");
  // without a reason to stop, the connection only ended
  if (!raw || unified === "error") return new BadAnswer("broken");
  return shown ? null : new BadAnswer("empty");
}

function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((done, stopped) => {
    const stop = () => {
      clearTimeout(timer);
      stopped(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      done();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}
