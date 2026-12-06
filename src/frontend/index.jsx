import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Strong, Em, Button, LoadingButton, SectionMessage, Select, Checkbox,
  Lozenge, Spinner, Tabs, TabList, Tab, TabPanel, DynamicTable, Link, Textfield, TextArea, Label, Badge,
  useProductContext, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const SEV_APPEARANCE = { SEV1: 'removed', SEV2: 'moved', SEV3: 'inprogress', SEV4: 'default', Unknown: 'default' };
const PRIO_APPEARANCE = { Highest: 'removed', High: 'moved', Medium: 'inprogress', Low: 'default' };
const CONF_APPEARANCE = { high: 'success', medium: 'moved', low: 'removed' };

const cardStyle = xcss({ padding: 'space.150', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral.subtle', borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width' });

const valueOf = (e) => (e && e.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e);
const fmt = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso || '' : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
};

const Sources = ({ ids }) => (ids && ids.length ? <Text size="small" color="color.text.subtlest">Evidence: {ids.join(', ')}</Text> : null);

const Section = ({ title, children, extra }) => (
  <Stack space="space.050">
    <Inline space="space.100" alignBlock="center">
      <Heading size="xsmall">{title}</Heading>
      {extra}
    </Inline>
    {children}
  </Stack>
);

