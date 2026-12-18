# CompanyOS

A shared company workspace: Home, Chat, Meetings, Documents, Projects, Calendar, Directory, AI Assistant, and Settings. Next.js serves the UI; Express owns authentication, authorization, REST APIs, Socket.IO and workers. PostgreSQL stores application data, Redis handles realtime and jobs, S3-compatible storage holds private files, and LiveKit handles calls.

## Run locally

Requires Node 22.13+ and pnpm 11.9.0. Use Docker Compose for infrastructure, or point the root `.env` at existing PostgreSQL and Redis services.

1. Copy `.env.example` to `.env`. Set `JWT_ACCESS_SECRET` (generate with `openssl rand -hex 32`) and a strong `SEED_PASSWORD`.
2. Start infrastructure: `docker compose up -d postgres redis minio livekit`. If those ports are already occupied by your local services, use the existing services instead.
3. Open the MinIO console at http://localhost:9001 and create the bucket named in `S3_BUCKET`. Use the credentials in your `.env`. For local-disk storage instead, leave `S3_BUCKET` empty; this fallback is development-only.
4. Run `pnpm install --frozen-lockfile`, `pnpm db:generate`, and `pnpm db:deploy`.
5. Run `pnpm db:seed` once to create sample accounts and data. The seed does not silently overwrite an existing organization. Do not use its reset option on data you want to keep.
6. Run `pnpm dev`. Visit http://localhost:3000. Sign in as `avery.chen@companyos.test` with the password you set in `SEED_PASSWORD`. Other seeded roles are listed in `apps/api/src/seed.ts`.

The API listens on http://localhost:4000. Health: `/health`. Interactive API documentation: `/api/v1/docs`. Both apps use the root `.env`; no browser-side storage keys or access-token persistence are needed.

The dashboard is `/`; `/dashboard` and `/dasboard` redirect there. Meetings is `/meetings`; `/meeting` redirects there. `/meet/<code>` opens a meeting room. Unknown URLs show a readable recovery page.

## Containerized apps

The optional `apps` Compose profile builds both applications. With infrastructure running and `.env` configured:

```sh
docker compose --profile apps build
docker compose --profile apps run --rm api pnpm db:deploy
docker compose --profile apps run --rm api pnpm db:seed
docker compose --profile apps up -d
```

The Compose file is for **local development**: loopback ports, local credentials and HTTP cookies. Production needs TLS, `NODE_ENV=production`, a shared cookie domain for web/API, private infrastructure, strong credentials, backups, and reachable LiveKit media ports. Rebuild the web image when changing `NEXT_PUBLIC_API_URL`. The Dockerfile keeps the workspace and dependencies for migration commands; it is not a minimized runtime image.

## Verification

```sh
pnpm typecheck
pnpm test
pnpm test:web
pnpm build
# With the web and API running:
pnpm test:routes
pnpm test:e2e
```

`test:routes` checks aliases, query preservation, every sidebar route, signed-out guards, and the missing-page UI. It uses a synthetic UI cookie only to inspect route responses; API authorization remains independent. `test:e2e` uses seeded accounts and **changes sample data** while exercising authentication, documents, chat, projects, calendars, meetings, AI and permission boundaries. Run it against a development database.

## Integrations and current limits

- Meetings provide scheduling, invitations, history, waiting-room admission, host controls, LiveKit audio/video, screen sharing and room chat. Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET`; without them joining fails explicitly. LiveKit's development server uses `devkey` / `secret`. Camera and microphone default off until selected.
- Recording needs a separately deployed LiveKit Egress worker and S3. Configure LiveKit signed webhooks to reach `/api/v1/meetings/webhook` for attendance and recording completion. The minimal Compose setup does not provision Egress or webhooks. Real media, devices and recording need a two-person integration test before deployment.
- Without `ANTHROPIC_API_KEY`, AI uses the labeled offline retrieval provider; it does not invent generated answers. Use an enabled provider model in `AI_MODEL`. Without SMTP, reset/invitation links are logged locally; configure SMTP for delivery.
- Document previews cover browser-safe text, images, PDF, audio and video. Office documents download for viewing. Sharing links require an authenticated company account. The UI supports individual and department grants, folder management, versions and audit history.
- Chat supports channels, direct/group conversations, threads, reactions, attachments, edits/deletions, search, mentions, typing and read markers. Channel details include membership, rename, archive and leave controls. Threads return up to 500 replies; search returns up to 40 matches per query.
- Hosts can edit meeting notes and transcripts in the details dialog. Automatic transcription is not configured.
- The supplied Rabbitt AI logo is used unchanged in the shared shell and sign-in screens.

Design tokens live in `DESIGN.md` and `apps/web/src/app/globals.css`. UI conventions and deep-link contracts are documented in `apps/web/README.md`.
