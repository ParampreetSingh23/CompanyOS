// End-to-end checks of the main workflows and, above all, the permission boundaries.
// Needs a running API with freshly seeded data:  pnpm db:seed -- --reset && pnpm dev   then   pnpm test:e2e
import assert from 'node:assert/strict';
import { before, test } from 'node:test';

const API = `${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000'}/api/v1`;
const ORIGIN = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').split(',')[0]!;
const PASSWORD = process.env.SEED_PASSWORD!;

interface Res<T = any> { status: number; body: { success: boolean; data: T; error?: { code: string; message: string }; meta?: any }; headers: Headers }

async function call<T = any>(method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res<T>> {
  const isForm = body instanceof FormData;
  const res = await fetch(API + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body && !isForm ? { 'content-type': 'application/json' } : {}), ...headers },
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed: any;
  try { parsed = JSON.parse(text); } catch { parsed = { success: res.ok, data: text }; }
  return { status: res.status, body: parsed, headers: res.headers };
}

const tokens: Record<string, string> = {};
const cookies: Record<string, string> = {};
async function login(name: string) {
  const res = await call('POST', '/auth/login', undefined, { email: `${name}@companyos.test`, password: PASSWORD });
  assert.equal(res.status, 200, `login ${name}: ${JSON.stringify(res.body)}`);
  tokens[name] = res.body.data.accessToken;
  cookies[name] = res.headers.getSetCookie().find((c) => c.startsWith('cos_refresh='))!.split(';')[0]!;
  return res.body.data;
}
const file = (name: string, content: string, type = 'text/plain') => { const f = new FormData(); f.append('file', new Blob([content], { type }), name); return f; };

let ids: { handbook: string; finance: string; brand: string; leadership: string; general: string; atlas: string; hire: string; engineering: string };

before(async () => {
  assert.ok(PASSWORD, 'SEED_PASSWORD must be set');
  for (const who of ['avery.chen', 'priya.raman', 'sofia.alvarez', 'kenji.watanabe', 'omar.farouk', 'leila.haddad', 'jordan.blake']) await login(who);
  const admin = tokens['avery.chen']!;
  const docs = (await call('GET', '/documents?view=recent&pageSize=100', admin)).body.data as { id: string; name: string }[];
  const channels = (await call('GET', '/channels', admin)).body.data as { id: string; name: string }[];
  const projects = (await call('GET', '/projects', admin)).body.data as { id: string; key: string }[];
  const departments = (await call('GET', '/departments', admin)).body.data as { id: string; name: string }[];
  const doc = (n: string) => docs.find((d) => d.name === n)!.id;
  ids = {
    handbook: doc('Employee Handbook.md'), finance: doc('Q3 Financial Summary.md'), brand: doc('Brand Guidelines.md'),
    leadership: channels.find((c) => c.name === 'leadership')!.id, general: channels.find((c) => c.name === 'general')!.id,
    atlas: projects.find((p) => p.key === 'ATL')!.id, hire: projects.find((p) => p.key === 'HIRE')!.id,
    engineering: departments.find((d) => d.name === 'Engineering')!.id,
  };
});

test('authentication: bad credentials, missing token, validation', async () => {
  assert.equal((await call('POST', '/auth/login', undefined, { email: 'avery.chen@companyos.test', password: 'wrong-password-123' })).status, 401);
  assert.equal((await call('GET', '/auth/me')).status, 401);
  assert.equal((await call('GET', '/auth/me', 'not-a-jwt')).status, 401);
  const invalid = await call('POST', '/auth/login', undefined, { email: 'nope' });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error?.code, 'VALIDATION_ERROR');
  const me = await call('GET', '/auth/me', tokens['avery.chen']);
  assert.ok(me.body.data.permissions.includes('admin.roles'));
  assert.equal(me.body.data.passwordHash, undefined, 'password hash must never be serialized');
});

