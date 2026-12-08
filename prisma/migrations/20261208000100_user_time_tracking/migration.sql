-- Time each person spends on the dashboard: per IST day, per visit (session), per page, and a
-- timeline of notes (pages opened, switches away, idle stretches). Only people the admin chose are
-- tracked (user_time_tracked).
CREATE TABLE "user_time_days" (
    "email" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "active_ms" INTEGER NOT NULL DEFAULT 0,
    "open_ms" INTEGER NOT NULL DEFAULT 0,
    "first_at" TEXT,
    "last_at" TEXT,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "scrolls" INTEGER NOT NULL DEFAULT 0,
    "views" INTEGER NOT NULL DEFAULT 0,
    "switches" INTEGER NOT NULL DEFAULT 0,
    "last_beat_ms" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "last_open_ms" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "user_time_days_pkey" PRIMARY KEY ("email","day")
);
CREATE INDEX "user_time_days_day_idx" ON "user_time_days"("day");

CREATE TABLE "user_time_sessions" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "client_key" TEXT NOT NULL,
    "device" TEXT,
    "started_at" TEXT NOT NULL,
    "last_at" TEXT NOT NULL,
    "active_ms" INTEGER NOT NULL DEFAULT 0,
    "idle_ms" INTEGER NOT NULL DEFAULT 0,
    "background_ms" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "scrolls" INTEGER NOT NULL DEFAULT 0,
    "views" INTEGER NOT NULL DEFAULT 0,
    "switches" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "user_time_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_time_sessions_email_day_idx" ON "user_time_sessions"("email", "day");
CREATE INDEX "user_time_sessions_client_key_idx" ON "user_time_sessions"("client_key");

CREATE TABLE "user_time_pages" (
    "email" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "active_ms" INTEGER NOT NULL DEFAULT 0,
    "views" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "scrolls" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "user_time_pages_pkey" PRIMARY KEY ("email","day","page")
);

CREATE TABLE "user_time_events" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "session_id" INTEGER,
    "kind" TEXT NOT NULL,
    "page" TEXT,
    "via" TEXT,
    "at" TEXT NOT NULL,
    "ms" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "user_time_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_time_events_email_day_idx" ON "user_time_events"("email", "day");

-- The people whose time is tracked: the admin adds them on the Time on dashboard page. Nobody else's
-- browser sends anything.
CREATE TABLE "user_time_tracked" (
    "email" TEXT NOT NULL,
    "added_by" TEXT,
    "added_at" TEXT NOT NULL DEFAULT to_char((now() AT TIME ZONE 'utc'::text), 'YYYY-MM-DD HH24:MI:SS'::text),

    CONSTRAINT "user_time_tracked_pkey" PRIMARY KEY ("email")
);

-- Tracking starts with Krati Sharma (found by name on the team; the admin adds anyone else).
INSERT INTO "user_time_tracked" ("email", "added_by")
SELECT lower("email"), 'setup' FROM "team_members"
WHERE lower(coalesce("name", '')) LIKE 'krati%' OR lower("email") LIKE 'krati%'
ON CONFLICT DO NOTHING;
