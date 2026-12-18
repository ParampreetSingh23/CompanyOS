// Seeds one organization with realistic sample data. Lives in the API package because documents go
// through the real storage driver and the real indexing pipeline.
//   pnpm db:seed            -> refuses if data already exists
//   pnpm db:seed -- --reset -> wipes every table first (never in production)
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prisma, type Prisma, type TaskPriority, type TaskStatus } from '@companyos/database';
import { DEFAULT_ORG_SETTINGS, DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, ROLE_DESCRIPTIONS, SYSTEM_ROLES, type SystemRole } from '@companyos/shared';
import { hashPassword } from '@companyos/shared/password';
import { env } from './env';
import { redis } from './lib/redis';
import { storage } from './lib/storage';
import { ingestDocument } from './modules/ai/rag';

const password = process.env.SEED_PASSWORD;
if (!password || password.length < 10) {
  console.error('Set SEED_PASSWORD (at least 10 characters) in .env before seeding.');
  process.exit(1);
}

const reset = process.argv.includes('--reset');
if (reset && env.isProd) throw new Error('Refusing to reset a production database');
if (reset) {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
  await redis.flushdb();
} else if (await prisma.organization.count()) {
  console.error('The database already has data. Run with --reset to start over.');
  process.exit(1);
}

const now = Date.now();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const ago = (ms: number) => new Date(now - ms);
const ahead = (ms: number) => new Date(now + ms);
/** A wall-clock time `days` from today, in the server's timezone. */
const at = (days: number, hour: number, minute = 0) => { const d = new Date(now + days * DAY); d.setHours(hour, minute, 0, 0); return d; };

// ---- organization, permissions, roles ---------------------------------------
const org = await prisma.organization.create({ data: { name: process.env.SEED_ORG_NAME ?? 'CompanyOS', slug: 'companyos', settings: DEFAULT_ORG_SETTINGS } });
const O = org.id;
await prisma.permission.createMany({ data: Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description })) });
const roles = {} as Record<SystemRole, string>;
for (const name of SYSTEM_ROLES) {
  roles[name] = (await prisma.role.create({
    data: { organizationId: O, name, description: ROLE_DESCRIPTIONS[name], isSystem: true, permissions: { connect: DEFAULT_ROLE_PERMISSIONS[name].map((key) => ({ key })) } },
  })).id;
}

// ---- departments and people -------------------------------------------------
const deptNames = ['Leadership', 'Engineering', 'Product', 'Design', 'Sales', 'People', 'Finance'] as const;
type Dept = (typeof deptNames)[number];
const dept = {} as Record<Dept, string>;
for (const name of deptNames) dept[name] = (await prisma.department.create({ data: { organizationId: O, name, description: `${name} team` } })).id;

