"use client";

import { IconButton } from "../ui/Icon";
import { useAdd } from "./use-add";

/** Next to a note in a list: links it to the question that is being written. */
export function AddNote({ path, title }: { path: string; title: string }) {
  const add = useAdd();
  return (
    <IconButton
      icon="plus"
      size={14}
      className="row-add"
      label={`Add ${title} to your question`}
      title="Add to question"
      onClick={() => add({ kind: "note", path }, title)}
    />
  );
}
