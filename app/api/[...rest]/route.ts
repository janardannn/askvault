/** Every address below /api that doesn't exist. They all give the same answer. */

import { nothingHere, openRoute } from "@/lib/server/request";

const nothing = openRoute(async () => {
  throw nothingHere();
});

export { nothing as DELETE, nothing as GET, nothing as PATCH, nothing as POST, nothing as PUT };
