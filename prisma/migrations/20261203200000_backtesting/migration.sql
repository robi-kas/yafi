-- Backtesting: market data keys, price cache, saved setups and results. Idempotent.
ALTER TABLE "UserSettings" ADD COLUMN IF NOT EXISTS "twelveDataKey" TEXT;
ALTER TABLE "UserSettings" ADD COLUMN IF NOT EXISTS "twelveDataKeyHint" TEXT;
ALTER TABLE "UserSettings" ADD COLUMN IF NOT EXISTS "alphaVantageKey" TEXT;
ALTER TABLE "UserSettings" ADD COLUMN IF NOT EXISTS "alphaVantageKeyHint" TEXT;

CREATE TABLE IF NOT EXISTS "PriceCache" (
    "id"        TEXT NOT NULL,
    "userId"    TEXT NOT NULL,
    "symbol"    TEXT NOT NULL,
    "timeframe" TEXT NOT NULL,
    "time"      TIMESTAMP(3) NOT NULL,
    "open"      DOUBLE PRECISION NOT NULL,
    "high"      DOUBLE PRECISION NOT NULL,
    "low"       DOUBLE PRECISION NOT NULL,
    "close"     DOUBLE PRECISION NOT NULL,
    "volume"    DOUBLE PRECISION,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PriceCache_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PriceCache_userId_symbol_timeframe_time_key" ON "PriceCache"("userId", "symbol", "timeframe", "time");
CREATE INDEX IF NOT EXISTS "PriceCache_userId_symbol_timeframe_idx" ON "PriceCache"("userId", "symbol", "timeframe");

CREATE TABLE IF NOT EXISTS "PriceCacheRange" (
    "userId"    TEXT NOT NULL,
    "symbol"    TEXT NOT NULL,
    "timeframe" TEXT NOT NULL,
    "fromTime"  TIMESTAMP(3) NOT NULL,
    "toTime"    TIMESTAMP(3) NOT NULL,
    "provider"  TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PriceCacheRange_pkey" PRIMARY KEY ("userId", "symbol", "timeframe")
);

CREATE TABLE IF NOT EXISTS "BacktestSetup" (
    "id"        TEXT NOT NULL,
    "userId"    TEXT NOT NULL,
    "name"      TEXT NOT NULL,
    "config"    JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BacktestSetup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BacktestSetup_userId_name_key" ON "BacktestSetup"("userId", "name");
CREATE INDEX IF NOT EXISTS "BacktestSetup_userId_idx" ON "BacktestSetup"("userId");

CREATE TABLE IF NOT EXISTS "BacktestResult" (
    "id"           TEXT NOT NULL,
    "userId"       TEXT NOT NULL,
    "setupId"      TEXT,
    "summary"      JSONB NOT NULL,
    "tradeCount"   INTEGER NOT NULL,
    "winRate"      DOUBLE PRECISION NOT NULL,
    "profitFactor" DOUBLE PRECISION,
    "netPnl"       DOUBLE PRECISION NOT NULL,
    "maxDrawdown"  DOUBLE PRECISION NOT NULL,
    "sharpeRatio"  DOUBLE PRECISION,
    "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BacktestResult_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "BacktestResult_userId_idx" ON "BacktestResult"("userId");
CREATE INDEX IF NOT EXISTS "BacktestResult_setupId_idx" ON "BacktestResult"("setupId");
DO $$ BEGIN
  ALTER TABLE "BacktestResult" ADD CONSTRAINT "BacktestResult_setupId_fkey"
    FOREIGN KEY ("setupId") REFERENCES "BacktestSetup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Same as every other table: only the app (via Prisma) may touch them.
ALTER TABLE "PriceCache" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PriceCacheRange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BacktestSetup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BacktestResult" ENABLE ROW LEVEL SECURITY;

SELECT 'ok' AS backtesting_migration;
