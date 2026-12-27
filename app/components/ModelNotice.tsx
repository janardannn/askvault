"use client";

import {
  AUTO_FREE,
  dismissNotice,
  expiresSoon,
  findModel,
  labelFor,
  type ChangeReason,
} from "@/lib/catalog";
import { useCatalog } from "@/lib/use-catalog";

const REASON: Record<ChangeReason, string> = {
  first: "",
  gone: "The old one was removed from OpenRouter.",
  down: "The old one isn't working reliably.",
  expiring: "The old one is being retired soon.",
  refused: "The old one may train on your data.",
  better: "The new one has been the most used free model for several days.",
};

/** Sits above the message box, so a change is seen before the next send. */
export function ModelNotice({
  pref,
  onChange,
}: {
  pref: string;
  onChange: (model: string) => void;
}) {
  const { notice, models, failed } = useCatalog();

  if (pref === AUTO_FREE) {
    if (!notice?.from) return null;
    const next = findModel(notice.to);
    const { from } = notice;
    const canKeep = notice.reason === "better" || notice.reason === "down";
    return (
      <div className="notice" role="status">
        <div className="notice-text">
          <strong>
            Best free model changed: {labelFor(from)} → {labelFor(notice.to)}
          </strong>
          <span>
            {REASON[notice.reason]} {next && `${next.label} is made by ${next.provider}, and OpenRouter picks the company that runs it.`}
          </span>
        </div>
        <div className="notice-actions">
          {canKeep && (
            <button
              className="ghost-sm"
              onClick={() => {
                onChange(from);
                dismissNotice();
              }}
            >
              Keep old
            </button>
          )}
          <button className="primary-sm" onClick={dismissNotice}>
            OK
          </button>
        </div>
      </div>
    );
  }

  if (models.length === 0 || failed) return null;
  const chosen = findModel(pref);
  const problem = !chosen
    ? "is no longer listed on OpenRouter, or can't search your notes."
    : expiresSoon(chosen, Date.now())
      ? `is being retired on ${new Date(chosen.expiresAt!).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.`
      : null;
  if (!problem) return null;
  return (
    <div className="notice" role="status">
      <div className="notice-text">
        <strong>
          {labelFor(pref)} {problem}
        </strong>
        <span>Choose another model at the top, or use the best free one.</span>
      </div>
      <div className="notice-actions">
        <button className="primary-sm" onClick={() => onChange(AUTO_FREE)}>
          Use best free
        </button>
      </div>
    </div>
  );
}
