"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report } from "./analysis/types";
import { deleteChat, listChats, renameChat, setChatHidden, setChatPinned, type StoredChat } from "./chats";
import { desk } from "./desk";
import { editedAt } from "./records";
import type { Workspace } from "./workspace";

export interface Library {
  chats: StoredChat[] | null; // newest first; null while loading
  reports: Report[] | null;
  /** Read the lists again. `own` is the chat in which something was just said here. */
  saved: (own?: string) => Promise<void>;
  renameChat: (id: string, title: string) => Promise<void>;
  pinChat: (id: string, pinned: boolean) => Promise<void>;
  hideChat: (id: string, hidden: boolean) => Promise<void>;
  removeChat: (id: string) => Promise<void>;
  renameReport: (id: string, title: string) => Promise<void>;
  removeReport: (id: string) => Promise<void>;
}

/** `onChanged` hears about chats that a file, another tab or another browser brought in or changed. */
export function useLibrary(ws: Workspace, onChanged: (chat: StoredChat, said: boolean) => void): Library {
  const { analysis } = ws;
  const [chats, setChats] = useState<StoredChat[] | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  const known = useRef(new Map<string, StoredChat>());
  const looks = useRef({ begun: 0, taken: 0 });
  const heardAt = useRef(new Map<string, number>()); // which look had begun when a report was last heard of. Clocks differ between devices
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  const refresh = useCallback(async () => {
    if (looks.current.taken === Infinity) return []; // an answer that ends after the window has closed is saved, but nobody looks at the list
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
  const saved = takeIn;

  useEffect(() => {
    const state = looks.current;
    state.taken = state.begun;
    let isLoaded = false;
    let isLooking = false;
    let again = false;
    /** Many changes can come at once, so one look at a time, and one more when something came meanwhile. */
    const look = async () => {
      again = isLooking;
      if (isLooking) return;
      isLooking = true;
      // until the lists have loaded, `unsaved` says why they aren't here
      await (isLoaded ? takeIn() : refresh()).then(() => (isLoaded = true), () => {});
      isLooking = false;
      if (again) await look();
    };
    void look();
    const mine = desk();
    const offChange = mine.onChange((kind, _, from) => from === "elsewhere" && (kind === "chat" || kind === "report") && void look());
    // a list that didn't load tries again by itself, and says so this way
    const offUnsaved = mine.onUnsaved(() => !isLoaded && void look());
    // without an answer everything stays as it is, and the desk says so
    const onShown = () => document.visibilityState === "visible" && void mine.refresh().catch(() => {}).then(look);
    document.addEventListener("visibilitychange", onShown);
    const offReports = analysis.subscribe((r) => {
      heardAt.current.set(r.id, state.begun);
      setReports((list) => [r, ...(list ?? []).filter((x) => x.id !== r.id)].sort((a, b) => b.createdAt - a.createdAt));
    });
    return () => {
      state.taken = Infinity;
      offChange();
      offUnsaved();
      document.removeEventListener("visibilitychange", onShown);
      offReports();
    };
  }, [analysis, refresh, takeIn]);

  return useMemo(() => {
    const then = (work: Promise<unknown>) => work.then(() => saved());
    return {
      chats,
      reports,
      saved,
      renameChat: (id, title) => then(renameChat(id, title)),
      pinChat: (id, pinned) => then(setChatPinned(id, pinned)),
      hideChat: (id, hidden) => then(setChatHidden(id, hidden)),
      removeChat: (id) => then(deleteChat(id)),
      renameReport: (id, title) => then(analysis.rename(id, title)),
      removeReport: (id) => then(analysis.remove(id)),
    };
  }, [chats, reports, saved, analysis]);
}