const passwordHash = await hashPassword(password);
const people: [key: string, name: string, title: string, dept: Dept | null, role: SystemRole, manager: string | null, location: string][] = [
  ['avery', 'Avery Chen', 'Chief Executive Officer', 'Leadership', 'Super Admin', null, 'San Francisco'],
  ['priya', 'Priya Raman', 'VP of Engineering', 'Engineering', 'Admin', 'avery', 'San Francisco'],
  ['marcus', 'Marcus Bell', 'Engineering Manager', 'Engineering', 'Manager', 'priya', 'Austin'],
  ['sofia', 'Sofia Alvarez', 'Senior Software Engineer', 'Engineering', 'Employee', 'marcus', 'Madrid'],
  ['kenji', 'Kenji Watanabe', 'Software Engineer', 'Engineering', 'Employee', 'marcus', 'Tokyo'],
  ['amara', 'Amara Okafor', 'Site Reliability Engineer', 'Engineering', 'Employee', 'marcus', 'Lagos'],
  ['daniel', 'Daniel Novak', 'Head of Product', 'Product', 'Manager', 'avery', 'New York'],
  ['leila', 'Leila Haddad', 'Product Manager', 'Product', 'Employee', 'daniel', 'New York'],
  ['hannah', 'Hannah Schmidt', 'Design Lead', 'Design', 'Manager', 'daniel', 'Berlin'],
  ['tomas', 'Tomás Silva', 'Product Designer', 'Design', 'Employee', 'hannah', 'Lisbon'],
  ['grace', 'Grace Kim', 'Head of Sales', 'Sales', 'Manager', 'avery', 'Chicago'],
  ['omar', 'Omar Farouk', 'Account Executive', 'Sales', 'Employee', 'grace', 'Dubai'],
  ['nina', 'Nina Petrova', 'Head of People', 'People', 'Admin', 'avery', 'London'],
  ['elena', 'Elena Rossi', 'Finance Manager', 'Finance', 'Manager', 'avery', 'Milan'],
  ['jordan', 'Jordan Blake', 'Brand Contractor', null, 'Guest', 'hannah', 'Remote'],
];
const u = {} as Record<string, string>;
for (const [key, name, title, d, role, manager, location] of people) {
  u[key] = (await prisma.user.create({
    data: {
      organizationId: O, email: `${name.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(' ', '.')}@companyos.test`, name, title, location,
      passwordHash, status: 'ACTIVE', departmentId: d ? dept[d] : null, managerId: manager ? u[manager] : null,
      timezone: 'UTC', bio: `${title} at ${org.name}.`, phone: `+1 555 01${String(Object.keys(u).length).padStart(2, '0')}`,
      lastSeenAt: ago(Math.random() * 2 * DAY), roles: { create: { roleId: roles[role] } },
    },
  })).id;
}
// One person who has been invited but has not accepted yet.
await prisma.user.create({ data: { organizationId: O, email: 'riley.morgan@companyos.test', name: 'Riley Morgan', title: 'Software Engineer', status: 'INVITED', departmentId: dept.Engineering, managerId: u.marcus, roles: { create: { roleId: roles.Employee } } } });
const heads: [Dept, string][] = [['Leadership', 'avery'], ['Engineering', 'priya'], ['Product', 'daniel'], ['Design', 'hannah'], ['Sales', 'grace'], ['People', 'nina'], ['Finance', 'elena']];
for (const [d, head] of heads) await prisma.department.update({ where: { id: dept[d] }, data: { headId: u[head] } });
const everyone = people.filter((p) => p[4] !== 'Guest').map((p) => u[p[0]]!);
const inDept = (d: Dept) => people.filter((p) => p[3] === d).map((p) => u[p[0]]!);

// ---- chat -------------------------------------------------------------------
async function channel(name: string, description: string, type: 'PUBLIC' | 'PRIVATE' | 'DEPARTMENT', members: string[], departmentId?: string) {
  return (await prisma.channel.create({
    data: { organizationId: O, name, description, type, departmentId, createdById: u.avery!, members: { create: members.map((userId) => ({ userId, lastReadAt: ago(3 * HOUR) })) } },
  })).id;
}
const ch = {
  general: await channel('general', 'Company-wide conversation', 'PUBLIC', everyone),
  announcements: await channel('announcements', 'Important updates from leadership', 'PUBLIC', everyone),
  random: await channel('random', 'Water-cooler chat', 'PUBLIC', everyone.slice(0, 9)),
  launch: await channel('launch-atlas', 'Atlas 2.0 launch coordination', 'PRIVATE', [u.priya!, u.marcus!, u.sofia!, u.daniel!, u.leila!, u.hannah!, u.tomas!, u.grace!, u.jordan!]),
  leadership: await channel('leadership', 'Leadership team', 'PRIVATE', [u.avery!, u.priya!, u.daniel!, u.grace!, u.nina!, u.elena!]),
};
const deptChannel = {} as Record<Dept, string>;
for (const d of deptNames) deptChannel[d] = await channel(`team-${d.toLowerCase()}`, `${d} department`, 'DEPARTMENT', inDept(d), dept[d]);

