"use client";

import type { Link } from "@/lib/attach/types";
import { useActions } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";

/** Links something to the question that is being written, and says so. */
export function useAdd() {
  const { attach } = useActions();
  return (link: Link, name: string) => {
    attach(link);
    announce(`${name} is added to your question`);
  };
}
