import type { Via } from "@/app/lib/sources";
import { Icon, type IconName } from "../ui/Icon";

const TEXT: Record<Via, { icon: IconName; label: string; title: string }> = {
  keyword: { icon: "search", label: "Same words", title: "Found because it has the words you used" },
  meaning: { icon: "meaning", label: "Similar meaning", title: "Found because it means something close to your question" },
  exact: { icon: "quote", label: "Exact text", title: "Has exactly this text" },
};

/** How a section was found. */
export function ViaMark({ via }: { via: Via }) {
  const t = TEXT[via];
  if (!t) return null;
  return (
    <span className={`via via-${via}`} title={t.title}>
      <Icon name={t.icon} size={12} />
      {t.label}
    </span>
  );
}
