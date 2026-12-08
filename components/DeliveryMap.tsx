'use client';

import { useMemo, useState } from 'react';
import { PALETTE } from '@/lib/constants';
import { avatarBg, classify, initials } from '@/lib/stats';
import type { JiraIssue } from '@/lib/types';

// One left-to-right delivery tree for every team:
//   All teams  →  Person  →  their active-sprint tasks.
// Colour = project (Micurato / CopyWorld / VisitorPlans, left stripe + tag).
// Status = Done / In progress / Not started (pill on the right).

type DeliveryState = 'done' | 'progress' | 'notstarted';

const STATE_ORDER: DeliveryState[] = ['progress', 'notstarted', 'done'];
const STATE_LABEL: Record<DeliveryState, string> = {
  done: 'Done',
  progress: 'In progress',
  notstarted: 'Not started',
};
const STATE_COLOR: Record<DeliveryState, string> = {
  done: '#00875A',
  progress: '#0052CC',
  notstarted: '#6B778C',
};

// Project colour coding. A ticket is matched on its Jira project name or key.
// Anything that matches no rule still shows up under its own project name with
// an automatic colour, so nothing is ever hidden or mislabelled.
interface ProjectDef {
  id: string;
  label: string;
  color: string;
  match: RegExp;
}
const PROJECTS: ProjectDef[] = [
  { id: 'micurato', label: 'Micurato', color: '#6554C0', match: /micurato/i },
  { id: 'copyworld', label: 'CopyWorld', color: '#E5780B', match: /copy\s*-?\s*world|^cw$/i },
  { id: 'visitorplans', label: 'VisitorPlans', color: '#0D9488', match: /visitor\s*-?\s*plans?|^vp$/i },
];
const FALLBACK_COLORS = ['#C9378F', '#8A6D00', '#2F6FED', '#B3261E', '#5B8C00'];

export interface DeliveryBoard {
  id: string;
  label: string;
  host: string;
  loading: boolean;
  error: string | null;
  issues: JiraIssue[];
}

interface ProjectInfo {
  id: string;
  label: string;
  color: string;
}

interface Task {
  key: string;
  summary: string;
  status: string;
  state: DeliveryState;
  blocked: boolean;
  points?: number;
  host: string;
  project: ProjectInfo;
}

interface Person {
  name: string;
  tasks: Task[];
  counts: Record<DeliveryState, number>;
  projects: ProjectInfo[];
}

// "Blocked" / "On hold" tickets are work that was started, so they count as
// In progress and carry a red flag. Cancelled tickets are not deliveries.
function toState(status: string): { state: DeliveryState; blocked: boolean } | null {
  const cat = classify(status);
  if (cat === 'cancelled') return null;
  if (cat === 'done') return { state: 'done', blocked: false };
  if (cat === 'todo') return { state: 'notstarted', blocked: false };
  return { state: 'progress', blocked: cat === 'blocked' };
}

