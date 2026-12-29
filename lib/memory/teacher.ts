/** Who learns: a small, cheap model, or the chat's own when that is a free one. */

import { openRouterAsk } from "../analysis/ask";
import { getSettings } from "../settings";
import { smallModels } from "../title";
import type { Teacher } from "./teach";

const ask = openRouterAsk({ allowTraining: () => getSettings().allowTraining });

export const teacherModel = (chatModel: string): string => smallModels(chatModel)[0] ?? chatModel;
export const teacherFor = (signal: AbortSignal, chatModel: string): Teacher => ({ ask, signal, model: teacherModel(chatModel) });