let tick = 0;
/** Posts messages a few minutes apart, ending about `endAgo` ago. Returns their ids. */
async function say(target: { channelId?: string; conversationId?: string }, endAgo: number, lines: [who: string, text: string, opts?: { reply?: number; react?: [string, string[]] }][]) {
  const ids: string[] = [];
  for (const [i, [who, text, opts]] of lines.entries()) {
    const mentions = [...text.matchAll(/@(\w+)/g)].map((m) => u[m[1]!]).filter((x): x is string => Boolean(x));
    const content = text.replace(/@(\w+)/g, (all, k: string) => (u[k] ? `<@${u[k]}>` : all));
    const m = await prisma.message.create({
      data: {
        organizationId: O, ...target, authorId: u[who]!, content, mentions, parentId: opts?.reply !== undefined ? ids[opts.reply] : undefined,
        createdAt: new Date(now - endAgo - (lines.length - i) * 4 * MIN + tick++),
        reactions: opts?.react ? { create: opts.react[1].map((k) => ({ userId: u[k]!, emoji: opts.react![0] })) } : undefined,
      },
    });
    ids.push(m.id);
  }
  return ids;
}
await say({ channelId: ch.general }, 2 * DAY, [
  ['avery', 'Welcome to the new workspace, everyone. Chat, meetings, documents and projects now live in one place.', { react: ['🎉', ['priya', 'daniel', 'nina', 'sofia']] }],
  ['nina', 'The updated Employee Handbook and Remote Work Policy are in Documents → Company. Please read them this week.'],
  ['kenji', 'Is the handbook the same one from onboarding?'],
  ['nina', 'Mostly. The leave section changed: we now have 25 days of annual leave.', { reply: 1 }],
]);
await say({ channelId: ch.general }, 90 * MIN, [
  ['grace', 'Big news: Northwind signed a two-year contract this morning. Huge effort from @omar.', { react: ['👏', ['avery', 'daniel', 'elena', 'priya', 'marcus']] }],
  ['omar', 'Team effort! Thanks to @sofia for the last-minute SSO demo.'],
  ['avery', 'Fantastic work. Details at Friday\'s all-hands.'],
]);
await say({ channelId: ch.random }, 5 * HOUR, [
  ['tomas', 'Anyone have a good pour-over recipe? The office grinder finally works.'],
  ['amara', '15g coffee, 250g water, 3 minutes. Do not let Marcus near it.', { react: ['😂', ['marcus', 'sofia']] }],
]);
await say({ channelId: ch.launch }, 3 * HOUR, [
  ['leila', 'Launch checklist is in the Atlas 2.0 project. We are code-complete except for billing migration.'],
  ['sofia', 'Billing migration PR is up. @marcus can you review today?'],
  ['marcus', 'On it after standup.', { reply: 1 }],
  ['hannah', 'Final marketing visuals are in Documents → Design → Atlas Launch. @jordan please check the logo lockups.'],
  ['jordan', 'Reviewed. Two small spacing notes, otherwise good to ship.', { react: ['✅', ['hannah', 'leila']] }],
]);
await say({ channelId: ch.leadership }, 6 * HOUR, [
  ['elena', 'Q3 close is done. Summary is in the Finance library; headline is 18% revenue growth quarter over quarter.'],
  ['avery', 'Thanks Elena. Let\'s walk through it Monday.'],
]);
await say({ channelId: deptChannel.Engineering }, 40 * MIN, [
  ['amara', 'Heads up: database failover drill tomorrow 10:00 UTC. Expect ~2 minutes of read-only mode in staging.'],
  ['kenji', 'Will the API return 503s or queue writes?'],
  ['amara', 'Writes get a 503 with Retry-After. Runbook is in Documents → Engineering → Runbooks.', { reply: 1 }],
  ['priya', 'Thanks for the notice. @marcus please make sure on-call knows.'],
]);
await say({ channelId: deptChannel.Sales }, 4 * HOUR, [['grace', 'Pipeline review moved to Thursday. Update your forecasts in the Sales Playbook sheet by Wednesday.']]);
await say({ channelId: ch.announcements }, DAY, [['avery', 'All-hands is this Friday. Agenda: Q3 results, Atlas 2.0 launch, and the 2027 planning timeline.']]);

async function conversation(members: string[], name?: string) {
  const ids = members.map((k) => u[k]!);
  return (await prisma.conversation.create({
    data: { organizationId: O, type: ids.length === 2 ? 'DIRECT' : 'GROUP', name, dmKey: ids.length === 2 ? [...ids].sort().join(':') : null, createdById: ids[0]!, members: { create: ids.map((userId) => ({ userId, lastReadAt: ago(2 * HOUR) })) } },
  })).id;
}
const dm1 = await conversation(['avery', 'priya']);
await say({ conversationId: dm1 }, 30 * MIN, [
  ['priya', 'Do you have 15 minutes today to go over the Atlas launch risks?'],
  ['avery', 'Yes, after 3pm works.'],
  ['priya', 'Great, I\'ll send an invite. Main risk is the billing migration.'],
]);
const dm2 = await conversation(['avery', 'nina']);
await say({ conversationId: dm2 }, 5 * HOUR, [['nina', 'Offer accepted for the senior designer role. Start date is the 1st.'], ['avery', 'Excellent news, thank you.']]);
const grp = await conversation(['priya', 'daniel', 'hannah', 'avery'], 'Atlas leads');
await say({ conversationId: grp }, 20 * MIN, [
  ['daniel', 'Go/no-go for Atlas is Thursday. Anything blocking?'],
  ['hannah', 'Design is done.'],
  ['priya', 'Engineering is green pending the billing migration review.'],
]);
for (const id of [dm1, dm2, grp]) await prisma.conversation.update({ where: { id }, data: { updatedAt: ago(20 * MIN) } });

