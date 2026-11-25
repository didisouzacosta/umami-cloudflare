// Stand-in for `@clickhouse/client` in the Cloudflare build, which uses no ClickHouse.
// src/lib/clickhouse.ts creates a client only when CLICKHOUSE_URL is set.
export function createClient() {
  throw new Error('ClickHouse is not available in the Cloudflare build.');
}
