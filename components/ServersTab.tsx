'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Chart as ChartJS,
  ArcElement,
  BarElement,
  CategoryScale,
  LinearScale,
  Legend,
  Tooltip,
} from 'chart.js';
import { Doughnut, Bar } from 'react-chartjs-2';
import type { ServerEntry, ServerProvider, ServerStatus } from '@/lib/types';
import ServerCredentials from './ServerCredentials';

ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, Legend, Tooltip);

const donutOpts = {
  responsive: true,
  maintainAspectRatio: false,
  cutout: '60%',
  plugins: {
    legend: {
      position: 'right' as const,
      labels: { font: { size: 11 }, padding: 8, usePointStyle: true, pointStyleWidth: 8 },
    },
  },
};

const barOpts = {
  responsive: true,
  maintainAspectRatio: false,
  indexAxis: 'y' as const,
  plugins: { legend: { display: false } },
  scales: {
    x: { beginAtZero: true, ticks: { stepSize: 1, font: { size: 11 } }, grid: { color: '#F4F5F7' } },
    y: { ticks: { font: { size: 11 } }, grid: { display: false } },
  },
};

function parsePct(s?: string): number | null {
  if (!s) return null;
  const m = s.match(/\((\d+(?:\.\d+)?)%\)/);
  return m ? Math.min(100, Math.max(0, parseFloat(m[1]))) : null;
}

// e.g. "2.9Gi available / 7.8Gi" -> used% = (total - available) / total
function parseMemUsedPct(s?: string): number | null {
  if (!s) return null;
  const m = s.match(/([\d.]+)\s*[A-Za-z]*\s*available\s*\/\s*([\d.]+)/i);
  if (!m) return null;
  const available = parseFloat(m[1]);
  const total = parseFloat(m[2]);
  if (!total) return null;
  return Math.min(100, Math.max(0, ((total - available) / total) * 100));
}

function barColor(pct: number): string {
  if (pct >= 85) return '#DE350B';
  if (pct >= 60) return '#FF8B00';
  return '#00875A';
}

