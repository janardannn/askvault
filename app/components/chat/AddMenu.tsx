"use client";

import { useRef } from "react";
import { ACCEPTED } from "@/lib/attach/dropped";
import { Icon, type IconName } from "../ui/Icon";
import { Popover } from "../ui/Popover";

/** What can be typed in the box to open the list there. */
export type TypedSign = "[[" | "@" | "#" | "/";

const TO_LINK: { sign: TypedSign; icon: IconName; label: string; hint: string }[] = [
  { sign: "[[", icon: "note", label: "A note", hint: "or one heading of it" },
  { sign: "@", icon: "folder", label: "A folder or a date", hint: "with all its notes" },
  { sign: "#", icon: "tag", label: "A tag", hint: "every note that has it" },
  { sign: "@", icon: "chat", label: "An earlier chat or report", hint: "to go on from there" },
  { sign: "/", icon: "prompt", label: "A saved prompt", hint: "yours, or from your vault" },
];

/** Everything that can go along with a question, in one place. The signs are for people who would rather type. */
export function AddMenu({ disabled, onSign, onFiles }: { disabled: boolean; onSign: (sign: TypedSign) => void; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Popover
        label="Add to your question"
        className="add-menu"
        buttonClass="tool-btn add-btn"
        disabled={disabled}
        button={
          <>
            <Icon name="plus" size={14} />
            <span>Add</span>
          </>
        }
      >
        {(close) => (
          <ul className="picker-list">
            {TO_LINK.map((item) => (
              <li key={item.label}>
                <button
                  type="button"
                  className="kind"
                  onClick={() => {
                    close();
                    onSign(item.sign);
                  }}
                >
                  <Icon name={item.icon} size={17} />
                  <span className="picker-label">
                    {item.label} <small>{item.hint}</small>
                  </span>
                  <kbd>{item.sign}</kbd>
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                className="kind"
                onClick={() => {
                  close();
                  input.current?.click();
                }}
              >
                <Icon name="picture" size={17} />
                <span className="picker-label">
                  Files from this computer <small>pictures, PDFs, text</small>
                </span>
              </button>
            </li>
          </ul>
        )}
      </Popover>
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
