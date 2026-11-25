import { defineCloudflareConfig } from '@opennextjs/cloudflare';

export default {
  ...defineCloudflareConfig(),
  // Upstream's `build` script also bundles the Node-only Prisma client and checks a live
  // database; `build:cf` runs the steps Workers needs and leaves only the app to build here.
  buildCommand: 'next build --webpack',
};
