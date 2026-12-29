/**
 * Some models write a tool call into their answer as text, such as
 * <tool_call>{"name": "search_notes", ...}</tool_call>, where only the raw
 * markup would be shown. This finds it, and reads the call out of it.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ToolShape {
  name: string;
  /** JSON schema of its input. */
  inputSchema?: any;
}

export interface WrittenCall {
  name: string;
  input: string; // JSON
}

/** How the markup of different model families begins. */
const OPENINGS = [
  "<tool_call", "<|tool_call", "<｜tool", "<function=", "<function_call", "<invoke name=", "<minimax:tool_call",
  "<|python_tag|>", "<|channel|>", "<|start|>", "<|end|>", "<|return|>", "[tool_calls]", "[tool_call]",
];
/** The same with what follows, which tells a call from a sentence about one. */
const SHAPE = new RegExp(
  [
    String.raw`<function=["']?[\w.-]+`,
    String.raw`<invoke\s+name=`,
    String.raw`<function_calls?>\s*[<{[]`,
    String.raw`<(?:minimax:)?\|?tool_calls?\|?>\s*(?:[[{]|<\w|[\w.:-]+\s*(?:[{(]|<arg_key>|<\/tool_call))`,
    String.raw`<tool_call\s+(?:name|id|function)=`,
    String.raw`<\|tool_calls?_\w+\|>`,
    "<｜tool",
    String.raw`\[tool_calls?\]\s*(?:\[?\s*\{|[\w.-]+\s*(?:\[args\]\s*)?\{)`,
    String.raw`<\|python_tag\|>`,
    String.raw`<\|(?:channel|start)\|>[^<]*(?:<\|channel\|>)?\s*(?:commentary|\w*\s*to=)`,
  ].join("|"),
  "i",
);
/** Only when an answer starts like this: thoughts, and a page from a server in between. */
const FIRST = ["<think>", "<thinking>", "<!doctype html", "<html"];
/** A call can also be bare JSON, which has to be the whole answer. Also matches what may still become that. */
const JSON_START = /^\s*(?:`{1,2}$|```\w*\s*$|(?:```\w*\s*)?(?:\{|\[\s*(?:\{|$)))/;
/** From here on, JSON that names no tool is just JSON. */
const JSON_PATIENCE = 300;
/** The same for markup in the middle of an answer that doesn't take the shape of a call. */
const PATIENCE = 200;

/** Whether what comes at the end of `text` is inside a code block or inline code. */
function inCode(text: string): boolean {
  // a block can be in a quote or on a line of a list
  if ((text.match(/^[ \t]*(?:(?:>|[-*+]|\d+[.)])[ \t]*)*(?:```|~~~)/gm)?.length ?? 0) % 2) return true;
  return ((text.split("\n").at(-1) ?? "").match(/`/g)?.length ?? 0) % 2 === 1;
}

/** How much of `held` can be shown already. The rest is markup, or may turn out to be. `said` is what was shown before it. */
export function safeLength(said: string, held: string, tools: ToolShape[]): number {
  const low = held.toLowerCase();
  const isStart = !said.trim();
  const start = low.search(/\S/);
  if (isStart && start < 0) return 0;
  if (isStart && JSON_START.test(held)) {
    if (held.length < JSON_PATIENCE || namesTool(held, tools)) return 0;
  }
  const openings = [...OPENINGS, ...tools.map((t) => `<${t.name}`)];
  if (isStart && FIRST.some((f) => begins(low.slice(start), f))) return 0;
  for (let at = nextSign(low, 0); at >= 0; at = nextSign(low, at + 1)) {
    const rest = low.slice(at);
    if (!openings.some((o) => begins(rest, o)) || inCode(said + held.slice(0, at))) continue;
    if (rest.length > PATIENCE && !isCall(rest, tools)) continue;
    return at;
  }
  return held.length;
}

const nextSign = (text: string, from: number) => {
  const at = text.slice(from).search(/[<[]/);
  return at < 0 ? -1 : from + at;
};
/** It starts with `opening`, or could once more of it is there. */
const begins = (text: string, opening: string) => (text.length < opening.length ? opening.startsWith(text) : text.startsWith(opening));
const namesTool = (text: string, tools: ToolShape[]) => tools.some((t) => text.includes(t.name));

/** Whether markup has the shape of a call, also of one for a tool that isn't there. */
function isCall(text: string, tools: ToolShape[]): boolean {
  return SHAPE.test(text) || (tools.length > 0 && new RegExp(`<(${tools.map((t) => t.name).join("|")})(?:>\\s*[<{]|\\s*/>)`, "i").test(text));
}
/** It begins the way calls do, whatever comes after that. */
export const isMarkup = (text: string) => OPENINGS.some((o) => text.trimStart().toLowerCase().startsWith(o));

const ARGUMENTS = /"(arguments|parameters|args|input)"\s*:/;
/** JSON that tells what tools there are, or that has words around it, was written for the person. */
function isForReading(json: string): boolean {
  if (/"description"\s*:/.test(json) || /"(?:arguments|parameters|args|input)"\s*:\s*\{[^{}]*:\s*"(?:string|number|integer|boolean|array|object)"\s*[,}]/.test(json)) return true;
  let around = json.replace(/```\w*/g, "");
  const objects = [...objectsIn(around)];
  for (const { start, end } of objects.reverse()) around = around.slice(0, start) + around.slice(end);
  return objects.length > 0 && /[\p{L}\p{N}]/u.test(around);
}

/** The calls written in `text`, for the tools there are. */
export function writtenCalls(text: string, tools: ToolShape[]): WrittenCall[] {
  const bare = JSON_START.test(text);
  if (bare ? !ARGUMENTS.test(text) || isForReading(text) : !isCall(text, tools)) return [];
  const inJson = callsInJson(text, tools);
  return inJson.length ? inJson : callsInTags(text, tools);
}

/** What is left of held text that has no call in it: whether to show it, or to ask the model again. */
export function verdictOn(said: string, held: string, tools: ToolShape[]): "text" | "garbled" | "page" {
  const isStart = !said.trim();
  if (isStart && /^\s*<(!doctype html|html)/i.test(held)) return isErrorPage(held) ? "page" : "text";
  if (JSON_START.test(held)) {
    if (!namesTool(held, tools) || isForReading(held)) return "text";
    const isBroken = objectsIn(held.replace(/```\w*/g, "")).next().done;
    return ARGUMENTS.test(held) || (isBroken && /"(name|tool|tool_name|function)"\s*:/.test(held)) ? "garbled" : "text";
  }
  if (isCall(held, tools)) return "garbled";
  // an answer that is nothing but the start of a call, and not a sentence about it
  const words = held.replace(/<[^>]*>|\[[^\]]*\]/g, " ").match(/[\p{L}\p{N}_]+/gu)?.length ?? 0;
  return isStart && isMarkup(held) && words < 4 ? "garbled" : "text";
}

const PROBLEM = /\b[45]\d\d\b|error|bad gateway|unavailable|timed? ?out|forbidden|denied|just a moment|attention required|captcha/i;
/** A page that says something went wrong, rather than one the person asked for. */
export const isErrorPage = (html: string) => PROBLEM.test([...html.matchAll(/<(title|h1)[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => m[2]).join(" "));

/** Without thoughts that were written into the answer. null while they go on. */
export function afterThoughts(held: string): string | null {
  if (/^\s*<\|(?:channel|start)\|>/i.test(held)) {
    const final = /<\|channel\|>\s*final\b[^<]*(?:<\|constrain\|>\s*\w+\s*)?<\|message\|>/i.exec(held);
    if (final) return held.slice(final.index + final[0].length).replace(/^\s+/, "");
    return /\bto=[\w.]+/.test(held) ? held : null; // a call, or still thinking
  }
  const [open, tag] = /^\s*<(think|thinking)>/i.exec(held) ?? [];
  if (!open) return held;
  const end = held.toLowerCase().indexOf(`</${tag.toLowerCase()}>`);
  return end < 0 ? null : held.slice(end + tag.length + 3).replace(/^\s+/, "");
}

/** What some models put behind their last word. */
export const withoutEnding = (text: string) => text.replace(/\s*<\|(?:end|return|call)\|>\s*$/i, "");

// ---- the different ways to write a call ----------------------------------------

/** {"name": "search_notes", "arguments": {...}}, or a name with its input behind it. */
function callsInJson(text: string, tools: ToolShape[]): WrittenCall[] {
  const calls: WrittenCall[] = [];
  let from = 0; // the end of the last call
  for (const { start, end, value } of objectsIn(text)) {
    const named = value.name ?? value.tool ?? value.tool_name ?? value.function?.name ?? value.function;
    const tool = tools.find((t) => t.name === String(named).replace(/^functions?\./, ""));
    const given = value.arguments ?? value.parameters ?? value.args ?? value.input ?? value.function?.arguments ?? value.function?.parameters ?? {};
    const before = text.slice(from, start);
    const near = tools
      .map((t) => ({ tool: t, at: before.lastIndexOf(t.name) }))
      .filter(({ tool: t, at }) => at >= 0 && before.length - at - t.name.length <= 80)
      .sort((a, b) => b.at - a.at)[0]?.tool;
    const call = tool ? asCall(tool, given) : near && asCall(near, value);
    if (!call) continue;
    calls.push(call);
    from = end;
  }
  return calls;
}

/** Every complete JSON object in a text, outermost only. */
function* objectsIn(text: string): Generator<{ start: number; end: number; value: any }> {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start)) {
    const end = endOfObject(text, start);
    let value: unknown;
    try {
      value = end > 0 ? JSON.parse(text.slice(start, end)) : undefined;
    } catch {
      /* not JSON */
    }
    if (value) yield { start, end, value };
    start = value ? end : start + 1;
  }
}

function endOfObject(text: string, start: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

const END = String.raw`(?=</parameter>|<parameter\b|</function|</invoke|</tool_call|$)`;
const PARAMETER = new RegExp(String.raw`<parameter(?:=|\s+name=)["']?([\w-]+)["']?[^>]*>([\s\S]*?)${END}`, "gi");
const PAIR = /<arg_key>\s*([\w-]+)\s*<\/arg_key>\s*<arg_value>([\s\S]*?)<\/arg_value>/gi;

/** <function=search_notes><parameter=query>...</parameter></function>, and its relatives. */
function callsInTags(text: string, tools: ToolShape[]): WrittenCall[] {
  const names = tools.map((t) => t.name).join("|");
  if (!names) return [];
  const starts = [...text.matchAll(new RegExp(String.raw`(?:<function=|<invoke name=|<tool_call>\s*|<)["']?(${names})\b`, "g"))];
  return starts.flatMap((m, i) => {
    const tool = tools.find((t) => t.name === m[1])!; // the names are in the pattern
    const body = text.slice(m.index + m[0].length, starts[i + 1]?.index);
    const props = Object.keys(tool.inputSchema?.properties ?? {});
    const own = props.length ? [...body.matchAll(new RegExp(String.raw`<(${props.join("|")})>([\s\S]*?)</\1>`, "g"))] : [];
    const given = [...body.matchAll(PARAMETER), ...body.matchAll(PAIR), ...own].map(([, key, value]) => [key, typed(value.trim(), tool.inputSchema?.properties?.[key])]);
    return asCall(tool, Object.fromEntries(given)) ?? [];
  });
}

/** Tags hold only text, so a number or a list has to be read from it. */
function typed(value: string, schema: any): unknown {
  if (!schema || schema.type === "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return schema.type === "array" ? value.split(",").map((v) => v.trim()) : value;
  }
}

/** null when it lacks something the tool can't do without. */
function asCall(tool: ToolShape, given: unknown): WrittenCall | null {
  let input: any = given;
  try {
    if (typeof input === "string") input = JSON.parse(input);
  } catch {
    return null;
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { required = [], properties } = tool.inputSchema ?? {};
  if (required.some((key: string) => input[key] === undefined || input[key] === null)) return null;
  // an object that only happened to stand behind the name
  if (properties && Object.keys(input).length && !Object.keys(input).some((key) => key in properties)) return null;
  return { name: tool.name, input: JSON.stringify(input) };
}
