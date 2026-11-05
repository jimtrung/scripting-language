import { Client } from 'pg';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function createDatabase() {
  const dbName = process.env.DB_NAME || 'scripting-language';
  const user = process.env.DB_USERNAME || 'postgres';
  const password = process.env.DB_PASSWORD || '';
  const host = process.env.DB_HOST || 'localhost';
  const port = parseInt(process.env.DB_PORT || '5432', 10);

  // Connect to default 'postgres' database to check/create the target database
  const client = new Client({
    user,
    password,
    host,
    port,
    database: 'postgres',
  });

  try {
    await client.connect();
    console.log(`[DB] Connected to PostgreSQL server at ${host}:${port}`);

    const res = await client.query(
      `SELECT 1 FROM pg_database WHERE datname = $1`,
      [dbName]
    );

    if (res.rowCount === 0) {
      console.log(`[DB] Database "${dbName}" does not exist. Creating...`);
      // Database names in CREATE DATABASE cannot be parameterized, quote identifier safely
      const safeName = dbName.replace(/"/g, '""');
      await client.query(`CREATE DATABASE "${safeName}"`);
      console.log(`[DB] Database "${dbName}" created successfully!`);
    } else {
      console.log(`[DB] Database "${dbName}" already exists.`);
    }
  } catch (err) {
    console.error(`[DB] Error ensuring database exists:`, err.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

createDatabase();

