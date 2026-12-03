-- AI trade insights cache + per-user cooldown. Idempotent: safe to run again.
CREATE TABLE IF NOT EXISTS "AiInsight" (
    "userId"      TEXT NOT NULL,
    "payload"     JSONB,
    "model"       TEXT,
    "tradeCount"  INTEGER NOT NULL DEFAULT 0,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generatedAt" TIMESTAMP(3),
    "updatedAt"   TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiInsight_pkey" PRIMARY KEY ("userId")
);

-- Same as every other table: only the app (via Prisma) may touch it.
ALTER TABLE "AiInsight" ENABLE ROW LEVEL SECURITY;

SELECT 'ok' AS ai_insights_migration;