function build(boards: DeliveryBoard[]) {
  const byName = new Map<string, Person>();
  const projects = new Map<string, ProjectInfo>();
  let cancelled = 0;

  function projectFor(boardId: string, issue: JiraIssue): ProjectInfo {
    const name = issue.fields?.project?.name || '';
    const key = issue.fields?.project?.key || '';
    let def = PROJECTS.find((p) => p.match.test(name) || p.match.test(key));
    if (!def && boardId === 'mic') def = PROJECTS[0];
    if (def) {
      const known = projects.get(def.id);
      if (known) return known;
      const info = { id: def.id, label: def.label, color: def.color };
      projects.set(def.id, info);
      return info;
    }
    const label = name || key || 'Other';
    const id = `other:${label.toLowerCase()}`;
    const known = projects.get(id);
    if (known) return known;
    const fallbackCount = Array.from(projects.keys()).filter((k) => k.startsWith('other:')).length;
    const info = { id, label, color: FALLBACK_COLORS[fallbackCount % FALLBACK_COLORS.length] };
    projects.set(id, info);
    return info;
  }

  for (const board of boards) {
    for (const issue of board.issues) {
      const f = issue.fields || {};
      const status = f.status?.name || 'Unknown';
      const mapped = toState(status);
      if (!mapped) {
        cancelled += 1;
        continue;
      }
      const name = f.assignee?.displayName || 'Unassigned';
      let person = byName.get(name);
      if (!person) {
        person = { name, tasks: [], counts: { done: 0, progress: 0, notstarted: 0 }, projects: [] };
        byName.set(name, person);
      }
      const project = projectFor(board.id, issue);
      person.tasks.push({
        key: issue.key,
        summary: f.summary || '(no summary)',
        status,
        state: mapped.state,
        blocked: mapped.blocked,
        points: f.storyPoints,
        host: board.host,
        project,
      });
      person.counts[mapped.state] += 1;
      if (!person.projects.includes(project)) person.projects.push(project);
    }
  }

  // Known projects first (in the order above), then any others alphabetically.
  const known = PROJECTS.map((p) => p.id);
  const projectList = Array.from(projects.values()).sort((a, b) => {
    const ia = known.indexOf(a.id);
    const ib = known.indexOf(b.id);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    return a.label.localeCompare(b.label);
  });
  const projectRank = new Map(projectList.map((p, i) => [p.id, i]));

  const people = Array.from(byName.values());
  for (const p of people) {
    p.tasks.sort(
      (a, b) =>
        (projectRank.get(a.project.id) ?? 0) - (projectRank.get(b.project.id) ?? 0) ||
        STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) ||
        a.key.localeCompare(b.key, undefined, { numeric: true }),
    );
    p.projects.sort((a, b) => (projectRank.get(a.id) ?? 0) - (projectRank.get(b.id) ?? 0));
  }
  people.sort((a, b) => {
    if (a.name === 'Unassigned') return 1;
    if (b.name === 'Unassigned') return -1;
    return a.name.localeCompare(b.name);
  });

  return { people, projectList, cancelled };
}

// ── layout ──────────────────────────────────────────────────────────────
const PAD = 16;
const ROOT_W = 220;
const PERSON_W = 260;
const TASK_W = 540;
const COL_GAP = 80;
const ROOT_H = 100;
const PERSON_H = 62;
const TASK_H = 44;
const ROW_GAP = 8;
const GROUP_GAP = 22;

interface PersonLayout {
  person: Person;
  y: number;
  collapsed: boolean;
  tasks: { task: Task; y: number }[];
}

function layoutTree(
  people: Person[],
  hiddenStates: Set<DeliveryState>,
  hiddenProjects: Set<string>,
  collapsed: Set<string>,
) {
  const filtering = hiddenStates.size > 0 || hiddenProjects.size > 0;
  const rows: PersonLayout[] = [];
  let y = PAD;

  for (const person of people) {
    const visible = person.tasks.filter((t) => !hiddenStates.has(t.state) && !hiddenProjects.has(t.project.id));
    if (filtering && visible.length === 0) continue;

    if (collapsed.has(person.name) || visible.length === 0) {
      rows.push({ person, y: y + PERSON_H / 2, collapsed: true, tasks: [] });
      y += PERSON_H + GROUP_GAP;
      continue;
    }

    const tasks = visible.map((task, i) => ({ task, y: y + i * (TASK_H + ROW_GAP) + TASK_H / 2 }));
    const centre = (tasks[0].y + tasks[tasks.length - 1].y) / 2;
    rows.push({ person, y: centre, collapsed: false, tasks });
    y += visible.length * (TASK_H + ROW_GAP) - ROW_GAP;
    // a lone task is shorter than its person node — keep neighbours clear
    y += GROUP_GAP + (visible.length === 1 ? (PERSON_H - TASK_H) / 2 : 0);
  }

  const height = Math.max(y - GROUP_GAP + PAD, ROOT_H + PAD * 2);
  const rootY = rows.length ? (rows[0].y + rows[rows.length - 1].y) / 2 : height / 2;
  return { rows, rootY, height };
}

function curve(x1: number, y1: number, x2: number, y2: number) {
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}

