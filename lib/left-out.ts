/**
 * Whether a chat has something from a folder that is left out by now. Its
 * answers stay in the chat, but no other model gets them, not even to find a
 * name or to learn from.
 */

import { attachedIn } from "./attach/send";
import { getChat, type StoredChat } from "./chats";
import { namesFolder } from "./history";
import { getReport } from "./reports";
import { excludedAnywhere, getSettings } from "./settings";
import { isWhole, reportsIn } from "./thorough";

/**
 * Everything a chat holds: what was said, what tools were asked and found, and
 * the reports and chats that its answers can come from. Null stands for one
 * that is gone. `known` are chats that are looked at already.
 */
async function everythingIn({ id, messages }: StoredChat, known = new Set<string>()): Promise<unknown[]> {
  known.add(id);
  const linked = (kind: "chat" | "report") => messages.flatMap(attachedIn).flatMap((p) => (p?.kind === kind ? [p.id] : []));
  const reports = [...reportsIn(messages), ...linked("report")].map(async (id) => {
    const report = await getReport(id);
    return report && isWhole(report) ? [report.markdown, ...report.notes.flatMap((n) => (n.findings.length ? [n.path] : []))] : null;
  });
  const chats = linked("chat")
    .filter((id) => !known.has(id))
    .map(async (id) => {
      const chat = await getChat(id);
      return chat && everythingIn(chat, known);
    });
  const found = await Promise.all([...reports, ...chats]);
  return [messages, ...found.flatMap((x) => (x ? x : [null]))];
}

/** Resolves with a check that goes by the settings as they are whenever it is called. Rejects when something can't be loaded. */
export async function leftOutIn(chat: StoredChat): Promise<() => boolean> {
  const all = await everythingIn(chat);
  const words = JSON.stringify(all).replace(/\\(.)/g, "$1"); // with quotation marks as they were typed
  return () => {
    const folders = excludedAnywhere(getSettings());
    // nobody knows any more which notes a report was about that is gone
    return folders.length > 0 && (all.includes(null) || namesFolder(words, folders));
  };
}
