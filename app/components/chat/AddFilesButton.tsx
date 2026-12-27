"use client";

import { useRef } from "react";
import { ACCEPTED } from "@/lib/attach/dropped";
import { IconButton } from "../ui/Icon";

/** Opens Chrome's file picker. */
export function AddFilesButton({ onFiles }: { onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <IconButton icon="clip" label="Add files from this computer" onClick={() => input.current?.click()} />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={ACCEPTED}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = ""; // or choosing the same file again would do nothing
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
