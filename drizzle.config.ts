import { defineConfig } from 'drizzle-kit';

const dbUrl = process.env.DATABASE_URL || 'file:local.db';
const isPostgres = dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');

export default defineConfig({
  schema: isPostgres ? './src/db/schema.pg.ts' : './src/db/schema.ts',
  out: './drizzle',
  dialect: isPostgres ? 'postgresql' : 'sqlite',
  dbCredentials: {
    url: dbUrl,
  },
});
