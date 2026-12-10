# Changelog

All notable changes to `@echorelay/sdk` follow [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this library is versioned semantically.

## 0.2.0 — 2026-12-10

### Changed
- `send()` returns a `SendResult` — `requestId`, `targets`, and `refusedTargets` — read from the
  relay's 202 body, instead of resolving with nothing. `requestId` is the id a caller quotes to poll
  the request's receipts; `refusedTargets` lists any target the relay declined and its reason.
- A 2xx that is not that JSON object — a synchronous endpoint's own answer, an empty body, a
  non-JSON one — resolves with `requestId` and `targets` set to `null` and `refusedTargets` empty,
  instead of raising. The request was delivered and billed, so an exception there would have a
  caller retry and deliver it twice.

### Removed
- The `testMode` option, which had no wire effect. Which pool a key's usage draws from is decided by
  the key itself — `er_live_…` or `er_test_…` — never by a request flag.
