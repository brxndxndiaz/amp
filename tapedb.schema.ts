import { model, role, schema, t } from "@tapedb/tapedb/schema";

/**
 * amp keeps almost nothing. The mix itself lives in presence and is never
 * written down. Rows exist only for the booth (two spots per room) and the
 * queue of DJs waiting for one. The sync prototype writes no rows at all, so
 * every write is closed to anyone below admin until the booth milestone.
 */
const closed = {
  read: role("member"),
  create: role("admin"),
  update: role("admin"),
  delete: role("admin"),
};

export default schema(
  {
    room: model({
      name: t.string(),
      booth: t.stock(), // 2 units: one per DJ in the booth
      queue: t.hasMany("queueSpot"),
    }).access(closed),

    queueSpot: model({
      userId: t.string(),
      joinedAt: t.date(),
      room: t.belongsTo("room", { onDelete: "cascade" }),
    }).access(closed),
  },
  {
    // No uploads yet: tracks are built in for the prototype.
    files: { read: role("admin"), write: role("admin"), delete: role("admin") },
  }
);