test('refresh: requires the web origin, rotates the cookie, and the access token is never in a cookie', async () => {
  const cookie = cookies['kenji.watanabe']!;
  assert.equal((await call('POST', '/auth/refresh', undefined, undefined, { cookie })).status, 403, 'no Origin header');
  assert.equal((await call('POST', '/auth/refresh', undefined, undefined, { cookie, origin: 'https://evil.example' })).status, 403, 'foreign origin');
  const ok = await call('POST', '/auth/refresh', undefined, undefined, { cookie, origin: ORIGIN });
  assert.equal(ok.status, 200);
  const rotated = ok.headers.getSetCookie().find((c) => c.startsWith('cos_refresh='))!;
  assert.notEqual(rotated.split(';')[0], cookie);
  assert.match(rotated, /HttpOnly/i);
  assert.match(rotated, /SameSite=Strict/i);
  tokens['kenji.watanabe'] = ok.body.data.accessToken;
});

test('login throttling per account', async () => {
  const email = `throttle-${Date.now()}@companyos.test`;
  let last = 0;
  for (let i = 0; i < 10; i++) last = (await call('POST', '/auth/login', undefined, { email, password: 'whatever-password' })).status;
  assert.equal(last, 429);
});

test('documents: department isolation', async () => {
  const sofia = tokens['sofia.alvarez']!, avery = tokens['avery.chen']!;
  assert.equal((await call('GET', `/documents/${ids.handbook}`, sofia)).status, 200, 'company library is readable');
  assert.equal((await call('GET', `/documents/${ids.finance}`, sofia)).status, 404, 'another department\'s document is hidden');
  assert.equal((await call('GET', `/documents/${ids.finance}/content`, sofia)).status, 404, 'and cannot be downloaded');
  assert.equal((await call('GET', `/documents/${ids.finance}`, avery)).status, 200, 'a document manager sees it');
  const found = await call('GET', '/search?q=Financial', sofia);
  assert.equal(found.body.data.documents.length, 0, 'search respects document permissions');
  assert.equal((await call('GET', '/search?q=Financial', avery)).body.data.documents.length, 1);
  const recent = await call('GET', '/documents?view=recent&pageSize=100', sofia);
  assert.ok(!recent.body.data.some((d: any) => d.id === ids.finance));
});

test('documents: upload, read back, version, cross-department denial, trash', async () => {
  const sofia = tokens['sofia.alvarez']!, kenji = tokens['kenji.watanabe']!, omar = tokens['omar.farouk']!;
  const form = file('e2e-notes.txt', 'The deploy window is Tuesday at 14:00 UTC.');
  form.append('departmentId', ids.engineering);
  const up = await call('POST', '/documents', sofia, form);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const id = up.body.data.id as string;
  const content = await call('GET', `/documents/${id}/content`, kenji);
  assert.equal(content.body.data, 'The deploy window is Tuesday at 14:00 UTC.', 'a department colleague can read it');
  assert.equal((await call('GET', `/documents/${id}`, omar)).status, 404, 'Sales cannot see an Engineering document');
  const denied = file('x.txt', 'nope'); denied.append('departmentId', ids.engineering);
  assert.equal((await call('POST', '/documents', omar, denied)).status, 403, 'Sales cannot upload into the Engineering library');

  const v2 = await call('POST', `/documents/${id}/versions`, kenji, file('e2e-notes.txt', 'The deploy window moved to Wednesday.'));
  assert.equal(v2.body.data.version, 2);
  assert.equal((await call('GET', `/documents/${id}/content?version=1`, sofia)).body.data, 'The deploy window is Tuesday at 14:00 UTC.');
  const detail = await call('GET', `/documents/${id}`, sofia);
  assert.equal(detail.body.data.versions.length, 2);
  assert.ok(detail.body.data.activity.some((a: any) => a.action === 'document.version'), 'audit history is recorded');

  // Sharing with one person in another department opens exactly that document to them.
  assert.equal((await call('PUT', `/documents/${id}/permissions`, kenji, { grants: [{ userId: 'x', access: 'VIEW' }] })).status, 403, 'only the owner manages sharing');
  const omarId = (await call('GET', '/auth/me', omar)).body.data.id;
  assert.equal((await call('PUT', `/documents/${id}/permissions`, sofia, { grants: [{ userId: omarId, access: 'VIEW' }] })).status, 200);
  assert.equal((await call('GET', `/documents/${id}`, omar)).status, 200);
  assert.equal((await call('PATCH', `/documents/${id}`, omar, { name: 'renamed.txt' })).status, 403, 'view access is not edit access');

  assert.equal((await call('DELETE', `/documents/${id}`, sofia)).status, 200);
  assert.equal((await call('GET', `/documents/${id}`, sofia)).status, 404);
  assert.equal((await call('POST', `/documents/${id}/restore`, sofia)).status, 200);
  assert.equal((await call('DELETE', `/documents/${id}`, sofia)).status, 200);
  assert.equal((await call('DELETE', `/documents/${id}?permanent=true`, sofia)).status, 200);
});