// ---- documents (stored through the real storage driver, then indexed) --------
async function folder(name: string, departmentId: string | null, parentId?: string) {
  return (await prisma.folder.create({ data: { organizationId: O, name, departmentId, parentId, createdById: u.nina! } })).id;
}
const docIds: string[] = [];
async function document(name: string, owner: string, departmentId: string | null, folderId: string | null, body: string, updatedAgo = DAY, mimeType = 'text/markdown') {
  const tmp = path.join(os.tmpdir(), `seed-${randomUUID()}`);
  await writeFile(tmp, body);
  const storageKey = `${O}/documents/${randomUUID()}`;
  await storage.put(storageKey, tmp, mimeType);
  await rm(tmp);
  const size = Buffer.byteLength(body);
  const d = await prisma.document.create({
    data: {
      organizationId: O, name, ownerId: u[owner]!, departmentId, folderId, mimeType, size, createdAt: ago(updatedAgo + 5 * DAY), updatedAt: ago(updatedAgo),
      versions: { create: { version: 1, storageKey, size, mimeType, uploadedById: u[owner]!, createdAt: ago(updatedAgo) } },
    },
  });
  await prisma.auditLog.create({ data: { organizationId: O, actorId: u[owner]!, action: 'document.upload', entityType: 'document', entityId: d.id, metadata: { name, size }, createdAt: ago(updatedAgo) } });
  docIds.push(d.id);
  return d.id;
}
const fPolicies = await folder('Policies', null);
const fTemplates = await folder('Templates', null);
const fRunbooks = await folder('Runbooks', dept.Engineering);
const fArch = await folder('Architecture', dept.Engineering);
const fAtlas = await folder('Atlas Launch', dept.Design);
const fReports = await folder('Quarterly Reports', dept.Finance);

