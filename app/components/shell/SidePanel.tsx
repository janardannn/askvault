"use client";

import { useState } from "react";
import type { Source } from "@/app/lib/sources";
import type { NoteTarget } from "@/lib/use-actions";
import { Empty } from "../ui/controls";
import { Broken, ErrorBoundary } from "../ui/ErrorBoundary";
import { IconButton } from "../ui/Icon";
import { Tabs } from "../ui/Tabs";
import { NotePreview, type PreviewStyle } from "./NotePreview";
import { SourcesPanel } from "./SourcesPanel";

export type PanelTab = "sources" | "note";

export function SidePanel({
  tab,
  onTab,
  sources,
  busy,
  note,
  onClose,
}: {
  tab: PanelTab;
  onTab: (t: PanelTab) => void;
  sources: Source[];
  busy: boolean;
  note: NoteTarget | null;
  onClose: () => void;
}) {
  const [style, setStyle] = useState<PreviewStyle>("reading");
  return (
    <div className="panel-inner">
      <div className="panel-head">
        <Tabs
          label="Side panel"
          controls="side-panel"
          value={tab}
          onChange={onTab}
          tabs={[
            { id: "sources", label: "Sources", count: sources.length || null },
            { id: "note", label: "Note" },
          ]}
        />
        <IconButton icon="close" label="Close side panel" onClick={onClose} />
      </div>
      <div id="side-panel" role="tabpanel" aria-label={tab === "sources" ? "Sources" : "Note"} className="panel-body">
        <ErrorBoundary
          key={tab}
          watch={tab === "sources" ? sources : note}
          fallback={(error, retry) => <Broken what={tab === "sources" ? "list of sources" : "note"} error={error} onRetry={retry} />}
        >
          {tab === "sources" ? (
            <SourcesPanel sources={sources} busy={busy} />
          ) : note ? (
            <NotePreview key={note.path} target={note} style={style} onStyle={setStyle} />
          ) : (
            <Empty title="No note open">Choose a note in the sidebar, or click one in an answer.</Empty>
          )}
        </ErrorBoundary>
      </div>
    </div>
  );
}
