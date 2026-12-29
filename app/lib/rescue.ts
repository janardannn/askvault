/** Downloads every chat and report as it is in this tab, for when the database can't take it. */

import { makeRescue } from "@/lib/backup";
import { downloadText } from "./download";
import { dayString, plural } from "./format";

/** What to say afterwards. */
export async function downloadRescue(): Promise<{ ok: boolean; text: string }> {
  try {
    const { file, missing } = await makeRescue();
    downloadText(`askvault-${dayString()}.json`, JSON.stringify(file, null, 2), "application/json");
    const without = missing ? ` ${plural(missing, "picture")} can’t be loaded right now, so ${missing === 1 ? "it isn’t" : "they aren’t"}.` : "";
    return { ok: true, text: `Your chats and reports are in the file.${without}` };
  } catch {
    return { ok: false, text: "The file couldn’t be made." };
  }
}
