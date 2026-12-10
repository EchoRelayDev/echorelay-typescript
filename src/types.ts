/** JSON-serializable request body — anything `JSON.stringify` accepts. */
export type JsonBody = Record<string, unknown> | unknown[] | string | number | boolean | null;

export interface EchoRelayConfig {
  /** The bearer minted for one project's inbound keys (a live- or test-mode key — the key itself selects the pool). */
  apiKey: string;
  /**
   * Your project's data-path origin, e.g. `https://{project}.echorelay.cloud`.
   * There is no default: it is per-project and must be supplied.
   */
  baseUrl: string;
  /** Overrides the global `fetch`, e.g. for a polyfill or a test double. */
  fetch?: typeof fetch;
}

export interface RequestOptions {
  /** HTTP method for the call. Defaults to `POST`. */
  method?: string;
  /** JSON-serialized as the request body when present. */
  body?: JsonBody;
  /** Extra headers merged in after `Content-Type` and the auth header. */
  headers?: Record<string, string>;
  /**
   * Client-side abort timeout in seconds, covering the wait for headers and
   * for the body. Must be greater than 0 — a non-positive value throws
   * rather than being silently ignored. Bounds only how long this call waits
   * locally — the relay decides a sync target's own wait server-side (the
   * endpoint's configured `syncTimeout`), which this value cannot change.
   */
  timeout?: number;
}

/** The target's forwarded reply, as returned by a `sync`-configured endpoint. */
export interface SyncResult {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/** A target the relay declined to deliver to, with the relay's own reason. */
export interface RefusedTarget {
  name: string;
  reason: string;
}

/**
 * What `send` resolved with. `requestId` and `targets` are set when the relay
 * queued the request, and null when the endpoint answered synchronously — a
 * 2xx that carried no acceptance, whose answer `sendSync` returns instead.
 */
export interface SendResult {
  /** Quote this when polling the request's receipts. */
  requestId: string | null;
  /** How many targets the relay queued the request for. */
  targets: number | null;
  /** The targets it declined instead, empty when it refused none. */
  refusedTargets: RefusedTarget[];
}
