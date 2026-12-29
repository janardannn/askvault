"use client";

import { useState } from "react";
import { ConfirmButton } from "../ui/controls";
import { Icon, IconButton, type IconName } from "../ui/Icon";

/** A chat or report in the sidebar: open it, or rename, pin and delete it in place. */
export function LibraryRow({
  icon,
  title,
  meta,
  active,
  pinned,
  kind,
  onOpen,
  onRename,
  onPin,
  onUse,
  onHide,
  isHidden = false,
  confirm = "Delete?",
  onRemove,
}: {
  icon: IconName;
  title: string;
  meta: React.ReactNode;
  active: boolean;
  pinned?: boolean;
  kind: "chat" | "report";
  onOpen: () => void;
  onRename: (title: string) => void;
  onPin?: () => void;
  /** Links it to the question that is being written. */
  onUse?: () => void;
  /** Moves it to the hidden ones, or back. */
  onHide?: () => void;
  isHidden?: boolean;
  /** Asked before it is deleted. */
  confirm?: string;
  onRemove: () => void;
}) {
  const [name, setName] = useState<string | null>(null); // while renaming

  function commit() {
    const next = name?.trim();
    setName(null);
    if (next && next !== title) onRename(next);
  }

  if (name !== null)
    return (
      <li className="lib-row">
        <input
          className="field"
          autoFocus
          value={name}
          aria-label={`New name for ${title}`}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") commit();
            if (e.key !== "Escape") return;
            e.stopPropagation(); // only the rename closes, not what's around it
            setName(null);
          }}
        />
      </li>
    );

  return (
    <li className={`lib-row ${active ? "active" : ""}`}>
      <button type="button" className="lib-open" aria-current={active || undefined} onClick={onOpen} title={title}>
        <Icon name={pinned ? "pin" : icon} size={15} />
        <span className="lib-text">
          <span className="lib-title">{title}</span>
          <span className="lib-meta">{meta}</span>
        </span>
      </button>
      <span className="lib-actions">
        {onUse && <IconButton icon="plus" size={14} label={`Use ${title} in a question`} title="Use in a question" onClick={onUse} />}
        {onPin && <IconButton icon="pin" size={14} label={pinned ? `Unpin ${title}` : `Pin ${title}`} title={pinned ? "Unpin" : "Pin"} aria-pressed={!!pinned} onClick={onPin} />}
        {onHide && <IconButton icon={isHidden ? "eye" : "hide"} size={14} label={isHidden ? `Show ${title} in all chats again` : `Hide ${title}`} title={isHidden ? "Show in all chats again" : "Hide, in the folder at the end of the list"} onClick={onHide} />}
        <IconButton icon="pencil" size={14} label={`Rename ${title}`} title="Rename" onClick={() => setName(title)} />
        <ConfirmButton className="icon-btn" label={`Delete ${kind} ${title}`} confirm={confirm} onConfirm={onRemove}>
          <Icon name="trash" size={14} />
        </ConfirmButton>
      </span>
    </li>
  );
}
