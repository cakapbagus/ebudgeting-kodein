import { app } from './app';

const port = Number(process.env.PORT ?? 3001);

export default {
  port,
  fetch: app.fetch,
};

console.log(`[ebudgeting-kodein] Hono API berjalan di http://localhost:${port}/api/app/health`);
