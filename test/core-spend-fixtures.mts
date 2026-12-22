// Helpers shared by the spend tests (split from core-spend.test.mts, #580): synthetic transcript lines and the empty usage bucket.

// One synthetic transcript line for an assistant message. Nothing here is copied from a real transcript.
interface UsageLineOptions { model?: unknown; at?: unknown; input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown; oneHour?: unknown; extra?: Record<string, unknown>; text?: string; version?: unknown }
export const usageLine = (id: unknown, { model = 'claude-opus-5-5', at = '2026-12-01T10:00:00.000Z', input = 1, output = 2, cacheRead = 3, cacheWrite = 4, oneHour, extra = {}, text = 'ok', version }: UsageLineOptions = {}): string => JSON.stringify({
  type: 'assistant', timestamp: at, ...(version === undefined ? {} : { version }),
  message: { id, model, content: [{ type: 'text', text }], usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite, ...(oneHour === undefined ? {} : { cache_creation: { ephemeral_1h_input_tokens: oneHour } }), ...extra } },
});
export const emptyBucket = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 0, cost: null, unpriced: {}, premiumMessages: 0, legacyTokens: 0, legacyCost: null });