test('guest: sees only what was shared, cannot browse the directory or admin', async () => {
  const guest = tokens['jordan.blake']!;
  assert.equal((await call('GET', '/users', guest)).status, 403);
  assert.equal((await call('GET', '/admin/users', guest)).status, 403);
  assert.equal((await call('GET', `/documents/${ids.handbook}`, guest)).status, 404, 'no company library for guests');
  const shared = await call('GET', '/documents?view=shared', guest);
  assert.deepEqual(shared.body.data.map((d: any) => d.id), [ids.brand]);
  assert.equal((await call('GET', '/folders/libraries', guest)).body.data.length, 0);
  const projects = await call('GET', '/projects', guest);
  assert.equal(projects.body.data.length, 0, 'guests see only projects they belong to');
  const channels = await call('GET', '/channels', guest);
  assert.deepEqual(channels.body.data.map((c: any) => c.name), ['launch-atlas'], 'and only channels they were added to');
});

test('chat: membership gates reading and posting; send, thread, react, edit, unread', async () => {
  const sofia = tokens['sofia.alvarez']!, kenji = tokens['kenji.watanabe']!;
  assert.equal((await call('GET', `/messages?channelId=${ids.leadership}`, sofia)).status, 404, 'private channel history is hidden from non-members');
  assert.equal((await call('POST', '/messages', sofia, { channelId: ids.leadership, content: 'let me in' })).status, 404);
  assert.equal((await call('POST', `/channels/${ids.leadership}/join`, sofia)).status, 404, 'private channels cannot be self-joined');

  await call('POST', '/chat/read', kenji, { channelId: ids.general });
  const kenjiId = (await call('GET', '/auth/me', kenji)).body.data.id;
  const sent = await call('POST', '/messages', sofia, { channelId: ids.general, content: `e2e hello <@${kenjiId}>` });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body.data.mentions, [kenjiId]);
  const mid = sent.body.data.id;
  const unread = (await call('GET', '/channels', kenji)).body.data.find((c: any) => c.id === ids.general).unread;
  assert.equal(unread, 1);
  const notes = await call('GET', '/notifications?unread=true', kenji);
  assert.ok(notes.body.data.some((n: any) => n.type === 'MENTION'), 'mention produces a notification');

  assert.equal((await call('POST', '/messages', kenji, { channelId: ids.general, parentId: mid, content: 'thread reply' })).status, 200);
  const thread = await call('GET', `/messages?parentId=${mid}`, kenji);
  assert.equal(thread.body.data.length, 2);
  const reacted = await call('POST', `/messages/${mid}/reactions`, kenji, { emoji: '👍' });
  assert.deepEqual(reacted.body.data.reactions, [{ emoji: '👍', userIds: [kenjiId] }]);
  assert.equal((await call('PATCH', `/messages/${mid}`, kenji, { content: 'hijack' })).status, 403, 'only the author edits');
  assert.equal((await call('PATCH', `/messages/${mid}`, sofia, { content: 'e2e edited' })).body.data.content, 'e2e edited');
  assert.equal((await call('DELETE', `/messages/${mid}`, sofia)).status, 200);
});

