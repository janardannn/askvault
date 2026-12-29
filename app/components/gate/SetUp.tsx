"use client";

import { useState } from "react";
import { plural } from "@/app/lib/format";
import type { Me } from "@/lib/api";
import { BEHAVIOR_PRESETS } from "@/lib/agent-config";
import { EFFORT_NAMES, type EffortChoice } from "@/lib/effort";
import type { FolderSource } from "@/lib/folder";
import { saveSettings, useSettings } from "@/lib/settings";
import { ModelSwitcher } from "../ModelSwitcher";
import { OwnInstructions, PresetPills } from "../settings/AssistantSection";
import { FolderList, type ListedFolder } from "../settings/FolderList";
import { Segmented, Toggle } from "../ui/controls";
import { Icon, type IconName } from "../ui/Icon";
import { ChooseFolder } from "./ChooseFolder";
import { ConnectDatabase, KIND_NAMES } from "./ConnectDatabase";
import { ConnectKey } from "./ConnectKey";
import { GateBrand } from "./GateFrame";

/** The folder as it was found when it was chosen. No note has been read yet. */
export interface ChosenFolder {
  name: string;
  notes: number;
  folders: ListedFolder[];
  leftOut: string[];
}

export interface SetUpProps {
  me: Me;
  onMe: (me: Me) => void;
  onSignOut: () => void;
  /** Why connecting OpenRouter didn't work, after coming back from there. */
  keyProblem?: string | null;
  folder: ChosenFolder | null;
  onFolder: (source: FolderSource) => Promise<void>;
  onLeaveOut: (folders: string[]) => void;
  pref: string;
  onPref: (model: string) => void;
  /** `meaning`: ask about search by meaning as soon as the notes are there. */
  onDone: (choice: { meaning: boolean }) => void;
  busy: boolean;
}

const STEPS = ["database", "key", "notes", "answers"] as const;
type Step = (typeof STEPS)[number];
const LEVELS: EffortChoice[] = ["usual", "low", "medium", "high"];

/** One page to get everything ready. Each step saves by itself, so leaving halfway loses nothing. */
export function SetUp(props: SetUpProps) {
  const { me, folder } = props;
  const [skipped, setSkipped] = useState<Step[]>([]);
  const [chosen, setChosen] = useState<Step | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [meaning, setMeaning] = useState(false);

  const done: Record<Step, boolean> = { database: !!me.database, key: !!me.key, notes: !!folder && !leaving, answers: false };
  const needed = !me.database ? "database" : !me.key ? "key" : null;
  const next = needed ?? STEPS.find((s) => !done[s] && !skipped.includes(s)) ?? "answers";
  // nothing after a needed step can be opened before that one is done
  const reachable = (s: Step) => !needed || STEPS.indexOf(s) <= STEPS.indexOf(needed);
  const open = chosen && reachable(chosen) ? chosen : next;
  const go = (step: Step | null) => setChosen(step);
  const skip = (step: Step) => {
    setSkipped((now) => [...now, step]);
    go(null);
  };
  const saved = (now: Me) => {
    props.onMe(now);
    go(null);
  };
  const frame = (step: Step) => ({ step, open: open === step, done: done[step], reachable: reachable(step), onOpen: () => go(step) });

  return (
    <>
      <div className="setup-head">
        <GateBrand>Set up your askvault</GateBrand>
        <button type="button" className="text-btn" onClick={props.onSignOut}>
          Sign out
        </button>
      </div>
      <p className="lead">
        Hello{me.person?.name ? ` ${me.person.name.split(" ")[0]}` : ""}. Two things are needed, the rest is up to you. Everything here can be changed later in Settings.
      </p>
      {me.person?.work && (
        <p className="set-warning">
          {me.person.email} looks like a work or school account. Whoever runs it can close it, and your askvault with it. A personal Google account is better for private notes.
        </p>
      )}
      <ol className="setup">
        <Part {...frame("database")} n={1} icon="database" tone="chat" title="Your database" needed about={me.database ? `${KIND_NAMES[me.database.kind]} at ${me.database.host}` : "Where your chats and reports are saved, encrypted"}>
          {me.database ? <Settled text="It is connected. You can move everything to another database in Settings." onNext={() => go(null)} /> : <ConnectDatabase me={me} onDone={saved} />}
        </Part>
        <Part {...frame("key")} n={2} icon="key" tone="memory" title="OpenRouter" needed about={me.key ? `Key ending in ${me.key.last4}` : "The models that answer, paid with your own key"}>
          <ConnectKey onDone={saved} problem={props.keyProblem} />
        </Part>
        <Part
          {...frame("notes")}
          n={3}
          icon="folder"
          tone="note"
          title="Your notes"
          about={folder ? `${folder.name}, ${plural(folder.notes, "note")}${folder.leftOut.length ? `, ${plural(folder.leftOut.length, "folder")} left out` : ""}` : skipped.includes("notes") ? "Skipped for now" : "The folder stays on this computer"}
        >
          {folder ? (
            <LeaveOut
              folder={folder}
              onDone={(folders) => {
                props.onLeaveOut(folders);
                setLeaving(false);
                go(null);
              }}
              onAgain={props.onFolder}
            />
          ) : (
            <ChooseFolder
              onFolder={async (source) => {
                setLeaving(true); // the folders come up next, before anything is read
                await props.onFolder(source);
                go("notes");
              }}
            >
              <button type="button" className="ghost" onClick={() => skip("notes")}>
                Skip for now
              </button>
            </ChooseFolder>
          )}
        </Part>
        <Part {...frame("answers")} n={4} icon="wand" tone="report" title="How it should answer" about="Model, thinking and tone">
          <Answers {...props} meaning={meaning} onMeaning={setMeaning} />
          <button type="button" className="primary" disabled={props.busy} onClick={() => props.onDone({ meaning })}>
            {props.busy ? "Opening askvault" : "Open askvault"}
          </button>
        </Part>
      </ol>
    </>
  );
}

