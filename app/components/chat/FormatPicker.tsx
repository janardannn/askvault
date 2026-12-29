"use client";

import { FORMATS, formatOf } from "@/lib/attach/format";
import type { AnswerFormat } from "@/lib/attach/types";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Popover";

/** How the next answer is laid out. */
export function FormatPicker({ value, onChange }: { value: AnswerFormat | undefined; onChange: (f: AnswerFormat | undefined) => void }) {
  const choices = [{ id: undefined, label: "Auto", hint: "Whatever suits the question" }, ...FORMATS];
  return (
    <Popover
      label="How to lay out the answer"
      className="format-picker"
      buttonClass={`tool-btn ${value ? "on" : ""}`}
      button={
        <>
          <Icon name="layout" size={15} />
          <span>
            <span className="visually-hidden">Format: </span>
            {formatOf(value)?.label ?? "Auto"}
          </span>
          <Icon name="down" size={11} />
        </>
      }
    >
      {(close) => (
        <ul className="picker-list">
          {choices.map((f) => (
            <li key={f.label}>
              <button
                type="button"
                aria-pressed={f.id === value}
                onClick={() => {
                  onChange(f.id);
                  close();
                }}
              >
                <span className="picker-check">{f.id === value && <Icon name="check" size={14} />}</span>
                <span className="picker-label">{f.label}</span>
                <span className="list-side">{f.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}