export default function DeliveryMap({ boards }: { boards: DeliveryBoard[] }) {
  const [hiddenStates, setHiddenStates] = useState<Set<DeliveryState>>(new Set());
  const [hiddenProjects, setHiddenProjects] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const { people, projectList, cancelled } = useMemo(() => build(boards), [boards]);

  const stateTotals = useMemo(() => {
    const t: Record<DeliveryState, number> = { done: 0, progress: 0, notstarted: 0 };
    for (const p of people) for (const s of STATE_ORDER) t[s] += p.counts[s];
    return t;
  }, [people]);
  const projectTotals = useMemo(() => {
    const t = new Map<string, number>();
    for (const p of people) for (const task of p.tasks) t.set(task.project.id, (t.get(task.project.id) ?? 0) + 1);
    return t;
  }, [people]);
  const total = stateTotals.done + stateTotals.progress + stateTotals.notstarted;
  const pct = total ? Math.round((stateTotals.done / total) * 100) : 0;

  const sprintNames = useMemo(() => {
    const names = new Set<string>();
    for (const b of boards) for (const i of b.issues) if (i.fields?.sprint?.name) names.add(i.fields.sprint.name);
    return Array.from(names);
  }, [boards]);

  const { rows, rootY, height } = useMemo(
    () => layoutTree(people, hiddenStates, hiddenProjects, collapsed),
    [people, hiddenStates, hiddenProjects, collapsed],
  );

  const loading = boards.some((b) => b.loading);
  const errors = boards.filter((b) => b.error);

  const personX = PAD + ROOT_W + COL_GAP;
  const taskX = personX + PERSON_W + COL_GAP;
  const width = taskX + TASK_W + PAD;

  function toggle<T>(set: Set<T>, value: T, apply: (next: Set<T>) => void) {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    apply(next);
  }

  return (
    <div className="dm-wrap">
      <div className="dm-toolbar">
        <div className="dm-group">
          <span className="dm-group-label">Project</span>
          {projectList.map((p) => (
            <button
              key={p.id}
              className={`dm-legend-chip${hiddenProjects.has(p.id) ? ' off' : ''}`}
              onClick={() => toggle(hiddenProjects, p.id, setHiddenProjects)}
              aria-pressed={!hiddenProjects.has(p.id)}
              title={hiddenProjects.has(p.id) ? `Show ${p.label}` : `Hide ${p.label}`}
            >
              <span className="dm-swatch" style={{ background: p.color }} />
              {p.label} <b>{projectTotals.get(p.id) ?? 0}</b>
            </button>
          ))}
        </div>

        <div className="dm-group">
          <span className="dm-group-label">Status</span>
          {STATE_ORDER.map((s) => (
            <button
              key={s}
              className={`dm-legend-chip${hiddenStates.has(s) ? ' off' : ''}`}
              onClick={() => toggle(hiddenStates, s, setHiddenStates)}
              aria-pressed={!hiddenStates.has(s)}
              title={hiddenStates.has(s) ? `Show ${STATE_LABEL[s]}` : `Hide ${STATE_LABEL[s]}`}
            >
              <span className="dm-dot" style={{ background: STATE_COLOR[s] }} />
              {STATE_LABEL[s]} <b>{stateTotals[s]}</b>
            </button>
          ))}
        </div>

        <div className="dm-actions">
          <button className="dm-link-btn" onClick={() => setCollapsed(new Set())}>
            Expand all
          </button>
          <button className="dm-link-btn" onClick={() => setCollapsed(new Set(people.map((p) => p.name)))}>
            Collapse all
          </button>
        </div>
      </div>

      {errors.map((b) => (
        <div key={b.id} className="error-banner">
          <h4>Could not load {b.label} data</h4>
          <p>{b.error}</p>
        </div>
      ))}

      {loading && total === 0 && (
        <div className="spinner-wrap">
          <div className="spinner" />
          <div className="spinner-label">Loading sprints…</div>
        </div>
      )}

      {!loading && total === 0 && errors.length === 0 && (
        <div className="empty-state" style={{ padding: 48 }}>
          No active sprint tasks to show.
        </div>
      )}

      {total > 0 && (
        <>
          <div className="dm-scroll">
            <div className="dm-canvas" style={{ width, height }}>
              <svg className="dm-links" width={width} height={height} aria-hidden="true">
                {rows.map((r) => (
                  <g key={r.person.name}>
                    <path d={curve(PAD + ROOT_W, rootY, personX, r.y)} className="dm-link dm-link-root" />
                    {r.tasks.map(({ task, y }) => (
                      <path
                        key={task.key}
                        d={curve(personX + PERSON_W, r.y, taskX, y)}
                        className="dm-link"
                        style={{ stroke: task.project.color }}
                      />
                    ))}
                  </g>
                ))}
              </svg>

              <div
                className="dm-node dm-root"
                style={{ left: PAD, top: rootY - ROOT_H / 2, width: ROOT_W, height: ROOT_H }}
                title={sprintNames.join('\n')}
              >
                <div className="dm-root-label">All teams</div>
                <div className="dm-root-sprint">
                  {boards.map((b) => b.label).join(' + ')} · {sprintNames.length} active sprint
                  {sprintNames.length === 1 ? '' : 's'}
                </div>
                <div className="dm-root-stat">
                  <b>{pct}%</b> delivered · {stateTotals.done}/{total}
                </div>
              </div>

              {rows.map((r) => {
                const p = r.person;
                const n = p.counts.done + p.counts.progress + p.counts.notstarted;
                return (
                  <button
                    key={p.name}
                    className="dm-node dm-person"
                    style={{ left: personX, top: r.y - PERSON_H / 2, width: PERSON_W, height: PERSON_H }}
                    onClick={() => toggle(collapsed, p.name, setCollapsed)}
                    aria-expanded={!r.collapsed}
                    title={r.collapsed ? 'Expand' : 'Collapse'}
                  >
                    <span className="dm-avatar" style={{ background: avatarBg(p.name, PALETTE) }}>
                      {initials(p.name)}
                    </span>
                    <span className="dm-person-body">
                      <span className="dm-person-name">
                        {p.name}
                        <span className="dm-person-projects">
                          {p.projects.map((pr) => (
                            <span key={pr.id} className="dm-swatch dm-swatch-sm" style={{ background: pr.color }} title={pr.label} />
                          ))}
                        </span>
                      </span>
                      <span className="dm-person-sub">
                        {p.counts.done}/{n} done
                        {p.counts.progress ? ` · ${p.counts.progress} in progress` : ''}
                      </span>
                      <span className="dm-bar">
                        {(['done', 'progress', 'notstarted'] as DeliveryState[]).map((s) =>
                          p.counts[s] ? (
                            <span key={s} style={{ width: `${(p.counts[s] / n) * 100}%`, background: STATE_COLOR[s] }} />
                          ) : null,
                        )}
                      </span>
                    </span>
                    <span className="dm-chev" aria-hidden="true">
                      {r.collapsed ? '▸' : '▾'}
                    </span>
                  </button>
                );
              })}

              {rows.flatMap((r) =>
                r.tasks.map(({ task, y }) => (
                  <a
                    key={task.key}
                    className={`dm-node dm-task dm-${task.state}`}
                    style={{
                      left: taskX,
                      top: y - TASK_H / 2,
                      width: TASK_W,
                      height: TASK_H,
                      borderLeftColor: task.project.color,
                    }}
                    href={`https://${task.host}/browse/${encodeURIComponent(task.key)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`${task.key} — ${task.summary}\n${task.project.label} · ${task.status}`}
                  >
                    <span className="dm-task-key" style={{ color: task.project.color }}>
                      {task.key}
                    </span>
                    <span className="dm-task-summary">{task.summary}</span>
                    {task.blocked && <span className="dm-flag">Blocked</span>}
                    {typeof task.points === 'number' && <span className="dm-sp">{task.points}</span>}
                    <span
                      className="dm-ptag"
                      style={{ color: task.project.color, background: `${task.project.color}1F` }}
                    >
                      {task.project.label}
                    </span>
                    <span
                      className="dm-pill"
                      style={{ color: STATE_COLOR[task.state], background: `${STATE_COLOR[task.state]}1A` }}
                    >
                      {STATE_LABEL[task.state]}
                    </span>
                  </a>
                )),
              )}
            </div>
          </div>
          <div className="dm-foot">
            Active sprints across all teams. Click a person to collapse their branch, click a task to open it in Jira.
            {cancelled > 0 ? ` ${cancelled} cancelled ticket${cancelled === 1 ? '' : 's'} not shown.` : ''}
          </div>
        </>
      )}
    </div>
  );
}
