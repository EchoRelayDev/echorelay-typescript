import { EchoRelayError, errorFromResponse } from "./errors.js";
import type { EchoRelayConfig, RefusedTarget, RequestOptions, SendResult, SyncResult } from "./types.js";

/**
 * Thin client for an EchoRelay project's data path
 * (`{baseUrl}/{line}/{endpoint}`).
 *
 * `send` and `sendSync` issue the identical HTTP call — method, headers, and
 * body are the same either way. What comes back (an immediate 202, or the
 * target's own forwarded response) is decided by how the endpoint's target
 * is configured server-side, not by which method you call; `send` returns the
 * relay's acceptance — the request's id and what it was queued for — while
 * `sendSync` additionally parses and returns the target's own response.
 *
 * The API key travels as `Authorization: Bearer {apiKey}` on every call.
 */
export class EchoRelay {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: EchoRelayConfig) {
    if (!config.apiKey) throw new Error("EchoRelay: apiKey is required");
    if (!config.baseUrl) throw new Error("EchoRelay: baseUrl is required");
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = config.fetch ?? fetch;
  }

  /**
   * Fire a request; resolves once the relay accepts it, with the request's id,
   * the number of targets it was queued for, and any target it refused. Those
   * are null and empty when the endpoint answered synchronously instead of
   * queueing — that answer is `sendSync`'s to return.
   */
  async send(line: string, endpoint: string, options: RequestOptions = {}): Promise<SendResult> {
    return this.dispatch(line, endpoint, options, async (response) => {
      const text = await response.text();
      return sendResultFrom(response.status, text);
    });
  }

  /** Fire a request and return the forwarded target response: status, headers, and parsed body. */
  async sendSync(line: string, endpoint: string, options: RequestOptions = {}): Promise<SyncResult> {
    return this.dispatch(line, endpoint, options, async (response) => {
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key] = value;
      });
      const text = await response.text();
      let body: unknown = undefined;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      }
      return { status: response.status, headers, body };
    });
  }

  /**
   * Builds and fires the request, then hands the response to `consume` —
   * `send` reads the relay's acceptance out of it, `sendSync` parses the
   * target's reply — before the deadline is lifted.
   * The abort timer used to clear as soon as `fetch` resolved with a
   * `Response`, which is only once headers arrive; a target that stalled
   * while streaming the body back was then unbounded, because nothing was
   * left to fire the abort `sendSync`'s later `response.text()` needed. It
   * now stays armed until `consume` (and, for a non-2xx response, reading the
   * relay's error envelope) has finished, so a stall at any point during the
   * call — not just before headers — is bounded and reported the same way:
   * an `EchoRelayError` with `status: 0`.
   */
  private async dispatch<T>(
    line: string,
    endpoint: string,
    options: RequestOptions,
    consume: (response: Response) => Promise<T>,
  ): Promise<T> {
    const path = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
    const url = `${this.baseUrl}/${line}${path}`;

    // `Headers` so a caller's own spelling of a header replaces the default
    // instead of being appended beside it: HTTP header names are
    // case-insensitive, and two records differing only in case combine.
    const headers = new Headers({ Authorization: `Bearer ${this.apiKey}` });
    let body: string | undefined;
    if (options.body !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(options.body);
    }
    for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);

    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (options.timeout !== undefined) {
      if (options.timeout <= 0) throw new Error("EchoRelay: timeout must be greater than 0");
      controller = new AbortController();
      timer = setTimeout(() => controller!.abort(), options.timeout * 1000);
    }

    try {
      const response = await this.fetchImpl(url, {
        method: options.method ?? "POST",
        headers,
        body,
        // A sync target's own redirect is forwarded verbatim; following it would
        // send this request's credentials to a host the relay never named.
        redirect: "manual",
        signal: controller?.signal,
      });

      if (!response.ok) {
        throw await errorFromResponse(response);
      }
      return await consume(response);
    } catch (err) {
      if (err instanceof EchoRelayError) throw err;
      const message = err instanceof Error ? err.message : "network request failed";
      throw new EchoRelayError(message, 0);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

/** The status the relay answers its own acceptance with, as opposed to a target's forwarded one. */
const ACCEPTED_STATUS = 202;

/**
 * Reads the relay's 202 body, the only place a request's id comes from.
 *
 * `send` and `sendSync` make the same call, so an endpoint whose target answers
 * inline comes back 2xx as well — with the target's own status and body, which
 * carry no request id. That request was delivered and billed; raising here would
 * have a caller retry and deliver it twice, so anything that is not the relay's
 * own acceptance resolves with a null request id and target count instead. It is
 * the acceptance only when the status is 202 and the body is the documented JSON
 * object, so a target echoing a lookalike body under another 2xx is not mistaken
 * for one.
 */
function sendResultFrom(status: number, text: string): SendResult {
  const body = parseJsonObject(text);
  if (status !== ACCEPTED_STATUS || body === undefined) return unacceptedResult();

  const { status: relayStatus, requestId, targets } = body;
  if (relayStatus !== "queued" || typeof requestId !== "string") return unacceptedResult();
  if (typeof targets !== "number" || !Number.isInteger(targets)) return unacceptedResult();

  // `refusedTargets` is absent when the relay refused none, and `targets` is
  // the count it queued for — read as sent rather than derived from the list,
  // which is shorter by exactly the refusals.
  return { requestId, targets, refusedTargets: refusedTargetsFrom(body["refusedTargets"]) };
}

/** A 2xx that is not the relay's acceptance: delivered, but nothing to poll by. */
function unacceptedResult(): SendResult {
  return { requestId: null, targets: null, refusedTargets: [] };
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  return parsed as Record<string, unknown>;
}

function refusedTargetsFrom(value: unknown): RefusedTarget[] {
  if (!Array.isArray(value)) return [];
  const refused: RefusedTarget[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { name, reason } = entry as { name?: unknown; reason?: unknown };
    if (typeof name === "string" && typeof reason === "string") refused.push({ name, reason });
  }
  return refused;
}
