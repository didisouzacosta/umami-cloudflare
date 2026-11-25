// Stand-in for the `redis` package in the Cloudflare build, which uses no Redis. Umami builds a
// client when src/lib/redis.ts is imported, even without REDIS_URL, and only calls it when
// REDIS_URL is set, so an inert client keeps the real library out of the Worker bundle.
function unavailable() {
  return Promise.reject(new Error('Redis is not available in the Cloudflare build.'));
}

export function createClient() {
  const client = {
    isOpen: false,
    isReady: false,
    on: () => client,
    connect: unavailable,
    get: unavailable,
    set: unavailable,
    del: unavailable,
    incr: unavailable,
    expire: unavailable,
  };

  return client;
}
