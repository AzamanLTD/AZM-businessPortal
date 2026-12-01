// The portal's pages against a real Azaman backend (npm run test:real).
//
//   REAL_API_URL=http://127.0.0.1:4101 \
//   REAL_ADMIN_EMAIL=... REAL_ADMIN_PASSWORD=... \
//   npm run test:real
//
// Opt-in: without REAL_API_URL every suite in e2e/real is skipped (the admin
// cases without the two admin variables). Point it only at a LOCAL test
// backend with the demo seed (prisma/seed-demo.js), the storefront themes
// (scripts/seed-storefront-catalog.js) and this suite's own seed, which gives
// each demo business its own owner (run it while the backend is stopped):
//
//   SEED_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres?sslmode=disable \
//   BACKEND_DIR=<the backend checkout> node e2e/real/seed-db.cjs
//
// The suite signs in as the demo accounts and writes to their businesses
// (adds staff, a product, an invoice, a vehicle and a trip; moves a kitchen
// ticket; checks a guest out; saves the look). Never at a shared or live
// server; globalSetup refuses a remote host, and a database the seed above
// did not prepare.
//
// Until the backend stops counting every Business OS request against its
// money-route limiter (see e2e/real/no-rate-limit.cjs), start the local
// backend with NODE_OPTIONS=--require=<path to e2e/real/no-rate-limit.cjs>,
// or most pages are answered 429 after their fifth request in a minute.
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

const api = process.env.REAL_API_URL || '';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['e2e/real/**/*.test.jsx'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    setupFiles: ['./src/test/setup.js', './e2e/real/setup.js'],
    globalSetup: ['./e2e/real/globalSetup.js'],
    // One set of businesses, one database: the files run one after another.
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 600_000,
    env: { VITE_API_URL: api, REAL_API_URL: api },
  },
});
