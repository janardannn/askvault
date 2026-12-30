/** The parts of Settings, for its own list and for the command menu. */

import type { SettingsSection } from "@/lib/use-actions";
import type { IconName } from "../ui/Icon";

const SECTIONS: { id: SettingsSection; label: string; icon: IconName; about: string }[] = [
  { id: "account", label: "Account", icon: "user", about: "Who is signed in, signing out, and deleting the account" },
  { id: "key", label: "Key", icon: "key", about: "The OpenRouter key that pays for the models" },
  { id: "starts", label: "New chats", icon: "plus", about: "What every new chat starts with: web search, memory, layout, model and effort" },
  { id: "models", label: "Models", icon: "sliders", about: "Which model answers, how long it thinks, prices in chats, and data training" },
  { id: "vault", label: "Notes", icon: "folder", about: "Folder, folders to leave out, index" },
  { id: "search", label: "Search", icon: "search", about: "By meaning, and best matches first" },
  { id: "storage", label: "Database", icon: "database", about: "Where everything is saved, moving it, export and import" },
  { id: "assistant", label: "Assistant", icon: "chat", about: "How it answers" },
  { id: "memory", label: "Memory", icon: "memory", about: "What it remembers, and what it may learn from" },
  { id: "passphrase", label: "Passphrase", icon: "lock", about: "Opens askvault, with a fingerprint too, and locks your chats, memory and notes" },
  { id: "prompts", label: "Prompts", icon: "prompt", about: "Your own, from a folder in your vault, and built in" },
  { id: "advanced", label: "Advanced", icon: "gauge", about: "Prompt caching, steps, how much is sent, and the longest answer" },
  { id: "usage", label: "People", icon: "chart", about: "How many people use this askvault" },
];

/** Only whoever runs askvault has the last one. */
export const sectionsFor = (owner: boolean) => SECTIONS.filter((s) => s.id !== "usage" || owner);
