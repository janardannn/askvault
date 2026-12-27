import type { SettingsSection } from "@/lib/use-actions";
import type { IconName } from "../ui/Icon";

export const SECTIONS: { id: SettingsSection; label: string; icon: IconName; about: string }[] = [
  { id: "key", label: "Key", icon: "key", about: "OpenRouter key and passphrase" },
  { id: "models", label: "Models", icon: "sliders", about: "Which model answers, and data training" },
  { id: "vault", label: "Vault", icon: "folder", about: "Folder, folders to leave out, index" },
  { id: "search", label: "Search", icon: "search", about: "Search by meaning" },
  { id: "storage", label: "Storage", icon: "database", about: "Data folder, database, import and export" },
  { id: "assistant", label: "Assistant", icon: "chat", about: "How it answers" },
  { id: "reset", label: "Reset", icon: "trash", about: "Remove the key, or everything" },
];
