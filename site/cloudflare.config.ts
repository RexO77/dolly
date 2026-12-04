import { defineConfig } from 'cf/config';

export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  worker: {
    name: 'dolly',
    compatibilityDate: '2026-10-23',
    domains: ['dolly.nischal.fyi'],
    workersDev: false,
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: 'none',
    },
  },
});
