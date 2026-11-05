import { Client } from 'pg';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const target = process.argv[2];

if (!target) {
  console.log('[FORCE] No specific migration version supplied. Running node-pg-migrate up --fake...');
  try {
    execSync('npx node-pg-migrate --envPath .env up --fake', {
      stdio: 'inherit',
      cwd: path.resolve(__dirname, '..'),
    });
  } catch (err) {
    process.exit(err.status || 1);
  }
} else {
  const migrationsDir = path.resolve(__dirname, '../migrations');
  const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql') || f.endsWith('.js'));

  const match = files.find(f => {
    const baseName = f.replace(/\.(sql|js)$/, '');
    return baseName === target || baseName.startsWith(target) || f === target;
  });

  const migrationName = match ? match.replace(/\.(sql|js)$/, '') : target;

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
  });

  async function forceVersion() {
    try {
      await client.connect();
      await client.query(`
        CREATE TABLE IF NOT EXISTS pgmigrations (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          run_on TIMESTAMP NOT NULL
        );
      `);

      const res = await client.query(`SELECT 1 FROM pgmigrations WHERE name = $1`, [migrationName]);
      if (res.rowCount > 0) {
        console.log(`[FORCE] Migration "${migrationName}" is already recorded in pgmigrations.`);
      } else {
        await client.query(`INSERT INTO pgmigrations (name, run_on) VALUES ($1, NOW())`, [migrationName]);
        console.log(`[FORCE] Successfully forced/recorded migration "${migrationName}" in pgmigrations.`);
      }
    } catch (err) {
      console.error('[FORCE] Error forcing migration version:', err.message);
      process.exit(1);
    } finally {
      await client.end();
    }
  }

  forceVersion();
}

