// 东谷图册 · 访问复核领域层。
// 统一管理“访问凭据”的保存、待核 / 有效结论分流、显示取证、
// 材料充分性复核、另立实测与达标办理规则。
// 存储键沿用旧版 bundle-audit-desk:route-visits，旧记录可只读归一化。

export const STORAGE_KEY = 'bundle-audit-desk:route-visits';
export const CLS_LIMIT = 0.005;

export const STATUS = {
  PENDING: 'pending',       // 待核：保存时详图尚未取得当前视口显示证据
  VERIFIED: 'verified',     // 有效结论：已取得合格显示证据并复核材料足够
  SEPARATE: 'separate',     // 另立一笔：原申请仍待核，本次实测独立成笔
};

export const STATUS_LABEL = {
  pending: '待核',
  verified: '有效结论',
  separate: '另立实测',
};

export const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'pending', label: '待核' },
  { id: 'qualified', label: '有效结论' },
];

export const APPLICATION = {
  id: 'DG-ATLAS-REVIEW',
  title: '东谷路段高程详图 · 访问材料复核申请',
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(change) {
  for (const fn of listeners) {
    try { fn(change); } catch { /* 单个订阅者失败不影响落盘 */ }
  }
}

export function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `dg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readRaw() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeAll(records) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}

// 把旧版测量记录归一化为新的访问凭据结构；不伪造显示证据。
export function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const views = Array.isArray(raw.views) ? raw.views : [];
  const chartViewed = views.some(v => v?.section === '东谷' && v?.view === '高程详图');
  const charts = Array.isArray(raw.charts) && raw.charts.length
    ? raw.charts
    : chartViewed
      ? [{
          key: 'legacy-donggu',
          section: '东谷',
          label: '东谷高程详图',
          state: 'displayed',
          evidence: null, // 旧记录没有当前视口证据，不能直接算合格
          layoutReview: { status: 'unknown', cls: Number(raw.shiftScore) || 0, limit: CLS_LIMIT },
        }]
      : [];
  const hasQualifiedEvidence = charts.some(c => c.state === 'displayed' && c.evidence?.qualified);
  const status = raw.status ?? (hasQualifiedEvidence ? STATUS.VERIFIED : STATUS.PENDING);
  return {
    schema: 2,
    id: raw.id || uid(),
    previousId: raw.previousId ?? null,
    sourceId: raw.sourceId ?? null,
    kind: raw.kind ?? (raw.sourceId ? 'separate-observation' : 'visit'),
    application: raw.application ?? { ...APPLICATION },
    viewport: raw.viewport ?? '未知视口',
    viewportSize: raw.viewportSize ?? null,
    createdAt: raw.createdAt ?? (raw.savedAt ? new Date(raw.savedAt).toISOString() : new Date().toISOString()),
    savedAt: raw.savedAt ?? Date.now(),
    startedAt: raw.startedAt ?? null,
    views,
    resources: Array.isArray(raw.resources) ? raw.resources : [],
    shiftScore: Number(raw.shiftScore) || 0,
    nonRecentShiftScore: Number(raw.nonRecentShiftScore) || 0,
    status,
    statusLabel: STATUS_LABEL[status] ?? status,
    credential: raw.credential ?? {
      statusAtSave: status,
      savedAt: raw.createdAt ?? new Date().toISOString(),
      note: '历史记录（无保存时凭据快照）',
    },
    charts,
    events: Array.isArray(raw.events) ? raw.events : [],
    resolution: raw.resolution ?? null,
    compliance: raw.compliance ?? null,
    liveKeys: Array.isArray(raw.liveKeys) ? raw.liveKeys : [],
  };
}

export function loadVisits() {
  return readRaw().map(normalizeRecord).filter(Boolean);
}

export function getVisit(id) {
  return loadVisits().find(record => record.id === id) ?? null;
}

function persist(records, change) {
  writeAll(records);
  emit(change ?? { type: 'change' });
}

export function addVisit(record) {
  const records = loadVisits();
  records.unshift(record);
  persist(records, { type: 'add', id: record.id });
  return record;
}

function mutateVisit(id, mutator, changeType = 'update') {
  const records = loadVisits();
  const index = records.findIndex(record => record.id === id);
  if (index === -1) return null;
  const draft = structuredCloneSafe(records[index]);
  const result = mutator(draft) ?? draft;
  records[index] = result;
  persist(records, { type: changeType, id });
  return result;
}

function structuredCloneSafe(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

export function addEvent(record, type, message) {
  record.events.push({ at: new Date().toISOString(), type, message });
  if (record.events.length > 40) record.events = record.events.slice(-40);
}

// 图生命周期事件回写到已保存的凭据（早保存后图才迟到显示的路径）。
export function applyChartEvent(recordId, event) {
  return mutateVisit(recordId, record => {
    const chart = record.charts.find(c => c.key === event.key);
    if (!chart) return record;
    if (event.type === 'chart-open') return record;
    if (event.type === 'chart-evidence') {
      // 滚动回图后取得的当前视口确认证据：只补充证据，不改变状态与结论。
      chart.evidence = event.evidence ?? chart.evidence;
      return record;
    }
    if (event.type === 'chart-displayed') {
      chart.state = 'displayed';
      chart.displayedAt = event.at;
      chart.evidence = event.evidence ?? chart.evidence;
      chart.layoutReview = event.layoutReview ?? chart.layoutReview;
      addEvent(record, 'chart-displayed',
        `东谷高程详图已在当前视口 ${event.evidence?.viewport?.width ?? '?'}×${event.evidence?.viewport?.height ?? '?'} 显示并取得证据`);
    } else if (event.type === 'chart-collapsed') {
      chart.state = 'collapsed';
      chart.layoutReview = event.layoutReview ?? { status: 'collapsed', cls: 0, limit: CLS_LIMIT };
      addEvent(record, 'chart-collapsed', '用户在详图显示前收起，仅收到响应不构成合格观察');
    } else if (event.type === 'chart-error') {
      chart.state = 'error';
      chart.layoutReview = event.layoutReview ?? { status: 'failed', cls: 0, limit: CLS_LIMIT };
      addEvent(record, 'chart-error', '东谷高程详图读取失败');
    }
    return record;
  }, 'chart-event');
}

// 合格观察判定：图确实显示、有当前视口证据、且证据标记合格。
export function qualifiedCharts(record) {
  return (record.charts ?? []).filter(c =>
    c.state === 'displayed' && c.evidence && c.evidence.qualified === true);
}

export function isQualified(record) {
  return qualifiedCharts(record).length > 0;
}

// 达标办理规则：原路段详图未显示前，待核状态一律不得办理达标。
export function canCompliance(record) {
  if (!record) return { ok: false, reason: '记录不存在' };
  if (record.compliance) return { ok: false, reason: '该访问已办理达标' };
  if (record.status === STATUS.PENDING) {
    const waiting = (record.charts ?? []).some(c => c.state === 'waiting');
    return {
      ok: false,
      reason: waiting
        ? '东谷高程详图仍在等待显示，待核不能作为达标办理依据'
        : '原路段高程详图尚未取得当前视口显示证据，待核不能达标办理',
    };
  }
  if (!isQualified(record)) {
    return { ok: false, reason: '尚无图片实际显示与当前视口证据，不能达标办理' };
  }
  return { ok: true, reason: '已取得东谷高程详图当前视口显示证据，可以达标办理' };
}

// 复核结论一：原申请材料足够，待核凭据转为有效结论。
export function resolveSufficient(recordId, note = '') {
  return mutateVisit(recordId, record => {
    if (!isQualified(record)) {
      throw new Error('图片尚未在当前视口实际显示并取证，不能判定材料足够');
    }
    record.status = STATUS.VERIFIED;
    record.resolution = {
      outcome: 'sufficient',
      at: new Date().toISOString(),
      note: note || '东谷高程详图已实际显示并有当前视口证据，原申请材料足够继续',
    };
    addEvent(record, 'resolve-sufficient', record.resolution.note);
    return record;
  }, 'resolve');
}

// 复核结论二：原申请仍保持待核，本次实测另立一笔（独立有效观察）。
export function createSeparateObservation(sourceId, patch = {}) {
  const source = getVisit(sourceId);
  if (!source) throw new Error('原访问凭据不存在，无法另立实测');
  if (!isQualified(source)) {
    throw new Error('本次实测尚未取得合格显示证据，不能另立有效观察');
  }
  const now = new Date().toISOString();
  const separate = normalizeRecord({
    id: uid(),
    schema: 2,
    sourceId: source.id,
    kind: 'separate-observation',
    application: source.application,
    viewport: source.viewport,
    viewportSize: source.viewportSize,
    createdAt: now,
    savedAt: Date.now(),
    views: patch.views ?? source.views,
    resources: patch.resources ?? source.resources,
    shiftScore: patch.shiftScore ?? source.shiftScore,
    nonRecentShiftScore: patch.nonRecentShiftScore ?? source.nonRecentShiftScore,
    status: STATUS.SEPARATE,
    statusLabel: STATUS_LABEL[STATUS.SEPARATE],
    credential: {
      statusAtSave: STATUS.SEPARATE,
      savedAt: now,
      note: `由原待核凭据 ${shortId(source.id)} 的本次实测另立`,
    },
    charts: (source.charts ?? []).map(c => ({ ...c, key: `${c.key}-sep-${uid().slice(0, 6)}` })),
    events: [{ at: now, type: 'separate', message: `原申请 ${shortId(source.id)} 仍保持待核，本次实测另立一笔` }],
    resolution: { outcome: 'separate', at: now, sourceId: source.id, note: '原申请仍待核，本次实测独立成笔' },
    liveKeys: [],
  });
  addVisit(separate);
  mutateVisit(sourceId, record => {
    record.resolution = {
      outcome: 'separate',
      at: now,
      separateId: separate.id,
      note: '原申请仍保持待核；本次实测已另立一笔',
    };
    addEvent(record, 'separate-created', `已另立实测凭据 ${shortId(separate.id)}`);
    return record;
  }, 'separate');
  return separate;
}

// 值班人达标办理：只有合格观察可以办理。
export function markComplied(recordId, actor = '值班人') {
  const record = getVisit(recordId);
  const rule = canCompliance(record);
  if (!rule.ok) throw new Error(rule.reason);
  return mutateVisit(recordId, current => {
    current.compliance = { at: new Date().toISOString(), actor, note: '依据已显示的东谷高程详图与当前视口证据办理达标' };
    addEvent(current, 'compliance', `${actor}已办理达标`);
    return current;
  }, 'compliance');
}

export function removeVisit(recordId) {
  const records = loadVisits().filter(record => record.id !== recordId);
  persist(records, { type: 'remove', id: recordId });
}

export function shortId(id) {
  return String(id || '').slice(0, 8);
}

export function filterRecords(records, filter) {
  if (filter === 'pending') return records.filter(r => r.status === STATUS.PENDING);
  if (filter === 'qualified') return records.filter(r => r.status === STATUS.VERIFIED || r.status === STATUS.SEPARATE);
  return records;
}

export function counts(records = loadVisits()) {
  return {
    all: records.length,
    pending: records.filter(r => r.status === STATUS.PENDING).length,
    qualified: records.filter(r => r.status === STATUS.VERIFIED || r.status === STATUS.SEPARATE).length,
    complied: records.filter(r => r.compliance).length,
  };
}

// 保存时构造一条新凭据。draft 来自记录面板的进行中捕获。
export function buildVisitFromDraft(draft) {
  const charts = (draft.charts ?? []).map(c => ({ ...c }));
  const qualified = charts.some(c => c.state === 'displayed' && c.evidence?.qualified);
  const stillWaiting = charts.some(c => c.state === 'waiting');
  const status = qualified && !stillWaiting ? STATUS.VERIFIED : STATUS.PENDING;
  const now = new Date().toISOString();
  return {
    schema: 2,
    id: draft.id,
    previousId: draft.previous?.id ?? null,
    sourceId: null,
    kind: 'visit',
    application: { ...APPLICATION },
    viewport: draft.viewport,
    viewportSize: draft.viewportSize ?? null,
    createdAt: now,
    savedAt: Date.now(),
    startedAt: draft.startedAt,
    views: draft.views ?? [],
    resources: draft.resources ?? [],
    shiftScore: draft.shiftScore ?? 0,
    nonRecentShiftScore: draft.nonRecentShiftScore ?? 0,
    status,
    statusLabel: STATUS_LABEL[status] ?? status,
    credential: {
      statusAtSave: status,
      savedAt: now,
      stillWaiting,
      note: status === STATUS.PENDING
        ? '保存时东谷高程详图尚未显示，凭据先入待核'
        : '保存时东谷高程详图已实际显示并取得当前视口证据',
    },
    charts,
    events: [{
      at: now,
      type: 'saved',
      message: status === STATUS.PENDING
        ? '访问已提前保存：东谷高程详图等待显示，状态为待核'
        : '访问已保存：东谷高程详图已显示，形成有效结论',
    }],
    resolution: null,
    compliance: null,
    // 保存时仍在等待的图，其后续事件回写到本凭据。
    liveKeys: charts.filter(c => c.state === 'waiting').map(c => c.key),
  };
}
