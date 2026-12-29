/** Models for the AI SDK, reached through askvault's own server. It adds the key, so no key is ever in the browser. */

import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { OPENROUTER } from "./api";
import { askOpenRouter } from "./remote";

/** `ask` stands in for `askOpenRouter`, for those who want to watch the answer come in. */
export const openRouter = (ask: typeof fetch = askOpenRouter) =>
  // the package refuses to work without a key, and `askOpenRouter` takes it out again
  createOpenRouter({ apiKey: "kept-on-the-server", appName: "askvault", baseURL: OPENROUTER, fetch: ask });
