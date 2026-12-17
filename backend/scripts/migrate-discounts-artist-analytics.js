#!/usr/bin/env node
/**
 * Idempotent migration script for:
 *  - Discount & Promotion Management (discounts, discount_redemptions, payments columns)
 *  - Artist Song Analytics (track_daily_analytics, listening_events.completion_percentage)
 *
 * Safe to run multiple times on an existing production database; never drops data.
 */
require('@babel/register');
const path = require('path');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
} catch {
  // optional
}

const { ensureAnalyticsSchema } = require('../src/database/analytics-schema');
const { sequelize } = require('../src/database/orm');

async function main() {
  console.log('[Migrate] Applying additive schema for Discounts & Artist Analytics...');
  await ensureAnalyticsSchema();
  console.log('[Migrate] Schema migration completed successfully.');
  await sequelize.close();
}

main().catch((err) => {
  console.error('[Migrate] Migration failed:', err?.message || err);
  process.exit(1);
});
