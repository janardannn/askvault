"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { go, signOut } from "@/lib/account";
import type { Me } from "@/lib/api";
import { resolveModel } from "@/lib/catalog";
import { createWorkspace, OtherVault, type WorkspaceOptions } from "@/lib/create-workspace";
import { Desk, desk, deskIfOpen, setDesk } from "@/lib/desk";
import { folderName, type FolderSource } from "@/lib/folder";
import { ensureReadPermission, forgetFolders, lastFolder } from "@/lib/folder-store";
import { dropKept } from "@/lib/lock-store";
import { LockedRemote } from "@/lib/locked-remote";
import { lookInto, type ChosenFolder } from "@/lib/look-into";
import { remote, ServerProblem } from "@/lib/remote";
import { openCopy, startCopy } from "@/lib/saved-copy";
import { excludedAnywhere, getSettings, saveModel, saveSettings, useModel } from "@/lib/settings";
import { unsavedNow } from "@/lib/unsaved";
import { AccountContext, useJustSignedIn, type Account } from "@/lib/use-account";
import type { SettingsSection } from "@/lib/use-actions";
import { closeWorkspace } from "@/lib/use-workspace";
import type { KnownVault } from "@/lib/vaults";
import type { Workspace } from "@/lib/workspace";
import { ErrorPage } from "./ErrorPage";
import { ConnectDatabase } from "./gate/ConnectDatabase";
import { GateBrand, GateFrame, messageOf } from "./gate/GateFrame";
import { LoadFailed } from "./gate/LoadFailed";
import { LockScreen } from "./gate/LockScreen";
import { OldData } from "./gate/OldData";
import { OpenNotes, WhichVault } from "./gate/OpenNotes";
import { LeaveOut, SetUp } from "./gate/SetUp";
import { MemoryProvider } from "./memory/MemoryProvider";
import { nothingYet, Shell } from "./shell/Shell";
import { Loading } from "./ui/controls";
import { Dialog } from "./ui/Dialog";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { UnsavedDialog } from "./UnsavedDialog";

const NONE: KnownVault[] = [];
const nothing = () => {};

/** Saves what is still on its way, and says how much can't be saved. */
async function saveRest(): Promise<number> {
  await deskIfOpen()?.finish();
  // what doesn't go through the desk saves by itself, so it only gets a moment
  for (let i = 0; i < 20 && unsavedNow() > (deskIfOpen()?.unsaved().count ?? 0); i++) await new Promise((r) => setTimeout(r, 100));
  return unsavedNow();
}

