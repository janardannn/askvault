import { expect, test } from "vitest";
import { mayHoldMore, seenIn, wordsByNote } from "@/app/lib/seen-text";
import { headline, summarize, toolText } from "@/app/lib/tool-text";

const looked = (output?: object) => ({ type: "tool-look_in_memory", toolCallId: "a", state: output ? "output-available" : "input-available", input: { query: "boat" }, output });
const kept = (changed: string[]) => ({ type: "tool-remember", toolCallId: "b", state: "output-available", input: { what: "The boat is called Tern." }, output: { changed } });
const found = { entries: [{ title: "The boat", text: "Ingrid repairs a wooden boat called Tern." }], total: 9 };

test("steps in the memory read like the others", () => {
  expect(headline(looked())).toBe("Looking in the memory");
  expect(headline(kept([]))).toBe("Changing the memory");
  expect(toolText(looked())).toMatchObject({ icon: "memory", doing: "Looking in the memory for “boat”" });
  expect(toolText(looked(found))).toMatchObject({ did: "Looked in the memory for “boat”", result: "1 entry" });
  expect(toolText(looked({ entries: [], total: 9 })).result).toBe("nothing found");
  expect(toolText(kept(["The boat"]))).toMatchObject({ did: "Changed the memory", result: "1 change" });
  expect(toolText(kept([])).did).toBe("Left the memory as it was");
  expect(toolText({ ...kept([]), state: "output-error", output: undefined, errorText: "No." } as never).did).toBe("Couldn’t change the memory");
  expect(summarize([looked(found), kept(["The boat"])])).toBe("Looked in the memory, changed the memory");
});

test("a quote from the memory counts as seen, and one whose entries weren't saved isn't called wrong", () => {
  const message = (part: object) => ({ id: "m", role: "assistant", parts: [part] }) as never;
  const seen = seenIn(message(looked(found)));
  expect(wordsByNote([seen]).join()).toContain("wooden boat called tern");
  expect(seen.cut).toBe(false);
  expect(mayHoldMore([seenIn(message({ ...looked(found), output: undefined }))])).toBe(true);
  expect(seenIn(message(kept(["The boat"]))).cut).toBe(false);
});