test('projects: visibility and roles', async () => {
  const omar = tokens['omar.farouk']!, leila = tokens['leila.haddad']!, sofia = tokens['sofia.alvarez']!;
  assert.equal((await call('GET', `/projects/${ids.atlas}`, omar)).status, 200, 'org-visible project is readable');
  assert.equal((await call('GET', `/projects/${ids.hire}`, omar)).status, 404, 'private project is members-only');
  assert.equal((await call('POST', '/tasks', omar, { projectId: ids.atlas, title: 'drive-by task' })).status, 403, 'non-members cannot write');
  assert.equal((await call('GET', `/tasks?projectId=${ids.hire}`, omar)).body.data.length, 0);

  const sofiaId = (await call('GET', '/auth/me', sofia)).body.data.id;
  const created = await call('POST', '/tasks', leila, { projectId: ids.atlas, title: 'e2e task', assigneeId: sofiaId, priority: 'HIGH' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const moved = await call('PATCH', `/tasks/${created.body.data.id}`, sofia, { status: 'DONE' });
  assert.equal(moved.body.data.status, 'DONE');
  assert.ok(moved.body.data.completedAt);
  const detail = await call('GET', `/tasks/${created.body.data.id}`, leila);
  assert.ok(detail.body.data.activity.some((a: any) => a.action === 'task.update' && a.metadata.status.to === 'DONE'), 'status change is on the timeline');
  assert.equal((await call('PATCH', `/projects/${ids.atlas}`, sofia, { name: 'Renamed' })).status, 403, 'members are not project admins');
  assert.equal((await call('DELETE', `/tasks/${created.body.data.id}`, leila)).status, 200);
});

test('admin: nobody can grant or control more access than they hold', async () => {
  const priya = tokens['priya.raman']!, avery = tokens['avery.chen']!, sofia = tokens['sofia.alvarez']!;
  assert.equal((await call('GET', '/admin/users', sofia)).status, 403);
  const roles = (await call('GET', '/admin/roles', priya)).body.data as { id: string; name: string }[];
  const superAdmin = roles.find((r) => r.name === 'Super Admin')!.id, employee = roles.find((r) => r.name === 'Employee')!.id;
  const averyId = (await call('GET', '/auth/me', avery)).body.data.id, priyaId = (await call('GET', '/auth/me', priya)).body.data.id;

  assert.equal((await call('POST', '/admin/invitations', priya, { email: 'x@companyos.test', name: 'X', roleId: superAdmin })).status, 403, 'an Admin cannot mint a Super Admin');
  assert.equal((await call('PATCH', `/admin/users/${priyaId}`, priya, { roleIds: [superAdmin] })).status, 403, 'nor promote themselves');
  assert.equal((await call('PATCH', `/admin/users/${averyId}`, priya, { status: 'SUSPENDED' })).status, 403, 'nor suspend someone more privileged');
  assert.equal((await call('POST', '/admin/roles', priya, { name: 'Sneaky', permissions: ['admin.roles'] })).status, 403, 'role management needs admin.roles');
  assert.equal((await call('PATCH', `/admin/users/${averyId}`, avery, { roleIds: [employee] })).status, 400, 'the last role administrator cannot be demoted');

  const invite = await call('POST', '/admin/invitations', priya, { email: `e2e-${Date.now()}@companyos.test`, name: 'E2E Invitee', roleId: employee });
  assert.equal(invite.status, 200, JSON.stringify(invite.body));
  const token = new URL(invite.body.data.inviteUrl).searchParams.get('token')!;
  assert.equal((await call('GET', `/auth/invite/${token}`)).body.data.name, 'E2E Invitee');
  const accepted = await call('POST', '/auth/accept-invite', undefined, { token, name: 'E2E Invitee', password: 'a-long-enough-password' });
  assert.equal(accepted.status, 200);
  assert.equal((await call('POST', '/auth/accept-invite', undefined, { token, name: 'Again', password: 'a-long-enough-password' })).status, 400, 'invitation links are single-use');

  // Suspension takes effect on the very next request, not at token expiry.
  const victim = accepted.body.data.accessToken, victimId = accepted.body.data.user.id;
  assert.equal((await call('GET', '/auth/me', victim)).status, 200);
  assert.equal((await call('PATCH', `/admin/users/${victimId}`, priya, { status: 'SUSPENDED' })).status, 200);
  assert.equal((await call('GET', '/auth/me', victim)).status, 401);
  assert.equal((await call('DELETE', `/admin/users/${victimId}`, priya)).status, 200);
  const audit = await call('GET', '/admin/audit?action=user.', avery);
  assert.ok(audit.body.data.some((a: any) => a.action === 'user.suspend' && a.entityId === victimId), 'sensitive admin actions are audited');
});

test('calendar: recurring events expand inside the window', async () => {
  const sofia = tokens['sofia.alvarez']!;
  const start = new Date(Date.now() + 86_400_000); start.setUTCHours(9, 0, 0, 0);
  const end = new Date(start.getTime() + 30 * 60_000);
  const created = await call('POST', '/calendar/events', sofia, { title: 'e2e daily', startsAt: start.toISOString(), endsAt: end.toISOString(), recurrence: { freq: 'DAILY', interval: 1 }, reminderMinutes: 5 });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const from = new Date(start.getTime() - 3_600_000), to = new Date(start.getTime() + 5 * 86_400_000 - 3_600_000);
  const list = await call('GET', `/calendar/events?from=${from.toISOString()}&to=${to.toISOString()}`, sofia);
  assert.equal(list.body.data.filter((e: any) => e.id === created.body.data.id).length, 5);
  assert.equal((await call('DELETE', `/calendar/events/${created.body.data.id}`, tokens['kenji.watanabe'])).status, 404, 'other people cannot delete it');
  assert.equal((await call('DELETE', `/calendar/events/${created.body.data.id}`, sofia)).status, 200);
});

test('assistant: answers cite accessible documents and never leak restricted ones', async () => {
  const sofia = tokens['sofia.alvarez']!;
  const conv = await call('POST', '/ai/conversations', sofia);
  const leave = await call('POST', `/ai/conversations/${conv.body.data.id}/messages`, sofia, { content: 'How many days of paid annual leave do employees receive per year?' });
  assert.equal(leave.status, 200, JSON.stringify(leave.body));
  const answer = leave.body.data.messages[1];
  assert.ok(answer.citations.some((c: any) => c.documentId === ids.handbook), 'cites the Employee Handbook');
  const finance = await call('POST', `/ai/conversations/${conv.body.data.id}/messages`, sofia, { content: 'What was revenue growth and gross margin in the Q3 financial summary?' });
  assert.ok(!finance.body.data.messages[1].citations.some((c: any) => c.documentId === ids.finance), 'Finance document is not retrievable by Engineering');
  assert.ok(!/78%/.test(finance.body.data.messages[1].content), 'and its figures do not appear in the answer');
  assert.equal((await call('POST', `/ai/conversations/${conv.body.data.id}/messages`, sofia, { mode: 'summarize_document', documentId: ids.finance })).status, 404);
  assert.equal((await call('GET', `/ai/conversations/${conv.body.data.id}`, tokens['kenji.watanabe'])).status, 404, 'conversations are private');
});

test('meetings: create, visibility, and join behaviour', async () => {
  const sofia = tokens['sofia.alvarez']!, omar = tokens['omar.farouk']!;
  const m = await call('POST', '/meetings', sofia, { title: 'e2e sync', waitingRoom: false });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal((await call('GET', `/meetings/${m.body.data.code}`, omar)).status, 404, 'uninvited people cannot see a private meeting without a waiting room');
  assert.equal((await call('POST', `/meetings/${m.body.data.id}/end`, omar)).status, 404);
  const health = await (await fetch(API.replace('/api/v1', '/health'))).json() as any;
  const join = await call('POST', `/meetings/${m.body.data.id}/join`, sofia);
  if (health.integrations.livekit) assert.equal(join.body.data.status, 'ADMITTED');
  else assert.equal(join.body.error?.code, 'LIVEKIT_NOT_CONFIGURED', 'without LiveKit the API says so instead of faking a room');
  assert.equal((await call('DELETE', `/meetings/${m.body.data.id}`, sofia)).status, 200);
});

test('dashboard and OpenAPI document', async () => {
  const d = await call('GET', '/dashboard', tokens['avery.chen']);
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.ok(d.body.data.announcements.length > 0 && d.body.data.tasks !== undefined);
  const spec = await (await fetch(`${API}/openapi.json`)).json() as any;
  assert.ok(Object.keys(spec.paths).length > 80);
  assert.ok(spec.paths['/api/v1/tasks'].post.requestBody.content['application/json'].schema.properties.title);
});
