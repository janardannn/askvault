import type { SettingsSection } from "@/lib/use-actions";
import type { IconName } from "../ui/Icon";

export const SECTIONS: { id: SettingsSection; label: string; icon: IconName; about: string }[] = [
  { id: "key", label: "Key", icon: "key", about: "OpenRouter key and passphrase" },
  { id: "models", label: "Models", icon: "sliders", about: "Which model answers, how long it thinks, and data training" },
  { id: "vault", label: "Vault", icon: "folder", about: "Folder, folders to leave out, index" },
  { id: "search", label: "Search", icon: "search", about: "By meaning, and best matches first" },
  { id: "storage", label: "Storage", icon: "database", about: "Data folder, database, import and export" },
  { id: "assistant", label: "Assistant", icon: "chat", about: "How it answers" },
  { id: "memory", label: "Memory", icon: "memory", about: "What it remembers, and what it may learn from" },
  { id: "passphrase", label: "Passphrase", icon: "lock", about: "Locks your memory and the saved copy of your notes" },
  { id: "prompts", label: "Prompts", icon: "prompt", about: "Your own, from a folder in your vault, and built in" },
  { id: "advanced", label: "Advanced", icon: "gauge", about: "Prompt caching, steps, how much is sent, and the longest answer" },
  { id: "reset", label: "Reset", icon: "trash", about: "Remove the key, or everything" },
];
