# ADR 007: No Mandatory Origin Header on a Stateless Credential-Free API

- **Status**: Accepted

## Context

`enforceSameOriginCors` (`server/middleware/httpHardeningMiddleware.ts`) rejects requests whose `Origin` header does not match the server host/scheme with HTTP `403 FORBIDDEN`. However, requests that omit the `Origin` header (same-origin navigations, `curl`, container `HEALTHCHECK` probes to `GET /api/health`, and server-to-server callers) are permitted through without requiring `Origin` presence.

## Decision

Keep `Origin` optional when absent while strictly rejecting mismatched `Origin` headers. Do not require `Origin` on every API request, because the backend is completely stateless and credential-free:

- Zero session cookies, auth tokens, or browser credentials are issued or accepted (`SameSite`/CSRF ambient credentials do not exist).
- State-changing `POST /api/assistant/recommendations` requests remain bounded by `application/json` `Content-Type` enforcement (`415`), strict schema validation (`400`), `16kb` payload limits (`413`), and per-IP fixed-window rate limiting (`429`).

## Consequences

- Browser cross-origin requests from untrusted sites are still blocked cleanly with `403 FORBIDDEN` and `Vary: Origin`.
- Operational tooling (`Dockerfile` `HEALTHCHECK`, CLI API verification, and server monitoring) works reliably without spoofing browser `Origin` headers.
- If user accounts, cookies, or credentialed state are ever introduced, CSRF protection and mandatory `Origin`/`Sec-Fetch-Site` enforcement must be added first.
