// A realistic incident record shaped like Jira REST v3 responses.
const t = (min) => new Date(Date.UTC(2026, 10, 18, 9, 0) + min * 60000).toISOString();
const doc = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

export const issue = {
  id: '10042',
  key: 'OPS-42',
  fields: {
    summary: 'Checkout API returning 502s after payments-service deploy',
    description: doc('Customers report failed checkouts. Error rate on /checkout spiked to 38% at 09:05 UTC. Suspect deploy of payments-service v2.14.'),
    status: { name: 'Done' },
    priority: { name: 'Highest' },
    labels: ['incident', 'payments'],
    components: [{ name: 'Checkout' }],
    created: t(0),
    resolutiondate: t(95),
    resolution: { name: 'Fixed' },
    reporter: { displayName: 'Ada Obi' },
    assignee: { displayName: 'Tunde Bello' },
    issuetype: { name: 'Bug' },
    project: { id: '10000', key: 'OPS', name: 'Operations' },
    issuelinks: [
      { type: { name: 'Relates', inward: 'relates to', outward: 'relates to' }, outwardIssue: { key: 'PAY-7', fields: { summary: 'Release payments-service v2.14', status: { name: 'Done' }, issuetype: { name: 'Task' } } } },
    ],
  },
};

export const comments = [
  { created: t(6), author: { displayName: 'Ada Obi' }, body: doc('Paging on-call. Grafana shows 502s from the payments upstream since 09:04.') },
  { created: t(20), author: { displayName: 'Tunde Bello' }, body: doc('Connection pool exhausted: v2.14 lowered max pool size from 50 to 5 by mistake. See https://github.com/acme/payments/pull/311') },
  { created: t(41), author: { displayName: 'Tunde Bello' }, body: doc('Rolled back to v2.13 via revert abc1234f. Error rate dropping.') },
  { created: t(90), author: { displayName: 'Ada Obi' }, body: doc('Error rate back to baseline. Monitoring for 30 more minutes.') },
];

export const changelog = [
  { created: t(2), author: { displayName: 'Ada Obi' }, items: [{ field: 'priority', fromString: 'High', toString: 'Highest' }] },
  { created: t(8), author: { displayName: 'Tunde Bello' }, items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }, { field: 'assignee', fromString: null, toString: 'Tunde Bello' }] },
  { created: t(95), author: { displayName: 'Tunde Bello' }, items: [{ field: 'status', fromString: 'In Progress', toString: 'Done' }, { field: 'resolution', fromString: null, toString: 'Fixed' }] },
  { created: t(96), author: { displayName: 'Tunde Bello' }, items: [{ field: 'description', fromString: 'a', toString: 'b' }] },
];