/** Everything after signing in: loading what is saved, setting up, choosing the notes, and the app. */
export function SignedIn({ me, onMe, keyProblem: came }: { me: Me; onMe: (me: Me) => void; keyProblem: string | null }) {
  const place = me.database && `${me.database.kind} ${me.database.host}`;
  const [state, setState] = useState<"loading" | "loaded" | { failed: string; code: ServerProblem["code"] }>("loading");
  const [tries, setTries] = useState(0);
  const [entering, setEntering] = useState(false); // the address of a database, after the saved one failed
  const [keyProblem, setKeyProblem] = useState(came);
  const open = useRef<Workspace | null>(null);
  const [chats, setChats] = useState<LockedRemote | null>(null);

  /** Nothing is read or sent before the settings are here: they say which folders to leave out. */
  useEffect(() => {
    if (!place) return setState("loaded");
    let live = true;
    const locked = new LockedRemote(remote);
    const next = new Desk(locked);
    setState("loading");
    next
      .open()
      .then(() => {
        if (!live) return;
        setDesk(next);
        setChats(locked);
        excludedAnywhere(getSettings()); // throws when they are there but can't be read
        setState("loaded");
      })
      .catch((err) => live && setState({ failed: messageOf(err), code: err instanceof ServerProblem ? err.code : "failed" }));
    return () => {
      live = false;
      void next.close();
    };
  }, [place, tries]);

  /** Set while it is asked whether to leave with something unsaved. */
  const [answer, setAnswer] = useState<((leave: boolean) => void) | null>(null);
  const isLeaving = useRef(false);

  /** The one way out. See `Account` for what it does, in which order. */
  const leave = useCallback(async (out: () => unknown, first?: () => Promise<unknown>) => {
    if ((await saveRest()) && !(await new Promise<boolean>((done) => setAnswer(() => done)).finally(() => setAnswer(null)))) return false;
    const isGivenUp = unsavedNow() > 0;
    await first?.();
    isLeaving.current = true;
    const was = open.current;
    open.current = null;
    if (was) await closeWorkspace(was).catch(nothing);
    if (!isGivenUp) await deskIfOpen()?.close(); // which would try for some more seconds
    await out();
    return true;
  }, []);

  // phones often don't ask, so this is only the last resort
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => void (!isLeaving.current && unsavedNow() > 0 && e.preventDefault());
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, []);

  const account = useMemo<Account>(
    () => ({
      me,
      onMe: (next) => {
        if (next.key?.last4 !== me.key?.last4) setKeyProblem(null);
        onMe(next);
      },
      keyProblem,
      leaveFor: (url) => leave(() => go.to(url)),
      startAgain: (first) => leave(go.again, first),
      signOut: (first) =>
        leave(
          () => dropKept().then(() => go.to("/")),
          async () => {
            await first?.();
            await signOut();
          },
        ),
      onDeleted: () => {
        isLeaving.current = true;
        void Promise.allSettled([dropKept(), forgetFolders()]).then(go.again);
      },
      onStartedOver: () => {
        isLeaving.current = true;
        go.again();
      },
    }),
    [me, onMe, keyProblem, leave],
  );
  const onSignOut = () => void account.signOut().catch(go.again);
  const isSure = useJustSignedIn(me);

  let content: React.ReactNode;
  if (state === "loading")
    content = (
      <GateFrame active>
        <Loading label="Loading your chats and settings" />
      </GateFrame>
    );
  else if (state !== "loaded")
    content = (
      <GateFrame>
        <LoadFailed what="Your chats and settings couldn’t be loaded, so no notes were opened." why={state.failed} onRetry={() => setTries((n) => n + 1)}>
          {state.code === "database" && <p className="fineprint">Free databases can be switched off after a while without use. The company that runs it shows whether it is on.</p>}
          {(state.code === "database" || state.code === "no-database") && (
            <>
              <button type="button" className="ghost" aria-expanded={entering} onClick={() => setEntering(!entering)}>
                {entering ? "Close" : "Enter a database address"}
              </button>
              {entering && (
                <>
                  <p className="lead">With the same database, everything that is still in it is back. With a new one you start fresh.</p>
                  <ConnectDatabase
                    me={me}
                    onDone={(next) => {
                      onMe(next);
                      setEntering(false);
                      setTries((n) => n + 1); // a new password alone doesn't change `place`
                    }}
                  />
                </>
              )}
            </>
          )}
          <button type="button" className="ghost" onClick={onSignOut}>
            Sign out
          </button>
        </LoadFailed>
      </GateFrame>
    );
  else {
    const inner = <Notes key={place} account={account} open={open} onSignOut={onSignOut} hasDatabase={!!place} />;
    content = place ? (
      <MemoryProvider remote={remote} person={me.person!.email} chats={chats} onOtherLock={() => void account.startAgain().catch(go.again)}>
        <LockScreen isSure={isSure} onSignOut={onSignOut} onStartedOver={account.onStartedOver}>
          {inner}
        </LockScreen>
      </MemoryProvider>
    ) : (
      inner
    );
  }
  return (
    <AccountContext.Provider value={account}>
      {content}
      {answer && <UnsavedDialog onAnswer={answer} />}
    </AccountContext.Provider>
  );
}

interface Opened {
  workspace: Workspace;
  label: string;
}
interface Question {
  name: string;
  maybe: KnownVault[];
  answer: (vault: KnownVault | null) => void;
}

/** Folders to leave out of notes that are new. */
interface ToLeaveOut {
  found: ChosenFolder;
  answer: (folders: string[]) => void;
  back: () => void;
}
/** The person chose the wrong folder, so there is nothing to say about it. */
class WentBack extends Error {}

