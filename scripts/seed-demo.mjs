#!/usr/bin/env node
// Creates a realistic demo incident (with comments, history and a linked
// release task) in a Jira project, so the app has something to work on.
//
// Usage (your own credentials, never committed):
//   JIRA_SITE=https://your-site.atlassian.net JIRA_EMAIL=you@example.com \
//   JIRA_API_TOKEN=... node scripts/seed-demo.mjs OPS
//
// Comment timestamps will be "now"; the comments state the incident times in
// their text, the way responders usually write them.

const [projectKey = 'OPS'] = process.argv.slice(2);
const { JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN } = process.env;
if (!JIRA_SITE || !JIRA_EMAIL || !JIRA_API_TOKEN) {
  console.error('Set JIRA_SITE, JIRA_EMAIL and JIRA_API_TOKEN first.');
  process.exit(1);
}
const base = JIRA_SITE.replace(/\/$/, '');
const auth = `Basic ${Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64')}`;

async function api(path, method = 'GET', body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

const doc = (...paras) => ({ type: 'doc', version: 1, content: paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });

async function issueTypeId(name) {
  const res = await api(`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  const types = (res.issueTypes || res.values || []).filter((t) => !t.subtask);
  return (types.find((t) => t.name.toLowerCase() === name.toLowerCase()) || types.find((t) => /task/i.test(t.name)) || types[0]).id;
}

async function create(fields) {
  try {
    return await api('/rest/api/3/issue', 'POST', { fields });
  } catch (e) {
    if (!fields.priority) throw e;
    const { priority, ...rest } = fields; // priority not on the create screen
    return api('/rest/api/3/issue', 'POST', { fields: rest });
  }
}

async function transitionTo(key, statusName) {
  const { transitions } = await api(`/rest/api/3/issue/${key}/transitions`);
  const t = transitions.find((x) => x.to?.name?.toLowerCase() === statusName.toLowerCase() || x.name.toLowerCase() === statusName.toLowerCase());
  if (t) await api(`/rest/api/3/issue/${key}/transitions`, 'POST', { transition: { id: t.id } });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bugType = await issueTypeId('Bug');
const taskType = await issueTypeId('Task');

const release = await create({
  project: { key: projectKey },
  issuetype: { id: taskType },
  summary: 'Release payments-service v2.14 (connection pool refactor)',
  description: doc('Deploy payments-service v2.14 to production. Includes the DB connection pool refactor from PR #311.'),
});
await transitionTo(release.key, 'Done');

const incident = await create({
  project: { key: projectKey },
  issuetype: { id: bugType },
  summary: 'Checkout API returning 502s after payments-service deploy',
  labels: ['incident', 'payments', 'postmortem-needed'],
  priority: { name: 'High' },
  description: doc(
    'Customers report failed checkouts on web and mobile. Error rate on POST /checkout spiked to 38% at 09:05 UTC.',
    'Suspect the 09:00 UTC deploy of payments-service v2.14. Status page updated at 09:12 UTC.',
  ),
});
console.log(`Created incident ${incident.key} and release task ${release.key}`);

await api('/rest/api/3/issueLink', 'POST', { type: { name: 'Relates' }, inwardIssue: { key: incident.key }, outwardIssue: { key: release.key } });

const steps = [
  () => api(`/rest/api/3/issue/${incident.key}`, 'PUT', { fields: { priority: { name: 'Highest' } } }).catch(() => {}),
  () => transitionTo(incident.key, 'In Progress'),
  () => api(`/rest/api/3/issue/${incident.key}/comment`, 'POST', { body: doc('09:06 UTC: paging on-call. Grafana shows 502s from the payments upstream since 09:04, p99 latency 12s.') }),
  () => api(`/rest/api/3/issue/${incident.key}/comment`, 'POST', { body: doc('09:20 UTC: root cause candidate: v2.14 lowered DB max pool size from 50 to 5 (typo in config map). Pool exhausted under peak traffic. See https://github.com/acme/payments-service/pull/311') }),
  () => api(`/rest/api/3/issue/${incident.key}/comment`, 'POST', { body: doc('09:31 UTC: rollback to v2.13 started via revert abc1234f. Alerting only fired at 09:15 because the 5xx alert threshold is 40% for 10 minutes.') }),
  () => api(`/rest/api/3/issue/${incident.key}/comment`, 'POST', { body: doc('09:41 UTC: rollback complete, error rate dropping. Roughly 1,900 checkout attempts failed between 09:04 and 09:41 per the payments dashboard. No double charges found.') }),
  () => api(`/rest/api/3/issue/${incident.key}/comment`, 'POST', { body: doc('10:35 UTC: error rate at baseline for 50 minutes. Closing the incident. Lucky that it hit before the 12:00 promo campaign.') }),
  () => transitionTo(incident.key, 'Done'),
];
for (const step of steps) {
  await step();
  await sleep(1500); // spread the history a little
}
console.log(`Done. Open ${base}/browse/${incident.key} and use the Postmortem Pilot panel.`);
