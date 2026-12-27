"use client";

/** Shown in another chat, when a question was left while the notes it links to were being read, and that went wrong. */
export function NotSentNotice({ title, onOpen }: { title?: string; onOpen: () => void }) {
  return (
    <div className="notice" role="status">
      <div className="notice-text">
        <strong>Your question {title ? `in “${title}”` : "in the new chat"} wasn’t sent</strong>
        <span>Something it links to couldn’t be used. The question is still there.</span>
      </div>
      <div className="notice-actions">
        <button type="button" className="primary-sm" onClick={onOpen}>
          Open that chat
        </button>
      </div>
    </div>
  );
}
