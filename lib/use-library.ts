"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report } from "./analysis/types";
import { deleteChat, listChats, renameChat, setChatPinned, type StoredChat } from "./chats";
import { editedAt } from "./db";
import type { Workspace } from "./workspace";

export interface Library {
  chats: StoredChat[] | null; // newest first; null while loading
  reports: Report[] | null;
  /** Read the lists again, and copy changes to the person's folder and database. `own` is the chat in which something was just said here. */
  saved: (own?: string) => Promise<void>;
  renameChat: (id: string, title: string) => Promise<void>;
  pinChat: (id: string, pinned: boolean) => Promise<void>;
  removeChat: (id: string) => Promise<void>;
  renameReport: (id: string, title: string) => Promise<void>;
  removeReport: (id: string) => Promise<void>;
}

/** `onChanged` hears about chats that a sync, a file or another tab brought in or changed. */
export function useLibrary(ws: Workspace, onChanged: (chat: StoredChat, said: boolean) => void): Library {
  const { analysis, storage } = ws;
  const [chats, setChats] = useState<StoredChat[] | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  const known = useRef(new Map<string, StoredChat>());
  const looks = useRef({ begun: 0, taken: 0 });
  const heardAt = useRef(new Map<string, number>()); // which look had begun when a report was last heard of. Clocks differ between devices
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  const refresh = useCallback(async () => {
    const look = ++looks.current.begun;
    const [c, r] = await Promise.all([listChats(), analysis.list()]);
    if (look < looks.current.taken) return []; // a later look was faster, or the window has closed
    looks.current.taken = look;
    const before = known.current;
    known.current = new Map(c.map((x) => [x.id, x]));
    setChats(c);
    // a reading goes on meanwhile, and what it said since is newer than this list
    setReports((now) => {
      const heard = new Map(now?.map((x) => [x.id, x]));
      const listed = new Set(r.map((x) => x.id));
      const latest = r.map((x) => ((heard.get(x.id)?.updatedAt ?? 0) > x.updatedAt ? heard.get(x.id)! : x));
      return [...latest, ...(now ?? []).filter((x) => !listed.has(x.id) && (heardAt.current.get(x.id) ?? 0) >= look)].sort((a, b) => b.createdAt - a.createdAt);
    });
    return c.flatMap((chat) => {
      const was = before.get(chat.id);
      return was && editedAt(was) >= editedAt(chat) ? [] : [{ chat, said: !was || was.updatedAt < chat.updatedAt }];
    });
  }, [analysis]);

  // whatever the reason to look, another tab can have changed something as well
  const takeIn = useCallback(async (own?: string) => (await refresh()).forEach(({ chat, said }) => changedRef.current(chat, said && chat.id !== own)), [refresh]);
  const saved = useCallback(
    async (own?: string) => {
      await takeIn(own);
      void storage.syncNow().catch(() => {}); // problems show in the storage status
    },
    [takeIn, storage],
  );

  useEffect(() => {
    const state = looks.current;
    state.taken = state.begun;
    void refresh();
    const offIncoming = storage.onIncoming(() => takeIn());
    const onShown = () => document.visibilityState === "visible" && void takeIn().catch(() => {});
    document.addEventListener("visibilitychange", onShown);
    const offReports = analysis.subscribe((r) => {
      heardAt.current.set(r.id, state.begun);
      setReports((list) => [r, ...(list ?? []).filter((x) => x.id !== r.id)].sort((a, b) => b.createdAt - a.createdAt));
    });
    return () => {
      state.taken = Infinity;
      offIncoming();
      document.removeEventListener("visibilitychange", onShown);
      offReports();
    };
  }, [analysis, storage, refresh, takeIn]);

  return useMemo(() => {
    const then = (work: Promise<unknown>) => work.then(() => saved());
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