const handbook = await document('Employee Handbook.md', 'nina', null, fPolicies, `# Employee Handbook

## Working hours
Core collaboration hours are 10:00 to 15:00 in your local timezone. Outside those hours, work when you are most effective.

## Annual leave
Every employee receives 25 days of paid annual leave per calendar year, plus local public holidays. Up to 5 unused days carry over into the next year. Request leave at least two weeks in advance through your manager.

## Sick leave
Tell your manager before your first meeting of the day. A doctor's note is only required after five consecutive days.

## Parental leave
All new parents receive 16 weeks of fully paid parental leave, which can be taken any time in the first year.

## Equipment
New hires choose a laptop and receive a 600 USD home-office budget. Equipment is refreshed every three years.

## Performance reviews
Reviews happen twice a year, in March and September. Compensation changes take effect on April 1 and October 1.`, 2 * DAY);
await document('Remote Work Policy.md', 'nina', null, fPolicies, `# Remote Work Policy

The company is remote-first. Nobody is required to work from an office.

## Where you can work
You may work from any country where you have the legal right to work, for up to 90 days per year outside your country of employment. Longer stays need approval from People and Finance because of tax implications.

## Offices
Hubs in San Francisco, New York and Berlin are open Monday to Friday. Desks are booked through the calendar.

## Communication
Default to written, asynchronous communication in channels. Use meetings for decisions and discussion, not status updates. Record decisions in the relevant project or document.

## Security
Company devices must use full-disk encryption and automatic screen lock. Never work on customer data over public Wi-Fi without the company VPN.`, 3 * DAY);
await document('Expense Policy.md', 'elena', null, fPolicies, `# Expense Policy

## Limits
- Meals while travelling: up to 60 USD per day.
- Hotels: up to 220 USD per night, or 300 USD in San Francisco, New York and London.
- Flights: economy for flights under six hours; premium economy for longer flights.
- Software subscriptions under 50 USD per month do not need pre-approval.

## Approval
Any single expense over 500 USD needs written manager approval before purchase. Expenses over 5,000 USD also need Finance approval.

## Reimbursement
Submit receipts within 30 days. Reimbursements are paid with the next payroll run after approval.`, 6 * DAY);
await document('Security Policy.md', 'priya', null, fPolicies, `# Information Security Policy

## Access
Access is granted by role and reviewed every quarter. Shared accounts are not allowed. Multi-factor authentication is mandatory for every system that supports it.

## Passwords
Use the company password manager. Passwords must be at least 14 characters and unique per system.

## Incidents
Report suspected incidents in the security channel immediately, at any hour. The on-call engineer acknowledges within 15 minutes. Customer-impacting incidents require a written post-mortem within five business days.

## Data classification
Customer data is Confidential. It may only be stored in approved systems and must never be copied to personal devices.`, 8 * DAY);
await document('Meeting Notes Template.md', 'daniel', null, fTemplates, `# Meeting notes: <title>\n\nDate:\nAttendees:\n\n## Decisions\n-\n\n## Action items\n- [ ] Owner — task — due date\n\n## Open questions\n-`, 12 * DAY);
await document('Onboarding Checklist.csv', 'nina', null, fTemplates, `Day,Task,Owner\n1,Laptop and accounts set up,IT\n1,Read the Employee Handbook,New hire\n2,Meet your manager and buddy,Manager\n3,Security training,Security\n5,First project assigned,Manager\n30,30-day check-in,People`, 10 * DAY, 'text/csv');
const runbook = await document('Database Failover Runbook.md', 'amara', dept.Engineering, fRunbooks, `# Database failover runbook

## When to use
Use this when the primary PostgreSQL node is unhealthy for more than 60 seconds or during a scheduled drill.

## Steps
1. Announce in the engineering channel that failover is starting.
2. Put the API into read-only mode. Writes return HTTP 503 with a Retry-After header of 30 seconds.
3. Promote the replica in region B. Promotion normally completes in under two minutes.
4. Update the connection string secret and restart the API pods.
5. Verify writes succeed, then leave read-only mode.

## Rollback
If promotion fails, re-point the API at the original primary and page the database on-call.

## Drill schedule
Failover drills run on the first Tuesday of every month at 10:00 UTC in staging.`, 4 * HOUR);
await document('Incident Response.md', 'amara', dept.Engineering, fRunbooks, `# Incident response\n\nSeverity 1 means customers cannot use the product. Page the on-call engineer and the engineering manager. Post updates every 30 minutes in the incident channel until resolved.\n\nSeverity 2 means a degraded feature. Handle during business hours.\n\nEvery Severity 1 incident needs a blameless post-mortem within five business days.`, 9 * DAY);
await document('Atlas 2.0 Architecture.md', 'sofia', dept.Engineering, fArch, `# Atlas 2.0 architecture

Atlas 2.0 splits the monolith into three services: accounts, billing and the workspace API. Services communicate over an internal event bus; there are no synchronous calls between billing and the workspace API.

## Billing migration
Existing subscriptions move from the legacy billing tables to the new billing service in three batches. Each batch is reversible for 48 hours. The migration is the main launch risk.

## Rollout
Launch is planned as a staged rollout: 5% of customers on day one, 25% on day three, 100% after one week without a Severity 1 incident.`, 6 * HOUR);
await document('Q3 Engineering Roadmap.md', 'priya', dept.Engineering, null, `# Q3 engineering roadmap\n\n1. Ship Atlas 2.0 (staged rollout).\n2. Cut p95 API latency from 420 ms to under 250 ms.\n3. Complete SOC 2 Type II evidence collection.\n4. Hire two senior engineers and one SRE.`, 14 * DAY);
const brand = await document('Brand Guidelines.md', 'hannah', dept.Design, fAtlas, `# Brand guidelines\n\nThe interface is monochrome: near-black actions on a white canvas. Display headlines use Cal Sans; body text uses Inter. Accent colors appear only on avatars and small badges, never on primary buttons.\n\nKeep clear space around the logo equal to the height of its mark.`, 2 * DAY);
await document('Atlas Launch Messaging.md', 'tomas', dept.Design, fAtlas, `# Atlas 2.0 launch messaging\n\nHeadline: One workspace for your whole company.\nSupporting line: Chat, meetings, documents and projects, finally together.\n\nLaunch date target: the last Tuesday of the month.`, 5 * HOUR);
await document('Sales Playbook.md', 'grace', dept.Sales, null, `# Sales playbook\n\n## Qualification\nUse MEDDIC. A deal is qualified when we know the economic buyer and the decision date.\n\n## Discounting\nAccount executives may discount up to 10%. Up to 20% needs the Head of Sales. Anything above 20% needs CEO approval.\n\n## Contracts\nStandard term is 12 months, paid annually. Multi-year contracts get price protection, not extra discount.`, 3 * DAY);
await document('Q3 Financial Summary.md', 'elena', dept.Finance, fReports, `# Q3 financial summary\n\nRevenue grew 18% quarter over quarter to 4.2M USD. Gross margin was 78%. Operating expenses were 3.6M USD, of which 62% was payroll. Cash runway is 26 months at the current burn rate.\n\nThe largest new contract was Northwind (two years).`, 7 * HOUR);
await document('Compensation Bands.md', 'nina', dept.People, null, `# Compensation bands (confidential)\n\nBands are reviewed every January. Each role has a band with a 30% spread between minimum and maximum.`, 20 * DAY);