function timeAgo(iso?: string): string {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

function ResourceBar({ label, pct }: { label: string; pct: number }) {
  return (
    <div className="srv-resource-bar">
      <div className="srv-resource-bar-label">
        <span>{label}</span>
        <span>{Math.round(pct)}%</span>
      </div>
      <div className="srv-resource-bar-track">
        <div className="srv-resource-bar-fill" style={{ width: `${pct}%`, background: barColor(pct) }} />
      </div>
    </div>
  );
}

const COLUMNS: { status: ServerStatus; label: string; dot: string }[] = [
  { status: 'active', label: 'Active', dot: 'orange' },
  { status: 'flagged', label: 'Flagged — do not delete', dot: 'red' },
  { status: 'done', label: 'Decommissioned', dot: 'green' },
];

const STATUS_LABEL: Record<ServerStatus, string> = {
  active: 'Active',
  flagged: 'Flagged',
  done: 'Decommissioned',
};

const BADGE_CLASS: Record<ServerStatus, string> = {
  active: 'orange',
  flagged: 'red',
  done: 'green',
};

// Linode's mark is loaded from Simple Icons' public CDN (a well-known,
// version-pinned icon registry used widely for exactly this purpose —
// identifying a third-party service). IOFlood has no such registry entry,
// so that logo is a local asset at public/logos/ioflood.png instead.
const PROVIDER_INFO: Record<ServerProvider, { label: string; src: string }> = {
  linode: { label: 'Linode', src: 'https://cdn.jsdelivr.net/npm/simple-icons@13/icons/linode.svg' },
  ioflood: { label: 'IOFlood', src: '/logos/ioflood.png' },
};

function ProviderBadge({ provider }: { provider?: ServerProvider }) {
  if (!provider) return null;
  const info = PROVIDER_INFO[provider];
  return (
    <span className="srv-provider-badge" title={`Hosted on ${info.label}`}>
      <img src={info.src} alt={info.label} />
      {info.label}
    </span>
  );
}

function siteHref(w: string): string | null {
  const domain = w.trim().split(/\s+/)[0];
  if (!domain) return null;
  if (/^https?:\/\//i.test(domain)) return domain;
  return `https://${domain}`;
}

function linesToList(v: string): string[] {
  return v.split('\n').map((s) => s.trim()).filter(Boolean);
}

interface FormState {
  name: string;
  ip: string;
  hostname: string;
  os: string;
  status: ServerStatus;
  provider: ServerProvider | '';
  plan: string;
  region: string;
  websites: string;
  databases: string;
  desc: string;
  backup: string;
}

const emptyForm: FormState = {
  name: '', ip: '', hostname: '', os: '', status: 'active', provider: '',
  plan: '', region: '', websites: '', databases: '', desc: '', backup: '',
};

export default function ServersTab() {
  const [servers, setServers] = useState<ServerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<ServerEntry | null>(null);
  const [detailName, setDetailName] = useState('');
  const [detailProvider, setDetailProvider] = useState<ServerProvider | ''>('');
  const [detailStatus, setDetailStatus] = useState<ServerStatus>('active');
  const [detailWebsites, setDetailWebsites] = useState('');
  const [detailDatabases, setDetailDatabases] = useState('');
  const [detailNotes, setDetailNotes] = useState('');
  const [detailSaving, setDetailSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [view, setView] = useState<'board' | 'credentials'>('board');
  const [credSearch, setCredSearch] = useState('');
  const [expandedCredIds, setExpandedCredIds] = useState<Set<string>>(new Set());

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((m) => (m === msg ? null : m)), 2200);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/servers');
      if (!res.ok) throw new Error(`Failed to load (${res.status})`);
      const data = await res.json();
      setServers(data.servers || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load servers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await fetch('/api/linode/sync', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Sync failed');
      setServers(data.servers || []);
      const accountErrors: { label: string; error: string }[] = data.accountErrors || [];
      const addedNote = data.added ? `, ${data.added} new` : '';
      if (accountErrors.length) {
        showToast(
          `Synced ${data.matched}/${data.total}${addedNote} — ${accountErrors.map((a) => a.label).join(', ')} failed`,
        );
      } else {
        showToast(`Synced ${data.matched}/${data.total}${addedNote} from Linode`);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not sync with Linode');
    } finally {
      setSyncing(false);
    }
  }

  const counts = useMemo(() => {
    const c: Record<ServerStatus, number> = { active: 0, flagged: 0, done: 0 };
    servers.forEach((s) => {
      c[s.status] = (c[s.status] || 0) + 1;
    });
    return c;
  }, [servers]);

  const backupsSecured = useMemo(
    () => servers.filter((s) => s.backup && !/no backup/i.test(s.backup)).length,
    [servers],
  );

  const sorted = useMemo(
    () => [...servers].sort((a, b) => a.name.localeCompare(b.name)),
    [servers],
  );

  const regionEntries = useMemo(() => {
    const c: Record<string, number> = {};
    servers.forEach((s) => {
      const key = s.region || 'Unknown';
      c[key] = (c[key] || 0) + 1;
    });
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [servers]);

  const credFilteredServers = useMemo(() => {
    const q = credSearch.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.ip || '').toLowerCase().includes(q) ||
        (s.hostname || '').toLowerCase().includes(q),
    );
  }, [sorted, credSearch]);

  function toggleCredExpanded(id: string) {
    setExpandedCredIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openDetail(s: ServerEntry) {
    setDetail(s);
    setDetailName(s.name || '');
    setDetailProvider(s.provider || '');
    setDetailStatus(s.status);
    setDetailWebsites((s.websites || []).join('\n'));
    setDetailDatabases((s.databases || []).join('\n'));
    setDetailNotes(s.notes || '');
  }

  async function handleAdd() {
    if (!form.name.trim()) {
      showToast('Give it a name first');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          ip: form.ip.trim(),
          hostname: form.hostname.trim(),
          os: form.os.trim(),
          status: form.status,
          provider: form.provider || undefined,
          plan: form.plan.trim(),
          region: form.region.trim(),
          websites: linesToList(form.websites),
          databases: linesToList(form.databases),
          desc: form.desc.trim(),
          backup: form.backup.trim(),
        }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setServers((prev) => [...prev, data.server]);
      setForm(emptyForm);
      setShowAdd(false);
      showToast('Server added');
    } catch {
      showToast('Could not add — try again');
    } finally {
      setSaving(false);
    }
  }

  async function handleDetailSave() {
    if (!detail) return;
    if (!detailName.trim()) {
      showToast('Name cannot be empty');
      return;
    }
    setDetailSaving(true);
    try {
      const res = await fetch(`/api/servers/${detail.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: detailName.trim(),
          status: detailStatus,
          provider: detailProvider || '',
          websites: linesToList(detailWebsites),
          databases: linesToList(detailDatabases),
          notes: detailNotes,
        }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setServers((prev) => prev.map((s) => (s.id === detail.id ? data.server : s)));
      setDetail(null);
      showToast('Saved');
    } catch {
      showToast('Could not save — try again');
    } finally {
      setDetailSaving(false);
    }
  }

  async function handleDetailDelete() {
    if (!detail) return;
    if (!window.confirm(`Remove "${detail.name}" from the board?`)) return;
    try {
      const res = await fetch(`/api/servers/${detail.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setServers((prev) => prev.filter((s) => s.id !== detail.id));
      setDetail(null);
      showToast('Removed');
    } catch {
      showToast('Could not delete — try again');
    }
  }

  if (loading) {
    return (
      <div className="spinner-wrap" style={{ minHeight: '40vh' }}>
        <div className="spinner" />
        <div className="spinner-label">Loading servers…</div>
      </div>
    );
  }

  return (
    <div className="board active">
      {error && (
        <div className="error-banner">
          <h4>Could not load servers</h4>
          <p>{error}</p>
        </div>
      )}

      <div className="srv-toolbar">
        <h2>Server inventory</h2>
        <div className="srv-toolbar-actions">
          <button className="hbtn srv-sync-btn" onClick={handleSync} disabled={syncing}>
            {syncing ? 'Syncing…' : '⟳ Sync with Linode'}
          </button>
          <button className="hbtn srv-add-btn" onClick={() => setShowAdd(true)}>
            + Add server
          </button>
        </div>
      </div>

      <div className="srv-subtabs">
        <button className={`srv-subtab${view === 'board' ? ' active' : ''}`} onClick={() => setView('board')}>
          Board
        </button>
        <button
          className={`srv-subtab${view === 'credentials' ? ' active' : ''}`}
          onClick={() => setView('credentials')}
        >
          Credentials
        </button>
      </div>

      {view === 'board' && (
        <>
      <div className="kpi-strip srv-kpi-strip">
        <div className="kpi-card blue">
          <div className="kpi-value">{servers.length}</div>
          <div className="kpi-label">Servers tracked</div>
        </div>
        <div className="kpi-card orange">
          <div className="kpi-value">{counts.active}</div>
          <div className="kpi-label">Active, unreviewed</div>
        </div>
        <div className="kpi-card red">
          <div className="kpi-value">{counts.flagged}</div>
          <div className="kpi-label">Flagged active</div>
        </div>
        <div className="kpi-card green">
          <div className="kpi-value">{counts.done}</div>
          <div className="kpi-label">Decommissioned</div>
        </div>
        <div className="kpi-card purple">
          <div className="kpi-value">{backupsSecured}</div>
          <div className="kpi-label">Backups secured</div>
        </div>
      </div>

      {servers.length > 0 && (
        <div className="chart-grid">
          <div className="chart-card">
            <div className="chart-title">Pipeline Status</div>
            <div className="chart-wrap" style={{ height: 200 }}>
              <Doughnut
                data={{
                  labels: ['Active', 'Flagged', 'Decommissioned'],
                  datasets: [
                    {
                      data: [counts.active, counts.flagged, counts.done],
                      backgroundColor: ['#FF8B00', '#DE350B', '#00875A'],
                      borderWidth: 2,
                      borderColor: '#fff',
                    },
                  ],
                }}
                options={donutOpts}
              />
            </div>
          </div>
          <div className="chart-card">
            <div className="chart-title">Servers by Region</div>
            <div className="chart-wrap" style={{ height: 200 }}>
              <Bar
                data={{
                  labels: regionEntries.map(([r]) => r),
                  datasets: [
                    {
                      label: 'Servers',
                      data: regionEntries.map(([, v]) => v),
                      backgroundColor: '#0052CC',
                      borderRadius: 4,
                    },
                  ],
                }}
                options={barOpts}
              />
            </div>
          </div>
          <div className="chart-card">
            <div className="chart-title">Backup Coverage</div>
            <div className="chart-wrap" style={{ height: 200 }}>
              <Doughnut
                data={{
                  labels: ['Backed up', 'No backup on file'],
                  datasets: [
                    {
                      data: [backupsSecured, servers.length - backupsSecured],
                      backgroundColor: ['#6554C0', '#DFE1E6'],
                      borderWidth: 2,
                      borderColor: '#fff',
                    },
                  ],
                }}
                options={donutOpts}
              />
            </div>
          </div>
        </div>
      )}

      <div className="srv-board">
        {COLUMNS.map((col) => {
          const items = sorted.filter((s) => s.status === col.status);
          return (
            <div className="srv-col" key={col.status}>
              <div className="srv-col-head">
                <span className={`srv-col-dot ${col.dot}`} />
                <span className="srv-col-title">{col.label}</span>
                <span className="srv-col-count">{items.length}</span>
              </div>
              <div className="srv-col-cards">
                {items.length === 0 && <div className="srv-empty-col">Nothing here</div>}
                {items.map((s) => (
                  <div key={s.id} className={`srv-card st-${s.status}`} onClick={() => openDetail(s)}>
                    <div className="srv-card-top">
                      <div className="srv-card-name">{s.name || 'Unnamed'}</div>
                      <div className="srv-card-top-right">
                        <ProviderBadge provider={s.provider} />
                        <span className={`srv-badge ${BADGE_CLASS[s.status]}`}>{STATUS_LABEL[s.status]}</span>
                      </div>
                    </div>
                    <div className="srv-card-ip">{s.ip || '—'}</div>
                    <div className="srv-card-sub">
                      {s.region || '—'}
                      {s.lastBackup && <> · Backed up {s.lastBackup}</>}
                    </div>
                    {(s.cpuPct !== undefined || parseMemUsedPct(s.mem) !== null) && (
                      <div className="srv-resource-bars">
                        {s.cpuPct !== undefined && <ResourceBar label="CPU" pct={s.cpuPct} />}
                        {parseMemUsedPct(s.mem) !== null && (
                          <ResourceBar label="Memory" pct={parseMemUsedPct(s.mem)!} />
                        )}
                      </div>
                    )}
                    {s.status === 'flagged' && s.flagNote && (
                      <div className="srv-flag-note">⚠ {s.flagNote}</div>
                    )}
                    <div className="srv-card-footer">View details →</div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
        </>
      )}

      {view === 'credentials' && (
        <div className="srv-cred-overview">
          <input
            className="srv-cred-search"
            value={credSearch}
            onChange={(e) => setCredSearch(e.target.value)}
            placeholder="Search servers by name, IP, or hostname…"
          />
          {credFilteredServers.length === 0 && (
            <div className="srv-empty-col">No servers match your search</div>
          )}
          <div className="srv-cred-overview-list">
            {credFilteredServers.map((s) => {
              const expanded = expandedCredIds.has(s.id);
              return (
                <div className="srv-cred-overview-item" key={s.id}>
                  <button className="srv-cred-overview-head" onClick={() => toggleCredExpanded(s.id)}>
                    <span className={`srv-cred-overview-caret${expanded ? ' open' : ''}`}>&#9656;</span>
                    <span className="srv-cred-overview-name">{s.name || 'Unnamed'}</span>
                    <ProviderBadge provider={s.provider} />
                    <span className={`srv-badge ${BADGE_CLASS[s.status]}`}>{STATUS_LABEL[s.status]}</span>
                    <span className="srv-cred-overview-ip srv-mono-sub">{s.ip || '—'}</span>
                  </button>
                  {expanded && (
                    <div className="srv-cred-overview-body">
                      <ServerCredentials serverId={s.id} onToast={showToast} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {toastMsg && <div className="toast show">{toastMsg}</div>}

      {showAdd && (
        <div
          className="modal-bg"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAdd(false);
          }}
        >
          <div className="modal srv-modal-wide">
            <h2>Add a server</h2>
            <p>Log a new machine into the server inventory.</p>
            <div className="srv-field">
              <label>Name</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Analytics DB" />
            </div>
            <div className="srv-field-row">
              <div className="srv-field">
                <label>IP address</label>
                <input value={form.ip} onChange={(e) => setForm({ ...form, ip: e.target.value })} placeholder="0.0.0.0" />
              </div>
              <div className="srv-field">
                <label>Hostname</label>
                <input value={form.hostname} onChange={(e) => setForm({ ...form, hostname: e.target.value })} placeholder="optional" />
              </div>
            </div>
            <div className="srv-field-row">
              <div className="srv-field">
                <label>OS</label>
                <input value={form.os} onChange={(e) => setForm({ ...form, os: e.target.value })} placeholder="e.g. Ubuntu 24.04" />
              </div>
              <div className="srv-field">
                <label>Status</label>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ServerStatus })}>
                  <option value="active">Active</option>
                  <option value="flagged">Flagged</option>
                  <option value="done">Decommissioned</option>
                </select>
              </div>
              <div className="srv-field">
                <label>Hosting provider</label>
                <select
                  value={form.provider}
                  onChange={(e) => setForm({ ...form, provider: e.target.value as ServerProvider | '' })}
                >
                  <option value="">Unset</option>
                  <option value="linode">Linode</option>
                  <option value="ioflood">IOFlood</option>
                </select>
              </div>
            </div>
            <div className="srv-field-row">
              <div className="srv-field">
                <label>Linode plan</label>
                <input value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })} placeholder="e.g. Dedicated 8 GB" />
              </div>
              <div className="srv-field">
                <label>Region</label>
                <input value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} placeholder="e.g. US, Fremont, CA" />
              </div>
            </div>
            <div className="srv-field">
              <label>Websites hosted here</label>
              <textarea
                value={form.websites}
                onChange={(e) => setForm({ ...form, websites: e.target.value })}
                placeholder={'One per line, e.g.\ncopyworldinc.com'}
              />
            </div>
            <div className="srv-field">
              <label>Databases (SQL) on this server</label>
              <textarea
                value={form.databases}
                onChange={(e) => setForm({ ...form, databases: e.target.value })}
                placeholder={'One per line, e.g.\nMySQL — vtigercrm (410MB)'}
              />
            </div>
            <div className="srv-field">
              <label>What&apos;s on it</label>
              <textarea value={form.desc} onChange={(e) => setForm({ ...form, desc: e.target.value })} placeholder="Apps, sites, services found during investigation" />
            </div>
            <div className="srv-field">
              <label>Backup location / notes</label>
              <input value={form.backup} onChange={(e) => setForm({ ...form, backup: e.target.value })} placeholder="e.g. Google Drive link, or 'no backup needed'" />
            </div>
            <div className="modal-actions">
              <button className="btn-primary" disabled={saving} onClick={handleAdd}>
                {saving ? 'Adding…' : 'Add to board'}
              </button>
              <button className="btn-ghost" onClick={() => setShowAdd(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {detail && (
        <div
          className="modal-bg"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetail(null);
          }}
        >
          <div className="modal srv-modal-wide">
            <h2>{detail.name || 'Unnamed'}</h2>
            <ProviderBadge provider={detail.provider} />
            <p className="srv-mono-sub">
              {detail.ip || '—'}
              {detail.hostname ? ` · ${detail.hostname}` : ''}
              {detail.os ? ` · ${detail.os}` : ''}
            </p>

            {(detail.linodeLabel || detail.plan || detail.region || detail.lastBackup || detail.linodeStatus) && (
              <div className="srv-detail-section">
                <h4>Linode fleet info</h4>
                <p className="srv-detail-text">
                  {detail.linodeLabel && (
                    <>
                      Label: {detail.linodeLabel}
                      <br />
                    </>
                  )}
                  {detail.plan && (
                    <>
                      Plan: {detail.plan}
                      <br />
                    </>
                  )}
                  {detail.region && (
                    <>
                      Region: {detail.region}
                      <br />
                    </>
                  )}
                  {detail.lastBackup && (
                    <>
                      Last backup: {detail.lastBackup}
                      <br />
                    </>
                  )}
                  {detail.linodeStatus && <>Power status: {detail.linodeStatus}</>}
                </p>
                {detail.linodeSyncedAt && (
                  <p className="srv-detail-text" style={{ marginTop: 4, color: '#97A0AF' }}>
                    Synced with Linode {timeAgo(detail.linodeSyncedAt)}
                  </p>
                )}
              </div>
            )}

            {!!(detail.websites && detail.websites.length) && (
              <div className="srv-detail-section">
                <h4>Websites hosted here</h4>
                <div className="srv-chips srv-chips-list">
                  {detail.websites.map((w, i) => {
                    const href = siteHref(w);
                    return href ? (
                      <a key={i} className="srv-chip" href={href} target="_blank" rel="noopener noreferrer">
                        {w}
                      </a>
                    ) : (
                      <span key={i} className="srv-chip">{w}</span>
                    );
                  })}
                </div>
              </div>
            )}

            {!!(detail.databases && detail.databases.length) && (
              <div className="srv-detail-section">
                <h4>Databases (SQL) on this server</h4>
                <div className="srv-chips">
                  {detail.databases.map((d, i) => (
                    <span key={i} className="srv-chip db">🗄 {d}</span>
                  ))}
                </div>
              </div>
            )}

            {!!(detail.findings && detail.findings.length) && (
              <div className="srv-detail-section">
                <h4>What&apos;s on it</h4>
                <ul className="srv-findings">
                  {detail.findings.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </div>
            )}

            {detail.desc && (!detail.findings || !detail.findings.length) && (
              <div className="srv-detail-section">
                <h4>What&apos;s on it</h4>
                <p className="srv-detail-text">{detail.desc}</p>
              </div>
            )}

            {(detail.disk || detail.mem || detail.cpuPct !== undefined) && (
              <div className="srv-detail-section">
                <h4>Resources</h4>
                <p className="srv-detail-text">
                  {detail.cpuPct !== undefined && `CPU (live): ${detail.cpuPct}%`}
                  {detail.cpuPct !== undefined && detail.disk && ' · '}
                  {detail.disk && `Disk: ${detail.disk}`}
                  {(detail.cpuPct !== undefined || detail.disk) && detail.mem && ' · '}
                  {detail.mem && `Memory: ${detail.mem}`}
                </p>
                {(detail.cpuPct !== undefined || parsePct(detail.disk) !== null || parseMemUsedPct(detail.mem) !== null) && (
                  <div className="srv-resource-bars">
                    {detail.cpuPct !== undefined && <ResourceBar label="CPU" pct={detail.cpuPct} />}
                    {parsePct(detail.disk) !== null && <ResourceBar label="Disk" pct={parsePct(detail.disk)!} />}
                    {parseMemUsedPct(detail.mem) !== null && (
                      <ResourceBar label="Memory" pct={parseMemUsedPct(detail.mem)!} />
                    )}
                  </div>
                )}
              </div>
            )}

            {detail.backup && (
              <div className="srv-detail-section">
                <h4>Backup</h4>
                <p className="srv-detail-text" style={{ whiteSpace: 'pre-wrap' }}>{detail.backup}</p>
              </div>
            )}

            {detail.flagNote && <div className="srv-flag-note" style={{ marginBottom: 16 }}>⚠ {detail.flagNote}</div>}

            <ServerCredentials serverId={detail.id} onToast={showToast} />

            <div className="srv-field">
              <label>Name</label>
              <input value={detailName} onChange={(e) => setDetailName(e.target.value)} placeholder="Server name" />
            </div>
            <div className="srv-field">
              <label>Status</label>
              <select value={detailStatus} onChange={(e) => setDetailStatus(e.target.value as ServerStatus)}>
                <option value="active">Active</option>
                <option value="flagged">Flagged</option>
                <option value="done">Decommissioned</option>
              </select>
            </div>
            <div className="srv-field">
              <label>Hosting provider</label>
              <select
                value={detailProvider}
                onChange={(e) => setDetailProvider(e.target.value as ServerProvider | '')}
              >
                <option value="">Unset</option>
                <option value="linode">Linode</option>
                <option value="ioflood">IOFlood</option>
              </select>
            </div>
            <div className="srv-field">
              <label>Websites hosted here</label>
              <textarea value={detailWebsites} onChange={(e) => setDetailWebsites(e.target.value)} placeholder="One per line, e.g. copyworldinc.com" />
            </div>
            <div className="srv-field">
              <label>Databases (SQL) on this server</label>
              <textarea value={detailDatabases} onChange={(e) => setDetailDatabases(e.target.value)} placeholder="One per line, e.g. MySQL — vtigercrm (410MB)" />
            </div>
            <div className="srv-field">
              <label>Notes</label>
              <textarea value={detailNotes} onChange={(e) => setDetailNotes(e.target.value)} placeholder="Add a note..." />
            </div>
            <p className="srv-updated">
              Last updated{' '}
              {detail.updatedAt
                ? new Date(detail.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                : ''}
            </p>
            <div className="modal-actions">
              <button className="btn-primary" disabled={detailSaving} onClick={handleDetailSave}>
                {detailSaving ? 'Saving…' : 'Save changes'}
              </button>
              <button className="btn-ghost" onClick={() => setDetail(null)}>
                Close
              </button>
              <button className="btn-danger" onClick={handleDetailDelete}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
