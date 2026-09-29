'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CredentialAuthMethod, CredentialEntry } from '@/lib/types';

type PublicCredential = Omit<CredentialEntry, 'secret'>;

const AUTH_LABEL: Record<CredentialAuthMethod, string> = {
  ssh_key: 'SSH key',
  password: 'Password',
  other: 'Other',
};

interface CredFormState {
  label: string;
  username: string;
  authMethod: CredentialAuthMethod;
  host: string;
  port: string;
  secret: string;
  notes: string;
}

const emptyCredForm: CredFormState = {
  label: '',
  username: '',
  authMethod: 'ssh_key',
  host: '',
  port: '22',
  secret: '',
  notes: '',
};

function credFormFrom(c: PublicCredential): CredFormState {
  return {
    label: c.label || '',
    username: c.username,
    authMethod: c.authMethod,
    host: c.host || '',
    port: c.port ? String(c.port) : '',
    secret: '', // left blank = keep the existing secret unchanged
    notes: c.notes || '',
  };
}

export default function ServerCredentials({
  serverId,
  onToast,
}: {
  serverId: string;
  onToast: (msg: string) => void;
}) {
  const [items, setItems] = useState<PublicCredential[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState<CredFormState>(emptyCredForm);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<CredFormState>(emptyCredForm);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealingId, setRevealingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/servers/${serverId}/credentials`);
      const data = await res.json().catch(() => ({}));
      setItems(data.credentials || []);
    } catch {
      onToast('Could not load server access');
    } finally {
      setLoading(false);
    }
  }, [serverId, onToast]);

  useEffect(() => {
    setRevealed({});
    setEditingId(null);
    setShowAdd(false);
    load();
  }, [load]);

  function startEdit(c: PublicCredential) {
    setEditingId(c.id);
    setEditForm(credFormFrom(c));
  }

  async function handleAdd() {
    if (!form.username.trim()) {
      onToast('Username is required');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/servers/${serverId}/credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: form.label.trim(),
          username: form.username.trim(),
          authMethod: form.authMethod,
          host: form.host.trim(),
          port: form.port ? Number(form.port) : undefined,
          secret: form.secret,
          notes: form.notes.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not add');
      setItems((prev) => [...prev, data.credential]);
      setForm(emptyCredForm);
      setShowAdd(false);
      onToast('Access entry added');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not add — try again');
    } finally {
      setSaving(false);
    }
  }

  async function handleEditSave(id: string) {
    if (!editForm.username.trim()) {
      onToast('Username is required');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/servers/${serverId}/credentials/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: editForm.label.trim(),
          username: editForm.username.trim(),
          authMethod: editForm.authMethod,
          host: editForm.host.trim(),
          port: editForm.port ? Number(editForm.port) : '',
          notes: editForm.notes.trim(),
          ...(editForm.secret ? { secret: editForm.secret } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not save');
      setItems((prev) => prev.map((c) => (c.id === id ? data.credential : c)));
      setRevealed((r) => {
        const { [id]: _drop, ...rest } = r;
        return rest;
      });
      setEditingId(null);
      onToast('Saved');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not save — try again');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Remove this access entry? This cannot be undone.')) return;
    try {
      const res = await fetch(`/api/servers/${serverId}/credentials/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setItems((prev) => prev.filter((c) => c.id !== id));
      onToast('Removed');
    } catch {
      onToast('Could not delete — try again');
    }
  }

  async function handleReveal(id: string) {
    if (revealed[id] !== undefined) {
      setRevealed((r) => {
        const { [id]: _drop, ...rest } = r;
        return rest;
      });
      return;
    }
    setRevealingId(id);
    try {
      const res = await fetch(`/api/servers/${serverId}/credentials/${id}/reveal`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not reveal secret');
      setRevealed((r) => ({ ...r, [id]: data.secret }));
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not reveal secret');
    } finally {
      setRevealingId(null);
    }
  }

  async function handleCopy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      onToast('Copied to clipboard');
    } catch {
      onToast('Could not copy — select and copy manually');
    }
  }

  return (
    <div className="srv-detail-section srv-cred-section">
      <h4>Server access</h4>

      {loading ? (
        <p className="srv-detail-text">Loading…</p>
      ) : (
        <>
          {items.length === 0 && <div className="srv-cred-empty">No access details logged yet.</div>}
          <div className="srv-cred-list">
            {items.map((c) =>
              editingId === c.id ? (
                <div className="srv-cred-card srv-cred-editing" key={c.id}>
                  <div className="srv-field-row">
                    <div className="srv-field">
                      <label>Label</label>
                      <input
                        value={editForm.label}
                        onChange={(e) => setEditForm({ ...editForm, label: e.target.value })}
                        placeholder="e.g. root (primary)"
                      />
                    </div>
                    <div className="srv-field">
                      <label>Username</label>
                      <input
                        value={editForm.username}
                        onChange={(e) => setEditForm({ ...editForm, username: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="srv-field-row">
                    <div className="srv-field">
                      <label>Auth method</label>
                      <select
                        value={editForm.authMethod}
                        onChange={(e) => setEditForm({ ...editForm, authMethod: e.target.value as CredentialAuthMethod })}
                      >
                        <option value="ssh_key">SSH key</option>
                        <option value="password">Password</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div className="srv-field">
                      <label>Host</label>
                      <input
                        value={editForm.host}
                        onChange={(e) => setEditForm({ ...editForm, host: e.target.value })}
                        placeholder="defaults to server IP"
                      />
                    </div>
                    <div className="srv-field">
                      <label>Port</label>
                      <input value={editForm.port} onChange={(e) => setEditForm({ ...editForm, port: e.target.value })} placeholder="22" />
                    </div>
                  </div>
                  <div className="srv-field">
                    <label>{c.hasSecret ? 'Replace secret (leave blank to keep current)' : 'Secret (password or private key)'}</label>
                    <textarea
                      value={editForm.secret}
                      onChange={(e) => setEditForm({ ...editForm, secret: e.target.value })}
                      placeholder={c.hasSecret ? '••••••••' : 'Optional — stored encrypted'}
                    />
                  </div>
                  <div className="srv-field">
                    <label>Notes</label>
                    <textarea
                      value={editForm.notes}
                      onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                      placeholder="e.g. rotate quarterly, ask ops before use"
                    />
                  </div>
                  <div className="modal-actions">
                    <button className="btn-primary" disabled={saving} onClick={() => handleEditSave(c.id)}>
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                    <button className="btn-ghost" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                    <button className="btn-danger" onClick={() => handleDelete(c.id)}>
                      Delete
                    </button>
                  </div>
                </div>
              ) : (
                <div className={`srv-cred-card auth-${c.authMethod}`} key={c.id}>
                  <div className="srv-cred-top">
                    <div>
                      <div className="srv-cred-label">{c.label || c.username}</div>
                      <div className="srv-cred-sub srv-mono-sub">
                        {c.username}@{c.host || '(server IP)'}
                        {c.port ? `:${c.port}` : ''}
                      </div>
                    </div>
                    <span className="srv-badge blue">{AUTH_LABEL[c.authMethod]}</span>
                  </div>
                  {c.notes && (
                    <p className="srv-detail-text" style={{ marginTop: 6 }}>
                      {c.notes}
                    </p>
                  )}
                  <div className={`srv-cred-secret-row${c.hasSecret ? '' : ' empty'}`}>
                    {c.hasSecret ? (
                      revealed[c.id] !== undefined ? (
                        <>
                          <code className="srv-cred-secret">{revealed[c.id]}</code>
                          <button className="btn-link" onClick={() => handleCopy(revealed[c.id])}>
                            Copy
                          </button>
                          <button className="btn-link" onClick={() => handleReveal(c.id)}>
                            Hide
                          </button>
                        </>
                      ) : (
                        <>
                          <code className="srv-cred-secret masked">••••••••••••</code>
                          <button className="btn-link" disabled={revealingId === c.id} onClick={() => handleReveal(c.id)}>
                            {revealingId === c.id ? 'Revealing…' : 'Reveal'}
                          </button>
                        </>
                      )
                    ) : (
                      <span>No secret stored — reference info only</span>
                    )}
                  </div>
                  <div className="srv-cred-actions">
                    <button className="btn-link" onClick={() => startEdit(c)}>
                      Edit
                    </button>
                    <button className="btn-link" onClick={() => handleDelete(c.id)}>
                      Delete
                    </button>
                  </div>
                </div>
              ),
            )}
          </div>
        </>
      )}

      {showAdd ? (
        <div className="srv-cred-card srv-cred-editing">
          <div className="srv-field-row">
            <div className="srv-field">
              <label>Label</label>
              <input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. root (primary)" />
            </div>
            <div className="srv-field">
              <label>Username</label>
              <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="e.g. root, deploy" />
            </div>
          </div>
          <div className="srv-field-row">
            <div className="srv-field">
              <label>Auth method</label>
              <select value={form.authMethod} onChange={(e) => setForm({ ...form, authMethod: e.target.value as CredentialAuthMethod })}>
                <option value="ssh_key">SSH key</option>
                <option value="password">Password</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div className="srv-field">
              <label>Host</label>
              <input value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} placeholder="defaults to server IP" />
            </div>
            <div className="srv-field">
              <label>Port</label>
              <input value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} placeholder="22" />
            </div>
          </div>
          <div className="srv-field">
            <label>Secret (password or private key)</label>
            <textarea
              value={form.secret}
              onChange={(e) => setForm({ ...form, secret: e.target.value })}
              placeholder="Optional — stored encrypted. Leave blank to log reference info only."
            />
          </div>
          <div className="srv-field">
            <label>Notes</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="e.g. rotate quarterly, ask ops before use"
            />
          </div>
          <div className="modal-actions">
            <button className="btn-primary" disabled={saving} onClick={handleAdd}>
              {saving ? 'Adding…' : 'Add access entry'}
            </button>
            <button
              className="btn-ghost"
              onClick={() => {
                setShowAdd(false);
                setForm(emptyCredForm);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button className="srv-cred-add-trigger" onClick={() => setShowAdd(true)}>
          + Add access entry
        </button>
      )}
    </div>
  );
}
