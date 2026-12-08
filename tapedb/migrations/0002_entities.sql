CREATE TABLE IF NOT EXISTS "room" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL,
  "updated_seq" INTEGER NOT NULL DEFAULT 0,
  "name" TEXT,
  "booth" REAL
);

CREATE TABLE IF NOT EXISTS "queue_spot" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL,
  "updated_seq" INTEGER NOT NULL DEFAULT 0,
  "user_id" TEXT,
  "joined_at" INTEGER,
  "room_id" TEXT REFERENCES "room"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "queue_spot_room_id_idx" ON "queue_spot" ("room_id");

CREATE TABLE IF NOT EXISTS "tapedb_stock" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL,
  "updated_seq" INTEGER NOT NULL DEFAULT 0,
  "model" TEXT,
  "row" TEXT,
  "field" TEXT,
  "amount" REAL,
  "transfer" TEXT,
  "to" TEXT,
  "hold" TEXT,
  "until" REAL
);

CREATE INDEX IF NOT EXISTS "tapedb_stock_row_idx" ON "tapedb_stock" ("row");

CREATE INDEX IF NOT EXISTS "tapedb_stock_until_idx" ON "tapedb_stock" ("until");