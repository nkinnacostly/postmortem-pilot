// Teamwork Graph (Preview): pull requests linked to the incident work item,
// via the curated query jiraWorkItemLinkedExternalPullRequests. Results are
// permission-filtered for the current user. Best effort: any failure returns
// an empty list so the rest of the flow still works.

import api from '@forge/api';

const PR_QUERY = `query postmortemPilot_linkedPullRequests($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
    edges {
      node {
        __typename
        ... on ExternalPullRequest {
          id
          displayId
          displayName
          title
          url
          status
          lastUpdatedAt
          author { name }
        }
      }
    }
  }
}`;

const PR_QUERY_MINIMAL = `query postmortemPilot_linkedPullRequestsMinimal($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
    edges { node { __typename } }
  }
}`;

export const workItemAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;

async function run(query, variables) {
  const res = await api.asUser().requestTeamworkGraph(query, variables);
  const json = await res.json();
  if (json?.errors?.length) {
    const err = new Error(json.errors.map((e) => e.message).join('; ').slice(0, 400));
    err.graphql = true;
    throw err;
  }
  return json?.data;
}

/** Returns { pullRequests: [{title,url,status,author,updated}], note } */
export async function getLinkedPullRequests(cloudId, issueId) {
  if (!cloudId || !issueId) return { pullRequests: [], note: 'missing ids' };
  const variables = { id: workItemAri(cloudId, issueId) };
  try {
    const data = await run(PR_QUERY, variables);
    const edges = data?.jiraWorkItemLinkedExternalPullRequests?.edges || [];
    return {
      pullRequests: edges.map((e) => e.node).filter(Boolean).map((n) => ({
        title: [n.displayId ? `#${n.displayId}` : '', n.title || n.displayName || 'Pull request'].filter(Boolean).join(' '),
        url: n.url || '',
        status: n.status || '',
        author: n.author?.name || '',
        updated: n.lastUpdatedAt || '',
        kind: 'pull request',
      })),
      note: 'ok',
    };
  } catch (e) {
    console.warn('[teamwork-graph] rich PR query failed:', e.message);
    if (!e.graphql) return { pullRequests: [], note: e.message };
    try {
      const data = await run(PR_QUERY_MINIMAL, variables);
      const n = data?.jiraWorkItemLinkedExternalPullRequests?.edges?.length || 0;
      return {
        pullRequests: Array.from({ length: n }, (_, i) => ({ title: `Linked pull request #${i + 1}`, url: '', status: '', author: '', kind: 'pull request' })),
        note: 'minimal',
      };
    } catch (e2) {
      console.warn('[teamwork-graph] minimal PR query failed:', e2.message);
      return { pullRequests: [], note: e2.message };
    }
  }
}
