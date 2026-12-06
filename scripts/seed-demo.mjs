#!/usr/bin/env node
// Creates a realistic demo incident (with comments, history and a linked
// release task) in a Jira project, so the app has something to work on.
//
// Usage (your own credentials, never committed):
//   JIRA_SITE=https://your-site.atlassian.net JIRA_EMAIL=you@example.com \
//   JIRA_API_TOKEN=... node scripts/seed-demo.mjs OPS [checkout|search]
//
// Comment timestamps will be "now"; the comments state the incident times in
// their text, the way responders usually write them.

const [projectKey = 'OPS', scenarioName = 'checkout'] = process.argv.slice(2);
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

const SCENARIOS = {
  checkout: {
    release: {
      summary: 'Release payments-service v2.14 (connection pool refactor)',
      description: ['Deploy payments-service v2.14 to production. Includes the DB connection pool refactor from PR #311.'],
    },
    incident: {
      summary: 'Checkout API returning 502s after payments-service deploy',
      labels: ['incident', 'payments', 'postmortem-needed'],
      description: [
        'Customers report failed checkouts on web and mobile. Error rate on POST /checkout spiked to 38% at 09:05 UTC.',
        'Suspect the 09:00 UTC deploy of payments-service v2.14. Status page updated at 09:12 UTC.',
      ],
    },
    comments: [
      '09:06 UTC: paging on-call. Grafana shows 502s from the payments upstream since 09:04, p99 latency 12s.',
      '09:20 UTC: root cause candidate: v2.14 lowered DB max pool size from 50 to 5 (typo in config map). Pool exhausted under peak traffic. See https://github.com/acme/payments-service/pull/311',
      '09:31 UTC: rollback to v2.13 started via revert abc1234f. Alerting only fired at 09:15 because the 5xx alert threshold is 40% for 10 minutes.',
      '09:41 UTC: rollback complete, error rate dropping. Roughly 1,900 checkout attempts failed between 09:04 and 09:41 per the payments dashboard. No double charges found.',
      '10:35 UTC: error rate at baseline for 50 minutes. Closing the incident. Lucky that it hit before the 12:00 promo campaign.',
    ],
  },
  search: {
    release: {
      summary: 'Migrate product search index to v7 schema (alias swap)',
      description: ['Run the search index migration job: build products_v7, bulk reindex, then swap the products alias from products_v6 to products_v7.'],
    },
    incident: {
      summary: 'Product search returning no results after index migration',
      labels: ['incident', 'search', 'postmortem-needed'],
      description: [
        'Search on web and mobile returns zero results for every query since about 14:10 UTC. Browsing categories and checkout still work.',
        'Started right after the search index migration job ran.',
      ],
    },
    comments: [
      '14:14 UTC: on-call paged by the zero-results-rate alert (fires above 20% for 3 minutes). Zero-results rate is 97%.',
      '14:22 UTC: the migration job swapped the products alias to products_v7 before the bulk reindex finished, so the alias points at an index with 0 documents. The swap step has no document-count check.',
      '14:31 UTC: pointed the alias back to products_v6 by hand. Zero-results rate falling. Commit 9f2c1ab adds a document-count guard to the swap step.',
      '14:52 UTC: search back to normal. Search-driven sessions were down about 60% between 14:10 and 14:40 per analytics. Direct product links and checkout were not affected.',
      '15:30 UTC: reindex to v7 finished and the alias was swapped again with the guard in place. Closing the incident.',
    ],
  },
};

const scenario = SCENARIOS[scenarioName];
if (!scenario) {
  console.error(`Unknown scenario "${scenarioName}". Use one of: ${Object.keys(SCENARIOS).join(', ')}`);
  process.exit(1);
}

const bugType = await issueTypeId('Bug');
const taskType = await issueTypeId('Task');

const release = await create({
  project: { key: projectKey },
  issuetype: { id: taskType },
  summary: scenario.release.summary,
  description: doc(...scenario.release.description),
});
await transitionTo(release.key, 'Done');

const incident = await create({
  project: { key: projectKey },
  issuetype: { id: bugType },
  summary: scenario.incident.summary,
  labels: scenario.incident.labels,
  priority: { name: 'High' },
  description: doc(...scenario.incident.description),
});
console.log(`Created incident ${incident.key} and release task ${release.key}`);

await api('/rest/api/3/issueLink', 'POST', { type: { name: 'Relates' }, inwardIssue: { key: incident.key }, outwardIssue: { key: release.key } });

const steps = [
  () => api(`/rest/api/3/issue/${incident.key}`, 'PUT', { fields: { priority: { name: 'Highest' } } }).catch(() => {}),
  () => transitionTo(incident.key, 'In Progress'),
  ...scenario.comments.map((text) => () => api(`/rest/api/3/issue/${incident.key}/comment`, 'POST', { body: doc(text) })),
  () => transitionTo(incident.key, 'Done'),
];
for (const step of steps) {
  await step();
  await sleep(1500); // spread the history a little
}
console.log(`Done. Open ${base}/browse/${incident.key} and use the Postmortem Pilot panel.`);
