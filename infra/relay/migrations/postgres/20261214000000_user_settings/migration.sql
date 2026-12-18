CREATE TABLE IF NOT EXISTS "relay_user_settings" (
  "user_id" varchar(191) PRIMARY KEY NOT NULL,
  "settings_json" jsonb NOT NULL,
  "shared_server_defaults_json" jsonb,
  "revision" integer DEFAULT 1 NOT NULL,
  "created_at" varchar(64) NOT NULL,
  "updated_at" varchar(64) NOT NULL
);
