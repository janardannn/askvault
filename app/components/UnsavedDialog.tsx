"use client";

import { useEffect, useState } from "react";
import { downloadText } from "@/app/lib/download";
import { dayString, plural } from "@/app/lib/format";
import { makeRescue } from "@/lib/backup";
import { unsavedNow } from "@/lib/unsaved";
import { useUnsaved } from "@/lib/use-unsaved";
import { ResultLine, type Result } from "./settings/parts";
import { Dialog } from "./ui/Dialog";

/** Asked before the page goes away with something that couldn't be saved. Once all of it is saved after all, that is a yes. */
export function UnsavedDialog({ onAnswer }: { onAnswer: (leave: boolean) => void }) {
  const { problem } = useUnsaved();
  const [count, setCount] = useState(unsavedNow);
  const [made, setMade] = useState<Result>(null);
  useEffect(() => {
    const timer = setInterval(() => setCount(unsavedNow()), 250);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!count) onAnswer(true);
  }, [count, onAnswer]);
  async function download() {
    try {
      const { file, missing } = await makeRescue();
      downloadText(`askvault-${dayString()}.json`, JSON.stringify(file, null, 2), "application/json");
      setMade({ ok: true, text: `Your chats and reports are in the file.${missing ? ` ${plural(missing, "picture")} can’t be loaded right now, so ${missing === 1 ? "it isn’t" : "they aren’t"}.` : ""}` });
    } catch {
      setMade({ ok: false, text: "The file couldn’t be made." });
    }
  }
  return (
    <Dialog label="Leave without saving?" className="unsaved-dialog" onClose={() => onAnswer(false)}>
      <h2>Leave without saving?</h2>
      <p>
        <strong>
          {plural(count, "change")} {count === 1 ? "isn’t" : "aren’t"} saved and will be lost if you go on.
        </strong>{" "}
        {problem}
      </p>
      <ResultLine result={made} />
      <div className="set-actions">
        <button type="button" className="ghost-sm" onClick={() => void download()}>
          Download chats
        </button>
        <button type="button" className="ghost-sm danger" onClick={() => onAnswer(true)}>
          Leave anyway
        </button>
        <button type="button" className="primary-sm" data-autofocus onClick={() => onAnswer(false)}>
          Stay here
        </button>
      </div>
    </Dialog>
  );
}
