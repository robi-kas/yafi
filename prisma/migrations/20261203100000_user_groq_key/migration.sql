-- Per-user Groq API key for AI insights (encrypted by the app). Idempotent.
ALTER TABLE "UserSettings" ADD COLUMN IF NOT EXISTS "groqApiKey" TEXT;
ALTER TABLE "UserSettings" ADD COLUMN IF NOT EXISTS "groqKeyHint" TEXT;

SELECT 'ok' AS user_groq_key_migration;
