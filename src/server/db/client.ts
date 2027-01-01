import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index.js';

const connectionString = process.env.DATABASE_URL;

export function createDb(url = connectionString) {
  if (!url) {
    throw new Error('DATABASE_URL belum diatur.');
  }

  // Konfigurasi koneksi singkat yang ramah Vercel Free (Hobby) + Supabase PgBouncer
  const client = postgres(url, {
    prepare: false,
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
  });

  return drizzle(client, { schema });
}
