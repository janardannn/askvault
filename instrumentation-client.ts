/**
 * Runs in the browser before everything else. zod tries out whether it may make
 * code from text. askvault never allows that, and each try would be reported as
 * a blocked attack, so it is told not to.
 */

import { config } from "zod/v4/core";

config({ jitless: true });
