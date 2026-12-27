import type { IconName } from "@/app/components/ui/Icon";
import type { Filters } from "@/lib/engine/protocol";
import { dayString, shortDate } from "./format";

export interface FilterChip {
  key: string;
  icon: IconName;
  label: string;
  without: Filters;
}

/** Drops empty parts, so "no filters" is always `{}`. */
export function cleanFilters(f: Filters): Filters {
  const out: Filters = {};
  if (f.folder) out.folder = f.folder;
  if (f.tags?.length) out.tags = f.tags;
  if (f.after) out.after = f.after;
  if (f.before) out.before = f.before;
  return out;
}

export const hasFilters = (f: Filters) => Object.keys(cleanFilters(f)).length > 0;

export function filterChips(f: Filters): FilterChip[] {
  const chips: FilterChip[] = [];
  if (f.folder) chips.push({ key: "folder", icon: "folder", label: f.folder, without: cleanFilters({ ...f, folder: undefined }) });
  for (const tag of f.tags ?? [])
    chips.push({ key: `#${tag}`, icon: "tag", label: `#${tag}`, without: cleanFilters({ ...f, tags: f.tags!.filter((t) => t !== tag) }) });
  if (f.after || f.before) {
    const label =
      f.after && f.before ? `${shortDate(f.after)} to ${shortDate(f.before)}`
      : f.after ? `From ${shortDate(f.after)}`
      : `Up to ${shortDate(f.before!)}`;
    chips.push({ key: "dates", icon: "calendar", label, without: cleanFilters({ ...f, after: undefined, before: undefined }) });
  }
  return chips;
}

export function datePresets(): { label: string; after: string }[] {
  return [
    { label: "Last 7 days", after: dayString(6) },
    { label: "Last 30 days", after: dayString(29) },
    { label: "Last 12 months", after: dayString(365) },
    { label: "This year", after: `${dayString().slice(0, 4)}-01-01` },
  ];
}
