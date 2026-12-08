import { role, schema } from "@tapedb/tapedb/schema";

/**
 * amp keeps no rows. A room lives in TapeDB presence (socket memory: who's in
 * it, where each deck is, the mixer) and its tracks live in R2 (the crate, see
 * worker.ts). Files through TapeDB stay closed: the crate has its own signed routes.
 */
export default schema(
  {},
  {
    files: { read: role("admin"), write: role("admin"), delete: role("admin") },
  }
);