function Part({
  n,
  icon,
  tone,
  title,
  about,
  needed = false,
  open,
  done,
  reachable,
  onOpen,
  children,
}: {
  step: Step;
  n: number;
  icon: IconName;
  tone: string;
  title: string;
  about: string;
  needed?: boolean;
  open: boolean;
  done: boolean;
  reachable: boolean;
  onOpen: () => void;
  children: React.ReactNode;
}) {
  return (
    <li className={`setup-part tone-${tone} ${open ? "open" : ""} ${done ? "done" : ""}`}>
      <button type="button" className="setup-title" aria-expanded={open} disabled={!reachable} onClick={onOpen}>
        <span className="tile">
          <Icon key={done ? "done" : "todo"} name={done ? "check" : icon} size={20} />
        </span>
        <span className="setup-text">
          <strong>
            <span className="visually-hidden">Step {n}: </span>
            {title}
          </strong>
          <small>{about}</small>
        </span>
        <span className="setup-tag">{done ? (open ? "" : "Change") : needed ? "Needed" : "Optional"}</span>
      </button>
      {open && <div className="setup-body">{children}</div>}
    </li>
  );
}

const Settled = ({ text, onNext }: { text: string; onNext: () => void }) => (
  <div className="form">
    <p className="lead">{text}</p>
    <button type="button" className="ghost-sm" onClick={onNext}>
      Go on
    </button>
  </div>
);

/** Asked before a single note is read, so nothing private is read by accident. */
function LeaveOut({ folder, onDone, onAgain }: { folder: ChosenFolder; onDone: (folders: string[]) => void; onAgain: (source: FolderSource) => Promise<void> }) {
  const [picked, setPicked] = useState(folder.leftOut);
  const [again, setAgain] = useState(false);
  if (again)
    return (
      <ChooseFolder
        onFolder={async (source) => {
          await onAgain(source);
          setAgain(false);
        }}
      >
        <button type="button" className="ghost" onClick={() => setAgain(false)}>
          Keep {folder.name}
        </button>
      </ChooseFolder>
    );
  return (
    <div className="form">
      {folder.folders.length > 0 ? (
        <>
          <p className="lead">
            Found {plural(folder.notes, "note")} in {folder.name}. Tick the folders askvault should never read or send anywhere.
          </p>
          <FolderList folders={folder.folders} picked={picked} onPicked={setPicked} />
        </>
      ) : (
        <p className="lead">
          Found {plural(folder.notes, "note")} in {folder.name}. It has no folders inside.
        </p>
      )}
      <div className="setup-row">
        <button type="button" className="ghost" onClick={() => setAgain(true)}>
          Another folder
        </button>
        <button type="button" className="primary" onClick={() => onDone(picked)}>
          {picked.length ? `Leave out ${plural(picked.length, "folder")}` : "Use all of it"}
        </button>
      </div>
    </div>
  );
}

function Answers({ pref, onPref, folder, meaning, onMeaning }: Pick<SetUpProps, "pref" | "onPref" | "folder"> & { meaning: boolean; onMeaning: (on: boolean) => void }) {
  const { effort } = useSettings();
  return (
    <div className="form">
      <div className="form-field">
        <span>Model</span>
        <ModelSwitcher value={pref} onChange={onPref} block />
        <span className="fineprint">“Best free” costs nothing. With a paid model, you see what a question costs before you send it.</span>
      </div>
      <div className="form-field">
        <span>How long it thinks first</span>
        <Segmented
          label="How long it thinks first"
          value={effort}
          options={(LEVELS.includes(effort) ? LEVELS : [...LEVELS, effort]).map((id) => ({ id, label: EFFORT_NAMES[id] }))}
          onChange={(id) => saveSettings({ effort: id })}
        />
      </div>
      <div className="form-field">
        <span>Tone</span>
        <PresetPills presets={BEHAVIOR_PRESETS} />
      </div>
      <div className="form-field">
        <span>Anything it should always keep in mind</span>
        <OwnInstructions rows={2} />
      </div>
      {folder && (
        <div className="setup-toggle">
          <span>
            <strong>Search by meaning</strong>
            <small>Also finds notes that say the same thing in other words. All notes are sent once to a company you choose, so you see what goes where, and the price, before it starts.</small>
          </span>
          <Toggle on={meaning} label="Search by meaning" onChange={onMeaning} />
        </div>
      )}
    </div>
  );
}
