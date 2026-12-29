"use client";

import { useActions } from "@/lib/use-actions";
import { Icon } from "../ui/Icon";

/** The foot of the sidebar. It says where chats and reports are kept once the screens for the database are there. */
export function SavedTo() {
  const { openSettings } = useActions();
  return (
    <button type="button" className="saved-to" onClick={() => openSettings("storage")}>
      <Icon name="database" size={16} />
      <span className="lib-text">
        <span className="lib-title">Chats and reports</span>
        <span className="lib-meta">Export or import them</span>
      </span>
    </button>
  );
}
