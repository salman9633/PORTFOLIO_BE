# Portfolio backend

Express and TypeScript API for the Next.js chat widget in `../new-portfolio/components/Chat.tsx`. The frontend already handles Calendly and direct contact links.

## Local setup

1. Start MongoDB on 127.0.0.1 port 27017. The default database is `portfolio`.
2. Run `npm ci --include=optional` so PDF.js can load the platform-specific canvas binary for DOMMatrix and Path2D. npm scripts use the project-local Node 24 runtime.
3. For a fresh checkout, copy `.env.example` to `.env` and set separate random values for COOKIE_SECRET and ADMIN_API_KEY. Generate each with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Keep these files private.
4. Run `npm run dev` for automatic restarts or `npm run build` followed by `npm start`. Only one instance should use port 8800.
5. Set `NEXT_PUBLIC_API_URL=http://localhost:8800` in the frontend's `.env.local`. Start Next.js with `npm run dev` in that folder. Use http://localhost:3000 so both URLs use the same hostname. Rebuild static exports after changing public settings.

Check [health](http://localhost:8800/health) and [chat status](http://localhost:8800/api/chat/status). Run `npm test` for integration tests on port 18800 with a disposable local MongoDB database and simulated provider responses.

## API errors

Controllers forward failures to the shared error middleware. Before streaming starts, errors use an HTTP error status and a JSON body with `success: false`, a stable `code` and a displayable `message`. Invalid input includes a `fields` map. A timed retry includes `retryAfter` in seconds and the matching `Retry-After` header.

After the first chat delta, the status is already committed. A failed stream ends with an SSE `error` event carrying the same JSON shape. Only a successful stream ends with `[DONE]`. Treat a connection closing without either marker as an interrupted reply.

## Personal and company activity

`GET /api/github/activity` returns personal (GitHub) and company (GitLab) objects. The original GitHub metrics remain at the top level for the existing frontend. A provider can be null during an outage. The backend restores separate MongoDB snapshots at startup and serves them from memory. Background refreshes run every 15 minutes while the process is awake, with a one-minute retry interval for incomplete results. Old data is marked stale and expires after seven days. With no cached data, the API waits up to 250 ms for initial results, then returns HTTP 202 with refreshing=true and Retry-After: 3 while warming. Retry when refreshing is true, including when only one provider has loaded.

Set GITHUB_USERNAME and GITLAB_USERNAME to select the public profiles. GITHUB_TOKEN is optional and authenticates GitHub REST calls for public profile, repository and commit statistics. The languages object counts non-fork repositories by primary language. The GitLab avatar and rolling contribution calendar are public. The calendar includes non-commit activity.

GITLAB_TOKEN enables public aggregate counts for all projects the account belongs to, authored merge requests (including how many were merged) and authored issues. These totals include accessible private work and are account-wide. Only enable them with permission to publish the totals. Use a read-only GitLab.com PAT with read_api and read_user for the matching account. Missing authenticated metrics are null. Keep both tokens in backend environment variables only, including on Render.

The latest public commit returned by GitHub commit search determines both `lastCommit` and `activeRepo`. The frontend formats the timestamp as relative time. The service counts public repositories owned by the account and sums their stars. It ranks primary languages by repository count, excluding forks. The contribution count comes from GitHub's public calendar for the last year. A calendar markup change may make that value unavailable.

The original `contributions` field covers the rolling last year. `currentYearContributions` covers the current calendar year. `totalContributions` sums public calendar totals from the account creation year through the current year. The rolling count overlaps these years and is never added to the sum. Completed years are cached for 24 hours. If a year cannot be verified, the API returns a previous complete snapshot when available or a null lifetime total.

Missing values are null. Check `partial`, `stale` and `fetchedAt` for incomplete or cached fallback results. If all sources fail without a cached feed, the endpoint returns HTTP 503.

## Chat and data

The backend reads its own copy of `assets/resume/Salman-Faris-Resume.pdf` from the project root. Include `assets/resume/` alongside `dist/` when deploying and start the server from the project root. Set `RESUME_PATH` to override the location. When updating the résumé, replace both the backend copy and the frontend download separately.

The server checks RESUME_PATH on startup and every five minutes. Changed PDFs are split by the uppercase section headings in Salman's resume and encoded as TOON. A failed read leaves the last successful context active. Only use a public resume. The chat can disclose any facts it contains.

Without provider keys, LOCAL_CHAT=true enables keyword matching against resume sections. Set it to false to show offline instead. Set GEMINI_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY and a corresponding supported model in .env, then restart to enable AI. Configured providers receive the resume, question and up to 12 prior messages. Visitor form fields stay in MongoDB. Daily request and estimated token limits apply separately to each provider in UTC. Failed calls retain their estimated reservation. These are application limits, not billing controls. Provider errors trigger a one-minute cooldown. Failover occurs only before the first text delta.

The widget uses credentialed requests. POST /api/visit records visits after 30 minutes of inactivity. POST /api/chat/start accepts name, company, position, purpose or isAnonymous. POST /api/chat/message accepts a message of up to 500 characters and returns SSE JSON deltas followed by [DONE]. GET /api/chat/history restores the latest 40 messages. Only first-turn suggested questions are eligible for the shared 24-hour cache.

Use the x-api-key header with ADMIN_API_KEY for GET /admin/stats and POST /admin/resume/reindex. Do not put this key in the frontend.

Chat messages and inactive sessions expire after 90 days. Visitor profiles and visit records persist separately. Rate limits are in memory per server process. For deployment configure HTTPS, NODE_ENV=production, allowed FRONTEND_ORIGINS, HOST, a private MongoDB connection and a deployed resume path. Configure trusted proxy handling for your network before relying on client IP limits behind a proxy.

## Visit tracking and audit logs

The portfolio sends a credentialed `POST /api/visit` on page load. A signed browser cookie links the visitor to chat onboarding. `visitors` holds the latest IP address, user agent, approximate location and any submitted contact fields. `visits` stores an entry snapshot on the first visit and after 30 minutes of inactivity. Names and emails are self-reported. Different browsers or cleared cookies create separate visitor records.

For requests reaching the audit middleware, `audit_logs` records the route, method, response status, duration, visitor ID when available, IP, user agent and approximate location. This includes repeat page loads and streaming replies. Writes are best effort after the response and expire after 90 days. Visitor and visit records have no automatic expiry. Restrict access to these collections. Avoid including personal data in page paths.

GeoIP uses the local geoip-lite database. City, region and time zone may be unavailable or inaccurate. Localhost normally has no location. Leave `TRUSTED_PROXIES` empty for direct connections. Behind a reverse proxy, set it to the verified proxy addresses or CIDRs separated by commas and ensure the proxy sanitizes forwarded headers. Without that configuration the backend may record the proxy IP. Never trust every address.

For separate deployments, use HTTPS, set `NODE_ENV=production` and list the exact frontend origin in `FRONTEND_ORIGINS`. Set the frontend's `NEXT_PUBLIC_API_URL` to the API origin before building. Use same-site subdomains if browsers block cross-site cookies. Check a real visit after deployment to verify the client address and cookie.

## Backend structure

The root `index.ts` registers middleware, mounts `src/routes/index.ts`, connects Mongoose, schedules résumé ingestion and starts Express. The production entry point is `dist/index.js`.

- `src/routes/home` and `src/routes/chatbot` map paths to handlers exported by `src/controllers/index.ts`. The matching controller folders handle requests. Home owns health, visits and stats. Chatbot owns chat and résumé reindexing.
- `src/models` contains one Mongoose schema per collection. Import models through `src/models/index.ts`. Explicit collection names keep existing records accessible.
- `src/config` handles environment validation and the database connection.
- `src/middleware` handles cookies, origin checks, admin access, rate limits and errors.
- `src/services` handles PDF ingestion and third-party AI requests.
- `src/utils/types` holds shared TypeScript types. Other utility files contain common functions and local résumé matching.