const ItemList = ({ items, empty }) => (
  items && items.length
    ? <Stack space="space.075">{items.map((x, i) => <Stack key={i} space="space.0"><Text>• {x.text}</Text><Sources ids={x.sources} /></Stack>)}</Stack>
    : <Text color="color.text.subtlest"><Em>{empty || 'None identified yet.'}</Em></Text>
);

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;

  const [state, setState] = useState({ loading: true });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [spaces, setSpaces] = useState(null);
  const [spaceId, setSpaceId] = useState(null);
  const [projectKey, setProjectKey] = useState('');
  const [selected, setSelected] = useState({});
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState({});
  const [result, setResult] = useState(null);

  const call = useCallback(async (name, payload = {}) => {
    const res = await invoke(name, { issueKey, ...payload });
    if (res && res.error) throw new Error(res.error);
    return res;
  }, [issueKey]);

  const load = useCallback(async () => {
    if (!issueKey) return;
    try {
      const s = await call('getState');
      setState({ ...s, loading: false });
      setProjectKey(issueKey.split('-')[0]);
    } catch (e) {
      setError(e.message);
      setState({ loading: false });
    }
  }, [issueKey, call]);

  useEffect(() => { load(); }, [load]);

  // Poll while the async draft job runs.
  const jobStatus = state.job && state.job.status;
  useEffect(() => {
    if (jobStatus !== 'queued' && jobStatus !== 'running') return undefined;
    const t = setTimeout(async () => {
      try {
        const r = await call('getJob');
        setState((s) => ({ ...s, job: r.job, draft: r.draft || s.draft, stats: r.stats || s.stats }));
      } catch (e) {
        setError(e.message);
      }
    }, 2500);
    return () => clearTimeout(t);
  }, [jobStatus, state.job, call]);

  // Default: every follow-up selected.
  const draft = state.draft;
  useEffect(() => {
    if (!draft) return;
    const sel = {};
    draft.followUps.forEach((_, i) => { sel[i] = true; });
    setSelected(sel);
    setEdits({});
    setEditing(false);
  }, [draft && draft.meta && draft.meta.generatedAt]);

  // Load Confluence spaces once a draft exists.
  useEffect(() => {
    if (!draft || spaces) return;
    call('getSpaces')
      .then((r) => { setSpaces(r.spaces); setSpaceId(r.lastSpaceId || (r.spaces[0] && r.spaces[0].id) || null); })
      .catch((e) => { setSpaces([]); setError(e.message); });
  }, [draft, spaces, call]);

  const generate = async () => {
    setError(null); setResult(null); setBusy('generate');
    try {
      const r = await call('startDraft');
      setState((s) => ({ ...s, job: { status: r.status, startedAt: new Date().toISOString(), stats: r.stats }, stats: r.stats, sources: r.sources }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const saveEdits = async () => {
    setBusy('save'); setError(null);
    try {
      const r = await call('updateDraft', { patch: edits });
      setState((s) => ({ ...s, draft: r.draft }));
      setEditing(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const followUpIndexes = useMemo(() => Object.keys(selected).filter((k) => selected[k]).map(Number), [selected]);

  const publish = async () => {
    setBusy('publish'); setError(null);
    try {
      const r = await call('publish', { spaceId, followUpIndexes, projectKey: projectKey.trim().toUpperCase() });
      setResult(r);
      setState((s) => ({ ...s, published: r.property }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (!issueKey || state.loading) return <Inline space="space.100" alignBlock="center"><Spinner size="small" /><Text>Loading Postmortem Pilot…</Text></Inline>;

  const running = jobStatus === 'queued' || jobStatus === 'running';
  const stats = state.stats || (state.job && state.job.stats);

  return (
    <Stack space="space.200">
      {error && <SectionMessage appearance="error" title="Something went wrong"><Text>{error}</Text></SectionMessage>}

      {state.published && !result && (
        <SectionMessage appearance="success" title="Postmortem published">
          <Stack space="space.050">
            <Text><Link href={state.published.pageUrl} openNewTab>{state.published.title}</Link> · {fmt(state.published.publishedAt)}</Text>
            {state.published.followUps && state.published.followUps.length > 0 && (
              <Text>Follow-ups: {state.published.followUps.map((f) => f.key).join(', ')}</Text>
            )}
          </Stack>
        </SectionMessage>
      )}

      {result && (
        <SectionMessage appearance={result.warnings && result.warnings.length ? 'warning' : 'success'} title="Published to Confluence">
          <Stack space="space.075">
            <Text><Link href={result.page.url} openNewTab>{result.page.title}</Link></Text>
            {result.tickets.length > 0 && <Text>Created {result.tickets.length} follow-up work item(s): {result.tickets.map((t) => t.key).join(', ')} (linked to {issueKey})</Text>}
            <Text>A comment and a web link to the page were added to {issueKey}.</Text>
            {result.warnings && result.warnings.map((w, i) => <Text key={i} color="color.text.warning">⚠ {w}</Text>)}
          </Stack>
        </SectionMessage>
      )}

      {!draft && !running && (
        <Stack space="space.150">
          <Text>Turn this incident into a <Strong>draft postmortem in Confluence</Strong> plus <Strong>follow-up work items</Strong>. Postmortem Pilot reads the description, comments, status history, linked work items and linked pull requests, then drafts a blameless write-up in which every statement cites its evidence.</Text>
          <Inline><LoadingButton appearance="primary" isLoading={busy === 'generate'} onClick={generate}>Generate postmortem draft</LoadingButton></Inline>
          <Text size="small" color="color.text.subtlest">Drafted with Forge LLM (runs on Atlassian). Drafts are private to you until you publish.</Text>
        </Stack>
      )}

      {running && (
        <Box xcss={cardStyle}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center"><Spinner size="small" /><Strong>Drafting the postmortem…</Strong></Inline>
            {stats && <Text>Read {stats.comments} comments, {stats.historyEvents} history events, {stats.linkedIssues} linked work items and {stats.codeChanges} code changes{stats.codeChangesFromGraph ? ` (${stats.codeChangesFromGraph} from Teamwork Graph)` : ''}.</Text>}
            <Text size="small" color="color.text.subtlest">This usually takes 20–60 seconds. You can leave this page; the draft will be here when you return.</Text>
            {state.job && state.job.startedAt && Date.now() - Date.parse(state.job.startedAt) > 90 * 1000 && (
              <Inline><LoadingButton appearance="subtle" spacing="compact" isLoading={busy === 'generate'} onClick={generate}>Taking too long? Start over</LoadingButton></Inline>
            )}
          </Stack>
        </Box>
      )}

      {state.job && state.job.status === 'failed' && !running && (
        <SectionMessage appearance="error" title="Draft failed"><Text>{state.job.error}</Text></SectionMessage>
      )}

      {draft && !running && (
        <Stack space="space.200">
          <Stack space="space.075">
            <Heading size="small">{draft.title}</Heading>
            <Inline space="space.100" shouldWrap alignBlock="center">
              <Lozenge appearance={SEV_APPEARANCE[draft.severity]} isBold>{draft.severity}</Lozenge>
              <Lozenge appearance={draft.meta.generator === 'fallback-template' ? 'moved' : 'new'}>
                {draft.meta.generator === 'fallback-template' ? 'Template draft (AI unavailable)' : `AI draft · ${draft.meta.model || 'Forge LLM'}`}
              </Lozenge>
              {draft.meta.evidence && <Text size="small">{draft.meta.evidence.cited}/{draft.meta.evidence.statements} statements cite evidence</Text>}
              {draft.meta.editedAt && <Lozenge>edited</Lozenge>}
              {draft.window && draft.window.durationMinutes != null && (
                <Text size="small">Impact {fmt(draft.window.start).slice(11, 16)}–{fmt(draft.window.end).slice(11, 16)} UTC ({draft.window.durationMinutes} min)</Text>
              )}
            </Inline>
          </Stack>

          <Tabs id="pm-tabs">
            <TabList>
              <Tab>Draft</Tab>
              <Tab>Timeline ({draft.timeline.length})</Tab>
              <Tab>Follow-ups ({draft.followUps.length})</Tab>
              <Tab>Open questions ({draft.openQuestions.length})</Tab>
            </TabList>

            <TabPanel>
              <Box paddingBlock="space.150">
                {!editing ? (
                  <Stack space="space.200">
                    <Section title="Summary"><Text>{draft.summary}</Text></Section>
                    <Section title="Impact"><Text>{draft.impact.text}</Text><Sources ids={draft.impact.sources} /></Section>
                    <Section title="Root cause" extra={<Lozenge appearance={CONF_APPEARANCE[draft.rootCause.confidence]}>confidence: {draft.rootCause.confidence}</Lozenge>}>
                      <Text>{draft.rootCause.text}</Text><Sources ids={draft.rootCause.sources} />
                    </Section>
                    <Section title="Contributing factors"><ItemList items={draft.contributingFactors} /></Section>
                    <Section title="Detection"><Text>{draft.detection.text}</Text><Sources ids={draft.detection.sources} /></Section>
                    <Section title="Resolution"><Text>{draft.resolution.text}</Text><Sources ids={draft.resolution.sources} /></Section>
                    <Section title="What went well"><ItemList items={draft.wentWell} /></Section>
                    <Section title="What went poorly"><ItemList items={draft.wentPoorly} /></Section>
                    <Section title="Where we got lucky"><ItemList items={draft.lucky} /></Section>
                    <Inline><Button appearance="subtle" onClick={() => setEditing(true)}>Edit text</Button></Inline>
                  </Stack>
                ) : (
                  <Stack space="space.150">
                    <Label labelFor="pm-title">Title</Label>
                    <Textfield id="pm-title" defaultValue={draft.title} onChange={(e) => setEdits((x) => ({ ...x, title: valueOf(e) }))} />
                    <Label labelFor="pm-summary">Summary</Label>
                    <TextArea id="pm-summary" defaultValue={draft.summary} onChange={(e) => setEdits((x) => ({ ...x, summary: valueOf(e) }))} />
                    <Label labelFor="pm-impact">Impact</Label>
                    <TextArea id="pm-impact" defaultValue={draft.impact.text} onChange={(e) => setEdits((x) => ({ ...x, impact: valueOf(e) }))} />
                    <Label labelFor="pm-root">Root cause</Label>
                    <TextArea id="pm-root" defaultValue={draft.rootCause.text} onChange={(e) => setEdits((x) => ({ ...x, rootCause: valueOf(e) }))} />
                    <Inline space="space.100">
                      <LoadingButton appearance="primary" isLoading={busy === 'save'} onClick={saveEdits}>Save changes</LoadingButton>
                      <Button appearance="subtle" onClick={() => { setEditing(false); setEdits({}); }}>Cancel</Button>
                    </Inline>
                  </Stack>
                )}
              </Box>
            </TabPanel>

            <TabPanel>
              <Box paddingBlock="space.150">
                <DynamicTable
                  head={{ cells: [{ key: 'at', content: 'Time (UTC)' }, { key: 'event', content: 'Event' }, { key: 'src', content: 'Evidence' }] }}
                  rows={draft.timeline.map((t, i) => ({
                    key: `t${i}`,
                    cells: [
                      { key: 'at', content: fmt(t.at).replace(' UTC', '') },
                      { key: 'event', content: t.event },
                      { key: 'src', content: t.sources.join(', ') },
                    ],
                  }))}
                  emptyView="No timeline events"
                />
              </Box>
            </TabPanel>

            <TabPanel>
              <Box paddingBlock="space.150">
                <Stack space="space.150">
                  {draft.followUps.map((f, i) => (
                    <Box key={i} xcss={cardStyle}>
                      <Stack space="space.075">
                        <Inline space="space.100" alignBlock="center" shouldWrap>
                          <Checkbox
                            isChecked={!!selected[i]}
                            isDisabled={!!f.key}
                            onChange={(e) => setSelected((s) => ({ ...s, [i]: !!valueOf(e) }))}
                            label={f.summary}
                          />
                          <Lozenge appearance={PRIO_APPEARANCE[f.priority]}>{f.priority}</Lozenge>
                          <Lozenge>{f.category}</Lozenge>
                          {f.key && <Badge appearance="added">{f.key}</Badge>}
                        </Inline>
                        <Text>{f.description}</Text>
                        <Sources ids={f.sources} />
                      </Stack>
                    </Box>
                  ))}
                  {!draft.followUps.length && <Text><Em>No follow-up actions proposed.</Em></Text>}
                </Stack>
              </Box>
            </TabPanel>

            <TabPanel>
              <Box paddingBlock="space.150">
                {draft.openQuestions.length
                  ? <Stack space="space.075">{draft.openQuestions.map((q, i) => <Text key={i}>❓ {q}</Text>)}</Stack>
                  : <Text><Em>No open questions.</Em></Text>}
              </Box>
            </TabPanel>
          </Tabs>

          <Box xcss={cardStyle}>
            <Stack space="space.150">
              <Heading size="xsmall">Publish</Heading>
              <Inline space="space.200" shouldWrap alignBlock="end">
                <Stack space="space.050">
                  <Label labelFor="pm-space">Confluence space</Label>
                  {spaces === null
                    ? <Spinner size="small" />
                    : (
                      <Select
                        inputId="pm-space"
                        options={spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }))}
                        value={spaces.filter((s) => s.id === spaceId).map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }))[0]}
                        onChange={(opt) => setSpaceId(opt && opt.value)}
                        placeholder="Choose a space"
                      />
                    )}
                </Stack>
                <Stack space="space.050">
                  <Label labelFor="pm-project">Project for follow-ups</Label>
                  <Textfield id="pm-project" width={120} value={projectKey} onChange={(e) => setProjectKey(valueOf(e))} />
                </Stack>
              </Inline>
              <Inline space="space.100" shouldWrap>
                <LoadingButton appearance="primary" isLoading={busy === 'publish'} isDisabled={!spaceId || editing} onClick={publish}>
                  {followUpIndexes.length ? `Publish page & create ${followUpIndexes.length} work item${followUpIndexes.length > 1 ? 's' : ''}` : 'Publish page'}
                </LoadingButton>
                <LoadingButton appearance="subtle" isLoading={busy === 'generate'} onClick={generate}>Regenerate</LoadingButton>
              </Inline>
            </Stack>
          </Box>
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