// The brand contractor (a guest) can see exactly one document: the one shared with them.
await prisma.documentPermission.create({ data: { documentId: brand, userId: u.jordan!, access: 'VIEW' } });
await prisma.documentPermission.create({ data: { documentId: runbook, departmentId: dept.Product, access: 'VIEW' } });
await prisma.user.update({ where: { id: u.avery! }, data: { favorites: { connect: [{ id: handbook }, { id: runbook }] } } });
for (const id of docIds) await ingestDocument(id);

// ---- projects and tasks -----------------------------------------------------
async function project(key: string, name: string, description: string, lead: string, members: string[], visibility: 'ORG' | 'PRIVATE', taskList: [title: string, status: TaskStatus, priority: TaskPriority, assignee: string | null, dueDays: number | null, labels: string[]][]) {
  const p = await prisma.project.create({
    data: {
      organizationId: O, key, name, description, leadId: u[lead]!, visibility, taskSeq: taskList.length,
      members: { create: [{ userId: u[lead]!, role: 'ADMIN' }, ...members.map((k) => ({ userId: u[k]! }))] },
    },
  });
  for (const [i, [title, status, priority, assignee, dueDays, labels]] of taskList.entries()) {
    const t = await prisma.task.create({
      data: {
        organizationId: O, projectId: p.id, number: i + 1, title, status, priority, assigneeId: assignee ? u[assignee] : null, creatorId: u[lead]!, labels,
        dueDate: dueDays === null ? null : at(dueDays, 17), position: (i + 1) * 1000, completedAt: status === 'DONE' ? ago(2 * DAY) : null, createdAt: ago((20 - i) * DAY),
        description: `Part of ${name}.`,
      },
    });
    await prisma.auditLog.create({ data: { organizationId: O, actorId: u[lead]!, action: 'task.create', entityType: 'task', entityId: t.id, metadata: { ref: `${key}-${i + 1}`, title }, createdAt: ago((20 - i) * DAY) } });
  }
  return p.id;
}
const atlas = await project('ATL', 'Atlas 2.0 Launch', 'Ship the next major version with a staged rollout.', 'leila', ['priya', 'marcus', 'sofia', 'kenji', 'hannah', 'tomas', 'daniel'], 'ORG', [
  ['Billing migration: batch 1 dry run', 'DONE', 'HIGH', 'sofia', -3, ['backend']],
  ['Billing migration: production rollout plan', 'IN_REVIEW', 'URGENT', 'sofia', 1, ['backend', 'risk']],
  ['Staged rollout feature flags', 'IN_PROGRESS', 'HIGH', 'kenji', 2, ['backend']],
  ['Launch page visuals', 'DONE', 'MEDIUM', 'tomas', -1, ['design']],
  ['In-app onboarding tour', 'IN_PROGRESS', 'MEDIUM', 'tomas', 4, ['design', 'frontend']],
  ['Pricing page copy review', 'IN_REVIEW', 'MEDIUM', 'daniel', 2, ['marketing']],
  ['Load test at 3x peak traffic', 'TODO', 'HIGH', 'marcus', 3, ['infra']],
  ['Customer email announcement', 'TODO', 'LOW', 'leila', 6, ['marketing']],
  ['Post-launch retro', 'BACKLOG', 'NONE', null, null, []],
]);
await project('PLAT', 'Platform Reliability', 'Latency, failover and on-call health.', 'marcus', ['amara', 'kenji', 'sofia', 'priya'], 'ORG', [
  ['Monthly database failover drill', 'IN_PROGRESS', 'HIGH', 'amara', 1, ['infra']],
  ['Reduce p95 API latency below 250 ms', 'IN_PROGRESS', 'HIGH', 'kenji', 12, ['performance']],
  ['Alerting: page on error budget burn', 'TODO', 'MEDIUM', 'amara', 8, ['infra']],
  ['Upgrade PostgreSQL to 17', 'BACKLOG', 'MEDIUM', null, null, ['infra']],
  ['On-call handbook refresh', 'DONE', 'LOW', 'marcus', -6, ['docs']],
]);
await project('HIRE', 'Hiring 2027', 'Confidential hiring plan and pipeline.', 'nina', ['avery', 'priya', 'elena'], 'PRIVATE', [
  ['Open senior engineer requisitions', 'TODO', 'HIGH', 'priya', 5, ['engineering']],
  ['Budget sign-off for 2027 headcount', 'IN_REVIEW', 'URGENT', 'elena', 3, ['finance']],
  ['Refresh interview scorecards', 'IN_PROGRESS', 'MEDIUM', 'nina', 9, []],
]);
const firstTask = await prisma.task.findFirstOrThrow({ where: { projectId: atlas, number: 2 } });
await prisma.taskComment.createMany({ data: [
  { taskId: firstTask.id, authorId: u.sofia!, content: 'Plan is attached. Each batch is reversible for 48 hours.', createdAt: ago(5 * HOUR) },
  { taskId: firstTask.id, authorId: u.marcus!, content: 'Looks solid. One question on the rollback window for batch 3.', createdAt: ago(3 * HOUR) },
] });
const archDoc = await prisma.document.findFirstOrThrow({ where: { name: 'Atlas 2.0 Architecture.md' } });
await prisma.task.update({ where: { id: firstTask.id }, data: { attachments: { connect: { id: archDoc.id } } } });

