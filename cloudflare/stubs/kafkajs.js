// Stand-in for `kafkajs` in the Cloudflare build, which uses no Kafka. src/lib/kafka.ts creates
// a client only when KAFKA_URL and KAFKA_BROKER are set.
export const logLevel = { NOTHING: 0, ERROR: 1, WARN: 2, INFO: 4, DEBUG: 5 };

export class Kafka {
  constructor() {
    throw new Error('Kafka is not available in the Cloudflare build.');
  }
}