function Notes({ account, open, onSignOut, hasDatabase }: { account: Account; open: React.RefObject<Workspace | null>; onSignOut: () => void; hasDatabase: boolean }) {
  const { me, onMe, keyProblem } = account;
  const [settingUp, setSettingUp] = useState(() => !hasDatabase || !getSettings().ready);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [openAt, setOpenAt] = useState<SettingsSection | null>(keyProblem ? "key" : null);
  const [choosing, setChoosing] = useState(false); // while other notes are open
  const [question, setQuestion] = useState<Question | null>(null);
  const [leaving, setLeaving] = useState<ToLeaveOut | null>(null);
  const [step, setStep] = useState<string | null>(settingUp ? null : "Looking for your notes");
  const [error, setError] = useState<string | null>(null);
  const [known, setKnown] = useState(NONE);
  const [last, setLast] = useState<FileSystemDirectoryHandle | null>(null);
  const [chosen, setChosen] = useState<{ source: FolderSource; found: ChosenFolder } | null>(null);
  const unfinished = useRef(nothingYet()).current;
  const pref = useModel();
  const prefRef = useRef(pref);
  prefRef.current = pref;

  const release = useCallback(async () => {
    const was = open.current;
    open.current = null;
    setOpened(null);
    if (was) await closeWorkspace(was);
  }, [open]);
  useEffect(() => () => void release(), [release]);

  /** Opens notes, or none, in place of what is open. */
  const openWith = useCallback(
    async (opts: Pick<WorkspaceOptions, "folder" | "copy" | "leftOut">, label: string, then?: (workspace: Workspace) => void) => {
      setError(null);
      setStep(label ? `Opening ${label}` : "Opening askvault");
      try {
        await release();
        const vaults = await desk().list<KnownVault>("vault");
        const workspace = await createWorkspace({
          ...opts,
          known: vaults,
          saveVault: async (vault) => void (await desk().change<KnownVault>("vault", vault.id, () => vault)),
          askWhich: (maybe) => new Promise((answer) => setQuestion({ name: label, maybe, answer })),
          askLeftOut: async () => {
            const found = await lookInto(opts.folder!);
            if (!found.folders.length) return null;
            return new Promise((answer, refuse) => setLeaving({ found, answer, back: () => refuse(new WentBack()) }));
          },
          getModel: () => resolveModel(prefRef.current),
        });
        then?.(workspace);
        open.current = workspace;
        setOpened({ workspace, label });
        setChoosing(false);
        setSettingUp(false);
      } catch (err) {
        if (!(err instanceof WentBack)) setError(`Your notes couldn’t be opened. ${messageOf(err)}`);
      } finally {
        setQuestion(null);
        setLeaving(null);
        setStep(null);
      }
    },
    [release],
  );
  const openFolder = useCallback((source: FolderSource) => openWith({ folder: source }, folderName(source)), [openWith]);

  // a folder that may be read already opens by itself
  useEffect(() => {
    if (settingUp) return;
    let live = true;
    void (async () => {
      const vaults = await desk().list<KnownVault>("vault").catch(() => NONE);
      const kept = await lastFolder(vaults).catch(() => null);
      if (!live) return;
      setKnown(vaults);
      setLast(kept?.handle ?? null);
      if (kept && (await ensureReadPermission(kept.handle).catch(() => false))) {
        if (live) await openFolder({ kind: "handle", handle: kept.handle });
      } else if (live) setStep(null);
    })();
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function choose(source: FolderSource) {
    const now = open.current;
    // the same folder chosen again only has to be read again, and the chats go on
    if (now?.folder && !now.copy) {
      try {
        await now.engine.setFolder(source);
        return setChoosing(false);
      } catch (err) {
        if (!(err instanceof OtherVault)) throw err;
      }
    }
    await openFolder(source);
  }
  async function openLast() {
    if (!last) return;
    setError(null);
    if (await ensureReadPermission(last, { prompt: true }).catch(() => false)) await openFolder({ kind: "handle", handle: last });
    else setError(`Your browser didn’t allow access to ${last.name}. Try again, or choose the folder below.`);
  }
  async function useCopyOf(vaultId: string, key: CryptoKey) {
    setError(null);
    setStep("Opening your saved notes");
    try {
      const copy = await openCopy(remote, key, vaultId, (done, total) => setStep(`Opening your saved notes, ${done} of ${total} parts`));
      if (!copy) return setError("There is nothing in this copy any more. Save a new one from the browser that has the folder.");
      await openWith({ folder: null, copy }, copy.source.name);
    } catch (err) {
      setError(`The saved notes couldn’t be opened. ${messageOf(err)}`);
    } finally {
      setStep(null);
    }
  }

  const asking = question ? (
    <WhichVault
      name={question.name}
      maybe={question.maybe}
      onChoose={(vault) => {
        setQuestion(null);
        question.answer(vault);
      }}
    />
  ) : leaving ? (
    <>
      <GateBrand>Before anything in {leaving.found.name} is read</GateBrand>
      <LeaveOut
        folder={leaving.found}
        onDone={(folders) => {
          setLeaving(null);
          leaving.answer(folders);
        }}
        onBack={leaving.back}
      />
    </>
  ) : null;
  const notes = (
    <OpenNotes known={known} last={opened ? null : (last?.name ?? null)} busy={!!step} error={error} onFolder={choose} onLast={() => void openLast()} onCopy={(id, key) => void useCopyOf(id, key)} onWithout={() => void openWith({ folder: null }, "")} onSignOut={onSignOut} isOpen={!!opened} />
  );

  if (opened)
    return (
      <ErrorBoundary
        key={opened.workspace.vaultId}
        fallback={(err, retry) => (
          <ErrorPage
            error={err}
            onRetry={() => {
              unfinished.front = null; // that chat may be what can't be drawn
              retry();
            }}
          />
        )}
      >
        <Shell
          workspace={opened.workspace}
          vaultLabel={opened.label}
          pref={pref}
          onPref={saveModel}
          openAt={openAt}
          unfinished={unfinished}
          onAllow={async () => {
            const { folder } = opened.workspace;
            return folder?.kind === "handle" && ensureReadPermission(folder.handle, { prompt: true });
          }}
          onFolder={choose}
          onOpenNotes={() => {
            setError(null);
            setOpenAt(null); // Settings opened for that once already
            setChoosing(true);
            void desk().list<KnownVault>("vault").then(setKnown, nothing);
          }}
        />
        {choosing && (
          <Dialog label="Open notes" className="open-notes" onClose={() => setChoosing(false)}>
            {notes}
          </Dialog>
        )}
      </ErrorBoundary>
    );
  if (settingUp)
    return (
      <GateFrame wide={!asking} active={!!step && !asking}>
        {asking}
        {/* stays while it opens, so that nothing has to be chosen again when that fails */}
        <div hidden={!!asking}>
          <SetUp
            me={me}
            onMe={onMe}
            onSignOut={onSignOut}
            keyProblem={keyProblem}
            go={account.leaveFor}
            folder={chosen?.found ?? null}
            onFolder={async (source) => setChosen({ source, found: await lookInto(source) })}
            onLeaveOut={(leftOut) => setChosen((now) => now && { ...now, found: { ...now.found, leftOut } })}
            pref={pref}
            onPref={saveModel}
            busy={!!step}
            error={error}
            onDone={({ meaning, copy }) => {
              saveSettings({ ready: true });
              setOpenAt(meaning ? "search" : null);
              void openWith({ folder: chosen?.source ?? null, ...(chosen && { leftOut: chosen.found.leftOut }) }, chosen?.found.name ?? "", (workspace) => copy && startCopy(workspace.vaultId));
            }}
          />
          <OldData />
        </div>
      </GateFrame>
    );
  if (step || asking)
    return (
      <GateFrame active={!asking}>
        {asking ?? <Loading label={step!} />}
      </GateFrame>
    );
  return (
    <GateFrame>
      {notes}
      <OldData />
    </GateFrame>
  );
}