// ---- meetings and calendar --------------------------------------------------
const code = () => { const p = (n: number) => Array.from({ length: n }, () => 'abcdefghijkmnopqrstuvwxyz'[Math.floor(Math.random() * 25)]).join(''); return `${p(3)}-${p(4)}-${p(3)}`; };
async function meeting(title: string, host: string, invitees: string[], start: Date, minutes: number, extra: Partial<Prisma.MeetingUncheckedCreateInput> = {}, recurrence?: object) {
  const end = new Date(start.getTime() + minutes * MIN);
  const past = extra.status === 'ENDED';
  return (await prisma.meeting.create({
    data: {
      organizationId: O, code: code(), title, hostId: u[host]!, scheduledStart: start, scheduledEnd: end, waitingRoom: true, ...extra,
      participants: { create: [
        { userId: u[host]!, role: 'HOST', status: past ? 'LEFT' : 'INVITED', joinedAt: past ? start : null, leftAt: past ? end : null },
        ...invitees.map((k, i) => ({ userId: u[k]!, status: past ? ('LEFT' as const) : ('INVITED' as const), joinedAt: past ? new Date(start.getTime() + i * MIN) : null, leftAt: past ? end : null })),
      ] },
      event: { create: {
        organizationId: O, organizerId: u[host]!, title, startsAt: start, endsAt: end, reminderMinutes: 10, recurrence,
        attendees: { create: invitees.map((k, i) => ({ userId: u[k]!, status: i % 3 === 2 ? ('PENDING' as const) : ('ACCEPTED' as const) })) },
      } },
    },
  })).id;
}
await meeting('Engineering standup', 'marcus', ['priya', 'sofia', 'kenji', 'amara'], at(1, 9, 30), 15, { visibility: 'TEAM', departmentId: dept.Engineering }, { freq: 'DAILY', interval: 1 });
await meeting('Atlas go/no-go', 'daniel', ['avery', 'priya', 'hannah', 'leila', 'grace'], at(2, 15), 45);
await meeting('All-hands', 'avery', people.filter((p) => p[4] !== 'Guest' && p[0] !== 'avery').map((p) => p[0]), at(3, 16), 60, { visibility: 'TEAM' });
await meeting('Avery / Priya 1:1', 'avery', ['priya'], at(0, 15, 30), 30, {}, { freq: 'WEEKLY', interval: 1 });
await meeting('Atlas launch planning', 'leila', ['avery', 'priya', 'marcus', 'sofia', 'hannah', 'daniel'], at(-2, 14), 50, {
  status: 'ENDED', startedAt: at(-2, 14), endedAt: at(-2, 14, 50),
  summary: 'Agreed on a staged rollout (5% → 25% → 100%). Billing migration is the main risk; Sofia owns the rollout plan. Launch target is the last Tuesday of the month.',
  transcript: `Leila: Thanks everyone. Goal today is to agree the launch plan for Atlas 2.0.
Priya: Engineering is code-complete except the billing migration. Sofia has the dry run finished.
Sofia: The dry run for batch one passed. I will write the production rollout plan by Wednesday, and each batch stays reversible for 48 hours.
Marcus: I will run the load test at three times peak traffic before Thursday.
Hannah: Launch visuals are final. Tomás will finish the in-app onboarding tour by next Monday.
Daniel: Pricing page copy needs a final review. I will do that by Thursday.
Avery: What is the rollout shape?
Priya: Staged. Five percent on day one, twenty-five percent on day three, everyone after a week with no Severity 1 incident.
Avery: Agreed. We should target the last Tuesday of the month for launch.
Leila: Decision recorded. Go/no-go meeting is Thursday. I will send the customer email draft to Daniel by Friday.`,
});
// Calendar-only events.
async function event(title: string, organizer: string, attendees: string[], start: Date, minutes: number, extra: Partial<Prisma.CalendarEventUncheckedCreateInput> = {}) {
  await prisma.calendarEvent.create({
    data: { organizationId: O, organizerId: u[organizer]!, title, startsAt: start, endsAt: new Date(start.getTime() + minutes * MIN), ...extra, attendees: { create: attendees.map((k) => ({ userId: u[k]! })) } },
  });
}
await event('Board deck prep', 'avery', ['elena'], at(1, 11), 60, { location: 'San Francisco hub, room Sequoia', reminderMinutes: 30 });
await event('Quarterly planning offsite', 'avery', ['priya', 'daniel', 'grace', 'nina', 'elena'], at(9, 0), 24 * 60 - 1, { allDay: true, location: 'Berlin hub' });
await event('Design critique', 'hannah', ['tomas', 'leila', 'avery'], at(4, 13), 45, { recurrence: { freq: 'WEEKLY', interval: 2 } });
await event('Payroll cut-off', 'elena', ['nina'], at(6, 12), 30, { recurrence: { freq: 'MONTHLY', interval: 1 } });

