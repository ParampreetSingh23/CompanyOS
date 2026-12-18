# CompanyOS web app

Next.js (App Router) front end. It talks to the Express API over REST and Socket.IO; it has no API routes of its own.

## Layout

```
src/app/(auth)/…        public pages: login, forgot/reset password, accept invitation
src/app/(app)/…         everything inside the authenticated shell (sidebar + top bar)
src/app/meet/[code]     full-screen meeting room (authenticated, outside the shell)
src/components/ui/      the shared UI kit; every module builds from these
src/components/shell/   sidebar, top bar, global search, notifications
src/features/<module>/  one folder per module (client components, hooks)
src/lib/                api client, auth, socket, hooks, formatting
src/proxy.ts            route guard (redirects signed-out visitors to /login)
```

`page.tsx` files are Server Components: they export `metadata` and render the module's client component
(inside `<Suspense>` when it reads URL search params). Interactivity lives in `src/features`.

## Design system

`DESIGN.md` at the repository root is the single source of truth. Its tokens are the *only* palette
(`src/app/globals.css` removes Tailwind's default colors).

- **Colors**: `ink` (headings, primary text), `body` (running text), `muted`, `muted-soft`, `hairline`,
  `hairline-soft`, `canvas` (white), `surface-soft`, `surface-card`, `surface-strong`, `primary` (near-black
  actions), `on-primary`, `success`/`warning`/`error`, `accent` (rare), `badge-orange|pink|violet|emerald`
  (avatar fills only). Use them as `text-ink`, `bg-surface-card`, `border-hairline`…
- **Type**: `text-display-xl|lg|md|sm` (Cal Sans, headlines only), `text-title-lg|md|sm`, `text-body-md|sm`,
  `text-caption`, `text-button`, `text-nav`, `text-code`. Page titles are `text-display-sm` via `<PageHeader>`.
  Body copy is never set in the display face.
- **Radius**: `rounded-md` buttons/inputs, `rounded-lg` cards, `rounded-xl` dialogs and hero cards,
  `rounded-pill` badges and segmented controls, `rounded-full` avatars and icon buttons.
- **Surfaces**: white `Card` with a hairline for anything showing real data or controls; gray
  `Card variant="feature"` for summaries. The page is white. Dark (`surface-dark`) is reserved: the public
  footer and the meeting video stage are the only dark surfaces.
- **Elevation**: `shadow-soft`, `shadow-card`. Nothing heavier; no gradients, glass or colored buttons.
- **Actions are monochrome**: primary = near-black, secondary = white with hairline. Status is shown with a
  small colored dot (`<Badge tone>`), never by tinting whole surfaces. Hover is limited to a soft background
  on rows and menu items.
- Spacing follows the 4px scale (`gap-2/3/4/6/8`), page padding `p-6 md:p-8`, content width `max-w-[1200px]`.

## Building a module

- **Data**: `api<T>(path, { method, body, query })`, `apiPage<T>()`, `apiBlob()`, `apiUpload()` from
  `@/lib/api` with TanStack Query. Types and Zod schemas come from `@companyos/shared` (the same schemas the
  API validates with). Wrap reads in `<QueryBoundary>` so loading, error (with retry) and empty states are
  always handled. Mutations report failures with `useToast().error(err)`.
- **Forms**: React Hook Form + `zodResolver(sharedSchema)`, fields wrapped in `<Field>`.
- **Destructive actions** always go through `useConfirm()`.
- **URL state**: the open item (channel, document, task…) lives in the query string via `useQueryParams()`
  so it is linkable and survives reload.
- **Realtime**: `useSocketEvent(event, handler)`; presence via `<Avatar presence>` / `usePresence()`.
- **Permissions**: `useAuth().can('perm.key')` only hides controls. The API is the enforcement point.
- **Files** are never addressed by URL: use `<FilePreview path=…>`, `useObjectUrl()`, or `apiBlob()` + `saveBlob()`.

Deep links other modules and notifications rely on:

| Link | Opens |
|---|---|
| `/chat?channel=<id>` · `/chat?dm=<conversationId>` · `/chat?new=message` | a channel / conversation / the new-message dialog |
| `/documents?doc=<id>` · `/documents?new=upload` · `/documents/shared/<token>` | document details / upload dialog / a sharing link |
| `/projects/<id>?task=<taskId>` · `/projects?new=project` · `/projects?new=task` | a task / create dialogs |
| `/meetings?meeting=<id>` · `/meetings?new=instant` · `/meet/<code>` | meeting details / start dialog / the meeting room |
| `/calendar?event=<id>` · `/calendar?new=event` | an event / the new-event dialog |
| `/settings/<section>` | profile, notifications, security, employees, roles, departments, organization, announcements, audit, storage |
| `/directory/<userId>` | a profile |
