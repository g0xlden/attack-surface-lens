# Attack Surface Lens

Inspect the public security posture of a domain in one passive report — covering subdomains, DNS records, email authentication, HTTP security headers, and TLS certificates — with a transparent 0–100 risk score.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fg0xlden%2Fattack-surface-lens)

## Try it

Open the [public Vercel deployment](https://attack-surface-lens.vercel.app/), enter a domain such as `github.com`, and select **Scan domain**. Use **Cargar escaneo de ejemplo (Demo)** to open a complete simulated report instantly without making network requests. Reopen or delete previous reports from **Scan history**, or export the current report as a SOC-ready Markdown summary (**Export Markdown**), a clean light-theme print/PDF view (**Print / Save PDF** via browser print), or raw data (**Export JSON**) — all client-side with zero external export dependencies.

## Architecture

```mermaid
flowchart LR
    Browser["Browser UI<br/>(Next.js App Router + localStorage history)"]
    API["POST /api/scan<br/>(Rate limit, 4 KB body cap, TTL cache, no-store)"]
    Val["Domain & IP Validation<br/>(ICANN suffix + Cloudflare DoH A/AAAA + public-IP check)"]
    CT["Subdomains<br/>crt.sh -> Cert Spotter fallback"]
    DNS["DNS Records<br/>Cloudflare DoH (MX, NS, TXT)"]
    Email["Email Security<br/>SPF, DMARC, DKIM via DoH"]
    Headers["HTTP Security Headers<br/>Pinned public IP, max 3 HTTPS redirects"]
    TLS["TLS Certificate<br/>Pinned public IP, SNI handshake on :443"]
    Score["Weighted Risk Scoring<br/>(0-100 risk score + A-F grades)"]

    Browser -->|"POST { domain }"| API
    API --> Val
    Val --> CT
    Val --> DNS
    Val --> Email
    Val --> Headers
    Val --> TLS
    CT --> Score
    DNS --> Score
    Email --> Score
    Headers --> Score
    TLS --> Score
    Score -->|"JSON report"| Browser
```

## Live checks and scope

**Passive by design.** The app reads public Certificate Transparency logs and DNS-over-HTTPS records. It directly contacts the domain only for a normal HTTPS GET to read headers (one per hop, following up to three validated HTTPS redirects) and a TLS handshake to inspect the public certificate on port 443. It does not crawl pages, scan ports, brute-force names or credentials, or test for exploits.

| Module | Source and check | Live status on Vercel | Scored? |
| --- | --- | --- | --- |
| Subdomains | Public certificate names from crt.sh or Cert Spotter | **Limited:** Cert Spotter fallback covers only its first unauthenticated page | No |
| DNS records | Cloudflare DNS over HTTPS: A, AAAA, MX, NS, and TXT | Works | Yes |
| Email security | Cloudflare DNS over HTTPS: SPF, DMARC, and common DKIM selectors | Works | Yes |
| HTTP security headers | Final public HTTPS response: HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, and Permissions-Policy | Works | Yes |
| TLS certificate | Public TLS handshake: issuer, trust, expiry, days remaining, and alternate names | Works | Yes |

A module's **A–F grade** reflects the signals it checked. The **0–100 risk score** is the inverse of the weighted security score: higher means more risk. Unavailable modules show errors and are excluded from the calculation. An incomplete report is explicitly marked.

### Security controls

- **SSRF & DNS rebinding protection:** Only ICANN public domains are accepted; A/AAAA records are resolved over Cloudflare DoH and every returned IP must be public unicast. Direct HTTPS and TLS connections connect straight to the vetted IP with SNI and `Host` set to the validated hostname. Redirects (max 3) are re-validated and re-pinned on every hop.
- **Hardened HTTP responses:** The app sets `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`, disables `X-Powered-By`, and sends `Cache-Control: no-store` on `/api/scan`.
- **Automated CI security:** GitHub Actions runs ESLint, Vitest, Next.js production build, `npm audit --audit-level=high`, `gitleaks` secret scanning, Docker image build verification, and CodeQL static analysis, alongside weekly Dependabot updates.

### Current limitations

- **Subdomains on Vercel:** crt.sh can fail or time out on the live deployment. The tested scans for `mozilla.org`, `github.com`, and `example.com` all used the keyless Cert Spotter fallback, which reads only the first page of unexpired certificate issuances. Coverage is partial even when the module succeeds. Results are informational, do not affect the score, and do not prove hosts are live. The app never contacts discovered subdomains.
- **Email and DNS:** DKIM checks common selectors only. SPF estimates recursive lookup terms by following static `include` and `redirect` targets up to the 10-term limit; it does not expand macros or simulate a specific sender. DNSSEC and CAA are not graded.
- **HTTPS:** The headers grade covers the final response, not a full policy audit. Direct checks pin a validated public IP and independently validate and pin each HTTPS redirect.
- **Vercel instances:** The 10-minute cache and best-effort limit of 10 requests per minute per client IP are in memory, per instance, and not shared; a cold start resets them. Bursts spread across instances can exceed the limit. Local runs use a shared rate-limit bucket rather than trusting arbitrary forwarding headers. History stays in the browser.
- **Outbound requests:** An uncached scan normally makes about 18 HTTP requests (16 DoH queries, one CT request, and one HTTPS GET), plus a TLS handshake. SPF expansion, DMARC inheritance, redirects, and CT fallback can add requests.

### Screenshots

![Domain input and module overview](docs/dashboard.png)

| Demo report | Live report |
| --- | --- |
| [![Demo report](docs/demo-report.png)](docs/demo-report.png) | [![Live report for github.com](docs/live-report.png)](docs/live-report.png) |

## Run locally

Use Node.js 24 (the CI version) and npm:

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). No environment variables, API keys, or database setup are required. To run the same quality checks as CI:

```sh
npm run lint
npm test
npm run build
npm audit --audit-level=high
```

## Run with Docker

The repository includes a multi-stage, non-root `Dockerfile` and a hardened `docker-compose.yml` (read-only root filesystem, dropped Linux capabilities, `no-new-privileges`):

```sh
docker compose up --build
```

Or build and run the image directly:

```sh
docker build -t attack-surface-lens .
docker run --rm -p 3000:3000 attack-surface-lens
```

Open [http://localhost:3000](http://localhost:3000).

## Deploy

Select **Deploy with Vercel**, or import this repository as a Next.js project in Vercel. Use the defaults; the app is designed for the Hobby ($0/month) plan. Server checks use the Node.js runtime.

## Documentation (Spanish)

- [Guía de mantenimiento (`MAINTAINER_GUIDE.md`)](MAINTAINER_GUIDE.md) — cómo correr, actualizar dependencias, revisar alertas de CI y mantener el proyecto paso a paso.
- [Aprendizaje y arquitectura (`APRENDIZAJE_Y_ARQUITECTURA.md`)](APRENDIZAJE_Y_ARQUITECTURA.md) — explicación detallada de cada módulo y las defensas SSRF/DNS rebinding.
