/**
 * Replace the shared artist placeholder avatar with real artist photos.
 *
 *   node scripts/backfill-artist-avatars.js            # legacy/null avatars only
 *   node scripts/backfill-artist-avatars.js --force    # re-resolve every artist
 *   node scripts/backfill-artist-avatars.js --limit=10 # only process 10 rows
 *
 * Photos come from Deezer's public artist search. When no exact match exists
 * a stable per-artist portrait is used, so no artist keeps the old template.
 * Every image is downloaded and stored in RustFS, and the avatar_url column
 * points at the storage object (e.g.
 * http://127.0.0.1:9000/scripting-language/images/avatars/<artist-id>.jpg).
 */
import './load-env.js';
import { Client } from 'pg';
import {
  FALLBACK_AVATARS,
  LEGACY_ARTIST_AVATAR,
  isStoredAvatarUrl,
  lookupDeezerAvatar,
  pickFallbackAvatar,
  uploadArtistAvatar,
} from '../src/artist/artist-image.js';
import { getStorageBaseUrl } from '../src/storage/rustfs.js';

const args = process.argv.slice(2);
const force = args.includes('--force');
const limitArg = args.find((arg) => arg.startsWith('--limit='));
const limit = limitArg ? Number.parseInt(limitArg.split('=')[1], 10) : null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Prefer a fallback portrait that is not already used by another artist. */
function pickUniqueFallback(name, used) {
  const start = FALLBACK_AVATARS.indexOf(pickFallbackAvatar(name));

  for (let i = 0; i < FALLBACK_AVATARS.length; i += 1) {
    const candidate = FALLBACK_AVATARS[(start + i) % FALLBACK_AVATARS.length];
    if (!used.has(candidate)) return candidate;
  }

  return pickFallbackAvatar(name);
}

function buildConfig() {
  if (process.env.DATABASE_URL) {
    return { connectionString: process.env.DATABASE_URL };
  }

  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number.parseInt(process.env.DB_PORT || '5432', 10),
    database: process.env.DB_NAME || 'scripting-language',
    user: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD || '',
  };
}

async function findArtists(client) {
  const where = force
    ? ''
    : `WHERE avatar_url IS NULL
          OR avatar_url = ''
          OR avatar_url = $1
          OR avatar_url NOT LIKE 'http%'
          OR avatar_url NOT LIKE $2`;
  const params = force
    ? []
    : [LEGACY_ARTIST_AVATAR, `${getStorageBaseUrl()}/%`];
  const limitClause =
    Number.isInteger(limit) && limit > 0 ? `LIMIT ${limit}` : '';

  const result = await client.query(
    `SELECT id, name, avatar_url
     FROM artists
     ${where}
     ORDER BY created_at ASC, id ASC
     ${limitClause}`,
    params,
  );

  return result.rows;
}

async function main() {
  const client = new Client(buildConfig());
  await client.connect();

  try {
    const artists = await findArtists(client);
    if (artists.length === 0) {
      console.log(
        '[artists] Every artist already has an avatar. Use --force to re-resolve.',
      );
      return;
    }

    console.log(
      `[artists] Resolving avatars for ${artists.length} artist(s)` +
        `${force ? ' (forced)' : ''}...`,
    );

    let real = 0;
    let fallback = 0;
    let stored = 0;
    let updated = 0;
    const usedFallbacks = new Set();

    for (const artist of artists) {
      const photo = await lookupDeezerAvatar(artist.name);
      const existing = artist.avatar_url;
      const existingIsPlaceholder =
        !existing ||
        existing === LEGACY_ARTIST_AVATAR ||
        !existing.startsWith('http');

      let source;
      if (photo) {
        source = photo;
      } else if (!force || existingIsPlaceholder) {
        source = pickUniqueFallback(artist.name, usedFallbacks);
      } else {
        // Lookup failed (e.g. rate limit); keep the avatar we already have.
        source = existing;
      }

      if (photo) {
        real += 1;
      } else if (FALLBACK_AVATARS.includes(source)) {
        fallback += 1;
        usedFallbacks.add(source);
      }

      let avatarUrl = source;
      try {
        avatarUrl = await uploadArtistAvatar(artist.id, source);
      } catch (err) {
        console.warn(
          `[warn]    ${artist.name}: could not store avatar (${err.message})`,
        );
        if (isStoredAvatarUrl(existing)) avatarUrl = existing;
      }

      if (isStoredAvatarUrl(avatarUrl)) stored += 1;

      if (avatarUrl !== artist.avatar_url) {
        await client.query('UPDATE artists SET avatar_url = $2 WHERE id = $1', [
          artist.id,
          avatarUrl,
        ]);
        updated += 1;
        console.log(
          `[updated] ${artist.name} -> ${isStoredAvatarUrl(avatarUrl) ? 'storage' : 'external'}`,
        );
      } else {
        console.log(`[kept]    ${artist.name}`);
      }

      // Deezer allows ~50 requests per 5 seconds; stay well below that.
      await sleep(250);
    }

    console.log(
      `[artists] Done. ${updated} updated (${real} real photos, ${fallback} fallback sources, ${stored} avatars in object storage).`,
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[artists] Backfill failed:', err.message);
  process.exitCode = 1;
});
