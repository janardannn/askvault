/** Signs out everywhere. */

import { signedOut } from "@/lib/server/me";
import { route } from "@/lib/server/request";

export const DELETE = route(async (_request, { userId }, { env, accounts }) => {
  await accounts.signOut(userId);
  return signedOut(env);
});