// ---- announcements, notifications, audit ------------------------------------
await prisma.announcement.createMany({ data: [
  { organizationId: O, authorId: u.avery!, title: 'Atlas 2.0 launches at the end of the month', body: 'We are on track for a staged rollout. Thank you to everyone across Engineering, Product, Design and Sales. Details at Friday\'s all-hands.', pinned: true, createdAt: ago(DAY) },
  { organizationId: O, authorId: u.nina!, title: 'Updated leave policy: 25 days', body: 'Annual leave increases to 25 days from this year. The Employee Handbook in Documents has the full policy.', createdAt: ago(3 * DAY) },
  { organizationId: O, authorId: u.elena!, title: 'Q3 results', body: 'Revenue grew 18% quarter over quarter. The full summary is in the Finance library for those with access.', createdAt: ago(6 * DAY) },
] });
await prisma.notification.createMany({ data: [
  { userId: u.avery!, type: 'MEETING_INVITE', title: 'Daniel Novak invited you to Atlas go/no-go', link: '/meetings', createdAt: ago(2 * HOUR) },
  { userId: u.avery!, type: 'MENTION', title: 'Grace Kim mentioned you', body: 'Big news: Northwind signed a two-year contract this morning.', link: `/chat?channel=${ch.general}`, createdAt: ago(90 * MIN) },
  { userId: u.avery!, type: 'DOCUMENT_SHARED', title: 'Elena Rossi shared a document with you', body: 'Q3 Financial Summary.md', link: '/documents', createdAt: ago(7 * HOUR), readAt: ago(6 * HOUR) },
  { userId: u.sofia!, type: 'TASK_ASSIGNED', title: 'Leila Haddad assigned you ATL-2', body: 'Billing migration: production rollout plan', link: `/projects/${atlas}?task=${firstTask.id}`, createdAt: ago(DAY) },
] });
await prisma.auditLog.createMany({ data: [
  { organizationId: O, actorId: u.avery!, action: 'organization.update', entityType: 'organization', entityId: O, createdAt: ago(9 * DAY) },
  { organizationId: O, actorId: u.nina!, action: 'user.invite', entityType: 'user', metadata: { email: 'riley.morgan@companyos.test', role: 'Employee' }, createdAt: ago(DAY) },
  { organizationId: O, actorId: u.leila!, action: 'project.create', entityType: 'project', entityId: atlas, metadata: { name: 'Atlas 2.0 Launch', key: 'ATL' }, createdAt: ago(21 * DAY) },
  { organizationId: O, actorId: u.avery!, action: 'announcement.publish', entityType: 'announcement', metadata: { title: 'Atlas 2.0 launches at the end of the month' }, createdAt: ago(DAY) },
] });

console.log(`\nSeeded "${org.name}": ${people.length} people, ${docIds.length} documents (indexed for the assistant), 3 projects.`);
console.log('Sign in with any of these (password = SEED_PASSWORD from .env):');
for (const [key, , title, , role] of [people[0]!, people[1]!, people[2]!, people[3]!, people[14]!]) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: u[key]! }, select: { email: true } });
  console.log(`  ${user.email.padEnd(36)} ${role.padEnd(12)} ${title}`);
}
await prisma.$disconnect();
process.exit(0); // the imported queue module holds Redis connections open
