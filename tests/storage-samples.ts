/** Made-up chats and reports. */
import type { Report } from "@/lib/analysis/types";
import type { StoredChat } from "@/lib/chats";

/* eslint-disable @typescript-eslint/no-explicit-any */

let ids = 0;
export const uuid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

export const chat = (over: Partial<StoredChat> = {}): StoredChat => ({
  id: uuid(), title: "Kitchen plans", model: "a/b", vaultLabel: "Garden", createdAt: 100, updatedAt: 100,
  messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "Where is the kettle?" }] }] as any, ...over,
});
export const report = (over: Partial<Report> = {}): Report => ({
  id: uuid(), title: "Pricing over time", question: "How did pricing change?", scope: { kind: "filters", filters: { folder: "Work" } },
  model: "a/b", vaultId: "v", vaultLabel: "Garden", state: "done",
  notes: [{ path: "Work/pricing.md", hash: "h", status: "read", findings: [{ path: "Work/pricing.md", claim: "It went up", quote: "we raised it to twelve", line: 4 }] }],
  droppedQuotes: 0, markdown: "It went up (Work/pricing.md:4).", estimatedCost: 0, cost: 0, createdAt: 100, updatedAt: 100, ...over,
});
