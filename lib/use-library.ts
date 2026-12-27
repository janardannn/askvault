"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report } from "./analysis/types";
import { deleteChat, listChats, renameChat, setChatPinned, type StoredChat } from "./chats";
import { editedAt } from "./db";
import type { Workspace } from "./workspace";

export interface Library {
  chats: StoredChat[] | null; // newest first; null while loading
  reports: Report[] | null;
  /** Read the lists again, and copy changes to the person's folder and database. */
  saved: () => Promise<void>;
  renameChat: (id: string, title: string) => Promise<void>;
  pinChat: (id: string, pinned: boolean) => Promise<void>;
  removeChat: (id: string) => Promise<void>;
  renameReport: (id: string, title: string) => Promise<void>;
  removeReport: (id: string) => Promise<void>;
}

/** `onChanged` hears about chats that a sync brought in or changed. */
export function useLibrary(ws: Workspace, onChanged: (chat: StoredChat, said: boolean) => void): Library {
  const { analysis, storage } = ws;
  const [chats, setChats] = useState<StoredChat[] | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  const known = useRef(new Map<string, StoredChat>());
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  const refresh = useCallback(async () => {
    const [c, r] = await Promise.all([listChats(), analysis.list()]);
    const before = known.current;
    known.current = new Map(c.map((x) => [x.id, x]));
    setChats(c);
    setReports(r);
    return c.flatMap((chat) => {
      const was = before.get(chat.id);
      return was && editedAt(was) >= editedAt(chat) ? [] : [{ chat, said: !was || was.updatedAt < chat.updatedAt }];
    });
  }, [analysis]);

  const saved = useCallback(async () => {
    await refresh();
    void storage.syncNow().catch(() => {}); // problems show in the storage status
  }, [refresh, storage]);

  useEffect(() => {
    void refresh();
    const offIncoming = storage.onIncoming(async () => (await refresh()).forEach(({ chat, said }) => changedRef.current(chat, said)));
    const offReports = analysis.subscribe((r) =>
      setReports((list) => [r, ...(list ?? []).filter((x) => x.id !== r.id)].sort((a, b) => b.createdAt - a.createdAt)),
    );
    return () => {
      offIncoming();
      offReports();
    };
  }, [analysis, storage, refresh]);

  return useMemo(() => {
    const then = (work: Promise<unknown>) => work.then(saved);
    return {
      chats,
      reports,
      saved,
      renameChat: (id, title) => then(renameChat(id, title)),
      pinChat: (id, pinned) => then(setChatPinned(id, pinned)),
      removeChat: (id) => then(deleteChat(id)),
      renameReport: (id, title) => then(analysis.rename(id, title)),
      removeReport: (id) => then(analysis.remove(id)),
    };
  }, [chats, reports, saved, analysis]);
}
