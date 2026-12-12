// 访问复核视图：待核 / 有效结论分组与筛选、凭据卡片、复核明细、
// 材料充分性复核、另立实测与达标办理入口。
// 图迟到引发的状态更新走 patchCard 定点改文本，避免整表重建造成新的布局偏移。

import {
  STATUS,
  STATUS_LABEL,
  FILTERS,
  loadVisits,
  filterRecords,
  counts,
  getVisit,
  canCompliance,
  isQualified,
  resolveSufficient,
  createSeparateObservation,
  markComplied,
  shortId,
  subscribe,
} from './desk-domain.js';

const APPLICATION_TITLE = '东谷路段高程详图 · 访问材料复核申请';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function timeText(isoOrEpoch) {
  try {
    const date = typeof isoOrEpoch === 'number' ? new Date(isoOrEpoch) : new Date(isoOrEpoch);
    return date.toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return '';
  }
}

function primaryChart(record) {
  return (record.charts ?? []).find(c => c.section === '东谷') ?? record.charts?.[0] ?? null;
}

function chartLineText(record) {
  const chart = primaryChart(record);
  if (!chart) return '东谷高程详图：本次访问未打开';
  const vw = chart.evidence?.viewport?.width;
  const vh = chart.evidence?.viewport?.height;
  switch (chart.state) {
    case 'waiting':
      // 短文案，配合 CSS 预留两行高度，状态切换不引起卡片几何变化。
      return '东谷高程详图：图正在等待显示…';
    case 'displayed':
      return chart.evidence?.qualified
        ? `东谷高程详图：已显示 · 当前视口证据 ${vw ?? '?'}×${vh ?? '?'}`
        : '东谷高程详图：响应已到达，等待视口证据';
    case 'collapsed':
      return '东谷高程详图：已收起，不计合格观察';
    case 'error':
      return '东谷高程详图：暂时无法读取';
    default:
      return `东谷高程详图：状态 ${chart.state}`;
  }
}

function layoutLineText(record) {
  const review = primaryChart(record)?.layoutReview;
  const cls = Number(review?.cls ?? 0).toFixed(3);
  const limit = Number(review?.limit ?? 0.005).toFixed(3);
  switch (review?.status) {
    case 'waiting':
      return `布局复核等待中 · 非近期偏移 ${cls} / ${limit}`;
    case 'passed':
      return `布局复核通过 · 非近期偏移 ${cls} ≤ ${limit}`;
    case 'failed':
      return `布局复核未通过 · 非近期偏移 ${cls} > ${limit}`;
    case 'collapsed':
      return '布局复核已终止 · 收起不能视作通过';
    default:
      return `布局复核：${review ? review.status : '未发起'}`;
  }
}

// 卡片上的简短阻断原因（完整规则在 title 与明细区），保持单行稳定。
function cardReasonText(record) {
  if (record.compliance) return `达标办理：已办理（${timeText(record.compliance.at)}）`;
    if (record.status === STATUS.PENDING) {
    const chart = primaryChart(record);
    if (chart?.state === 'waiting') return '待核：图正在等待，不能达标办理';
    if (isQualified(record)) return '待核凭据已取证：复核结论后可办理';
    return '待核：原路段未显示，不能达标办理';
  }
  const rule = canCompliance(record);
  return rule.ok ? '达标办理：证据齐备，可以办理' : rule.reason;
}

export function createReviewView({ measurementsEl, resultEl, noticeEl, onRepeat }) {
  let filter = 'all';
  let selectedId = null;
  const cardRefs = new Map();

  function setNotice(message, isError = false) {
    if (!noticeEl) return;
    noticeEl.textContent = message;
    noticeEl.dataset.tone = isError ? 'error' : 'ok';
  }

  function updateToolbar() {
    const c = counts();
    document.querySelectorAll('[data-filter]').forEach(btn => {
      const id = btn.dataset.filter;
      btn.classList.toggle('is-active', id === filter);
      btn.setAttribute('aria-pressed', String(id === filter));
      const count = btn.querySelector('[data-count]');
      if (count) count.textContent = String(c[id] ?? 0);
    });
    const summary = document.querySelector('#review-summary');
    if (summary) {
      summary.textContent =
        `待核 ${c.pending} 笔 · 有效结论 ${c.qualified} 笔（含另立实测）· 已达标办理 ${c.complied} 笔`;
    }
  }

  function buildCard(record) {
    const card = el('article', 'visit-card');
    card.dataset.visitId = record.id;
    card.dataset.status = record.status;

    const head = el('header', 'visit-card-head');
    const badge = el('span', `visit-badge badge-${record.status}`, STATUS_LABEL[record.status] ?? record.status);
    badge.dataset.role = 'badge';
    const title = el('strong', 'visit-title');
    title.append(document.createTextNode('东谷访问凭据 '));
    const idNode = el('span', 'visit-id', shortId(record.id));
    idNode.dataset.role = 'id';
    title.append(idNode);
    const kind = el('span', 'visit-kind');
    kind.dataset.role = 'kind';
    if (record.kind === 'separate-observation' && record.sourceId) {
      kind.textContent = `另立自 ${shortId(record.sourceId)}`;
    } else if (record.credential?.statusAtSave === STATUS.PENDING && record.status === STATUS.VERIFIED) {
      kind.textContent = '原待核凭据已复核';
    }
    head.append(badge, title, kind);

    const meta = el('p', 'visit-meta');
    meta.dataset.role = 'meta';
    meta.textContent = `${record.viewport} · 保存于 ${timeText(record.savedAt)} · ${record.views.length} 次查看 · ${record.resources.length} 个资源`;

    const chartLine = el('p', 'visit-chart-line');
    chartLine.dataset.role = 'chart';
    chartLine.textContent = chartLineText(record);

    const layoutLine = el('p', 'visit-layout-line');
    layoutLine.dataset.role = 'layout';
    layoutLine.textContent = layoutLineText(record);

    const reason = el('p', 'visit-block-reason');
    reason.dataset.role = 'reason';
    reason.textContent = cardReasonText(record);
    reason.title = canCompliance(record).reason;

    const actions = el('div', 'visit-actions');
    const detailBtn = el('button', 'btn btn-detail', '查看请求明细');
    detailBtn.type = 'button';
    detailBtn.dataset.action = 'detail';

    const resolveBtn = el('button', 'btn btn-resolve', '复核为有效结论');
    resolveBtn.type = 'button';
    resolveBtn.dataset.action = 'resolve';

    const separateBtn = el('button', 'btn btn-separate', '另立一笔实测');
    separateBtn.type = 'button';
    separateBtn.dataset.action = 'separate';

    const complyBtn = el('button', 'btn btn-compliance', '达标办理');
    complyBtn.type = 'button';
    complyBtn.dataset.action = 'compliance';

    const repeatBtn = el('button', 'btn btn-repeat', '按此记录复跑');
    repeatBtn.type = 'button';
    repeatBtn.dataset.action = 'repeat';

    actions.append(detailBtn, resolveBtn, separateBtn, complyBtn, repeatBtn);
    card.append(head, meta, chartLine, layoutLine, reason, actions);

    const refs = { card, badge, kind, chartLine, layoutLine, reason, resolveBtn, separateBtn, complyBtn };
    cardRefs.set(record.id, refs);
    syncCardActions(record, refs);
    return card;
  }

  function syncCardActions(record, refs) {
    const qualified = canCompliance(record).ok ||
      (record.status === STATUS.VERIFIED || record.status === STATUS.SEPARATE);
    const hasEvidence = (record.charts ?? []).some(c => c.state === 'displayed' && c.evidence?.qualified);
    const isPending = record.status === STATUS.PENDING;

    refs.resolveBtn.disabled = !(isPending && hasEvidence);
    refs.resolveBtn.title = refs.resolveBtn.disabled
      ? '东谷高程详图尚未取得当前视口显示证据，不能复核为有效结论'
      : '原申请材料足够，将本笔待核凭据转为有效结论';

    refs.separateBtn.disabled = !(isPending && hasEvidence);
    refs.separateBtn.title = refs.separateBtn.disabled
      ? '需图片确实显示并有当前视口证据后才能另立实测'
      : '原申请仍保持待核，本次实测独立另立一笔';

    const rule = canCompliance(record);
    refs.complyBtn.disabled = !rule.ok;
    refs.complyBtn.textContent = record.compliance ? '已办理达标' : '达标办理';
    refs.complyBtn.title = rule.reason;
    refs.reason.textContent = cardReasonText(record);
    refs.reason.title = rule.reason;
    refs.reason.dataset.blocked = String(!rule.ok && !record.compliance);
  }

  function renderList() {
    cardRefs.clear();
    const records = filterRecords(loadVisits(), filter);
    measurementsEl.replaceChildren();
    if (!records.length) {
      measurementsEl.append(el('p', 'empty-hint',
        filter === 'pending' ? '还没有待核访问：开始记录并保存一次东谷复核即可在此查回。'
          : filter === 'qualified' ? '还没有有效结论：等东谷高程详图真正显示并取证后保存，或对待核凭据完成复核。'
            : '还没有保存的访问测量。'));
      return;
    }

    const groups = [
      { id: STATUS.PENDING, title: '待核访问', list: records.filter(r => r.status === STATUS.PENDING) },
      { id: 'qualified', title: '有效结论 / 另立实测', list: records.filter(r => r.status !== STATUS.PENDING) },
    ];
    for (const group of groups) {
      if (!group.list.length) continue;
      const section = el('section', 'visit-group');
      const heading = el('h3', 'visit-group-title', `${group.title}（${group.list.length}）`);
      heading.dataset.group = group.id;
      const wrap = el('div', 'visit-group-list');
      for (const record of group.list) wrap.append(buildCard(record));
      section.append(heading, wrap);
      measurementsEl.append(section);
    }
  }

  function evidenceList(record) {
    const list = el('ul', 'evidence-list');
    for (const chart of record.charts ?? []) {
      const item = el('li', 'evidence-item');
      const ev = chart.evidence;
      const review = chart.layoutReview ?? {};
      let line = `${chart.label} · 状态 ${chart.state}`;
      if (ev?.qualified) {
        line += ` · 原图 ${ev.naturalWidth}×${ev.naturalHeight} · 证据视口 ${ev.viewport.width}×${ev.viewport.height}` +
          ` · 图框 ${ev.rect.width}×${ev.rect.height} @(${ev.rect.x}, ${ev.rect.y})` +
          (ev.fullyInViewport ? ' · 完整位于当前视口' : ' · 与当前视口相交');
      } else if (chart.state === 'collapsed') {
        line += ' · 用户已收起，无合格证据';
      }
      line += ` · 布局复核 ${review.status ?? '未发起'}（非近期 ${Number(review.cls ?? 0).toFixed(3)} / 阈值 ${Number(review.limit ?? 0.005).toFixed(3)}）`;
      item.textContent = line;
      list.append(item);
    }
    if (!record.charts?.length) {
      list.append(el('li', 'evidence-item', '本次访问没有打开高程详图，缺少路段显示证据'));
    }
    return list;
  }

  function renderDetail(id) {
    const record = getVisit(id);
    resultEl.replaceChildren();
    if (!record) { selectedId = null; return; }
    selectedId = id;

    const head = el('div', 'detail-head');
    const h3 = el('h3', null, `访问复核明细 · ${shortId(record.id)}`);
    const badge = el('span', `visit-badge badge-${record.status}`, STATUS_LABEL[record.status]);
    head.append(h3, badge);
    resultEl.append(head);

    resultEl.append(el('p', 'detail-line',
      `申请：${record.application?.title ?? APPLICATION_TITLE}（${record.application?.id ?? 'DG-ATLAS-REVIEW'}）`));
    resultEl.append(el('p', 'detail-line',
      `凭据性质：${record.kind === 'separate-observation' ? '由待核访问另立的实测凭据' : '记录人保存的访问凭据'}` +
      ` · 保存时刻状态：${STATUS_LABEL[record.credential?.statusAtSave ?? record.status] ?? record.credential?.statusAtSave}` +
      ` · ${record.viewport} · ${timeText(record.savedAt)}`));

    const order = record.views.map(v => `${v.section} ${v.view}`).join('、');
    resultEl.append(el('p', 'detail-line', `成功查看顺序：${order || '没有成功打开的内容'}`));

    resultEl.append(el('h4', 'detail-subtitle', '图片显示与当前视口证据'));
    resultEl.append(evidenceList(record));

    const resourceEntries = record.resources ?? [];
    const resources = el('ul', 'resource-list');
    for (const entry of resourceEntries) {
      resources.append(el('li', null,
        `${entry.path}：${entry.bytes} 字节，${entry.startedAt} ms 发出，耗时 ${entry.elapsed} ms`));
    }
    resultEl.append(el('h4', 'detail-subtitle', '浏览器加载记录'));
    if (resourceEntries.length) {
      resultEl.append(resources);
    } else {
      resultEl.append(el('p', 'detail-line', '保存时没有已完成的资源请求明细（在途图片未计入）'));
    }
    if ((record.charts ?? []).some(c => c.state === 'waiting')) {
      resultEl.append(el('p', 'detail-line detail-waiting-note',
        '东谷高程详图请求仍在途、图正在等待显示；响应完成前本笔访问保持待核，本轮布局复核只能等待、不能视作通过。'));
    }
    resultEl.append(el('p', 'detail-line',
      `测量期位移合计：${Number(record.shiftScore ?? 0).toFixed(3)}；其中非近期输入偏移：${Number(record.nonRecentShiftScore ?? 0).toFixed(3)}`));

    // 复核结论区：把规则与两个出路讲清楚。
    const verdict = el('div', 'verdict-box');
    const rule = canCompliance(record);
    if (record.status === STATUS.PENDING && !isQualifiedNow(record)) {
      verdict.append(el('p', 'verdict-text verdict-pending',
        '复核意见：原申请仍保持待核。东谷高程详图尚未“确实显示 + 当前视口证据”，' +
        '访问复核不能说明材料足够继续；值班人不得用待核状态办理达标。' +
        '图迟到显示后，可在本页取得证据再复核，或由这次实测另立一笔。'));
    } else if (record.status === STATUS.PENDING && isQualifiedNow(record)) {
      verdict.append(el('p', 'verdict-text verdict-ready',
        '复核意见：东谷高程详图已确实显示，并有当前视口证据。请选择复核出路：' +
        '① 原申请获得足够材料继续，将本凭据转为「有效结论」后办理达标；' +
        '② 原申请仍保持待核，由本次实测「另立一笔」独立查回。'));
    } else if (record.status === STATUS.VERIFIED) {
      verdict.append(el('p', 'verdict-text verdict-ok',
        record.resolution?.outcome === 'sufficient'
          ? `复核意见：原申请已获得足够材料继续（有效结论）。${record.resolution.note ?? ''}`
          : '复核意见：该访问已具备图片显示与视口证据，为有效结论，可继续办理。'));
    } else if (record.status === STATUS.SEPARATE) {
      verdict.append(el('p', 'verdict-text verdict-ok',
        `复核意见：原申请 ${shortId(record.sourceId)} 仍保持待核；本次实测已另立一笔（${shortId(record.id)}），` +
        '该独立观察有合格显示证据，可作为达标办理依据。'));
    }
    if (record.compliance) {
      verdict.append(el('p', 'verdict-text verdict-complied',
        `达标办理回执：${record.compliance.actor} 于 ${timeText(record.compliance.at)} 办理完成。${record.compliance.note ?? ''}`));
    }
    resultEl.append(verdict);

    const actions = el('div', 'detail-actions');
    if (record.status === STATUS.PENDING && isQualifiedNow(record)) {
      const resolveBtn = el('button', 'btn btn-resolve', '复核：原申请材料足够，转为有效结论');
      resolveBtn.type = 'button';
      resolveBtn.dataset.detailAction = 'resolve';
      const separateBtn = el('button', 'btn btn-separate', '原申请仍待核，另立一笔实测');
      separateBtn.type = 'button';
      separateBtn.dataset.detailAction = 'separate';
      actions.append(resolveBtn, separateBtn);
    }
    const complyBtn = el('button', 'btn btn-compliance', record.compliance ? '已办理达标' : '达标办理');
    complyBtn.type = 'button';
    complyBtn.dataset.detailAction = 'compliance';
    complyBtn.disabled = !rule.ok;
    complyBtn.title = rule.reason;
    actions.append(complyBtn);
    resultEl.append(actions);
  }

  function isQualifiedNow(record) {
    return (record.charts ?? []).some(c => c.state === 'displayed' && c.evidence?.qualified);
  }

  function patchCard(id) {
    const record = getVisit(id);
    const refs = cardRefs.get(id);
    if (!record || !refs) return;
    refs.badge.textContent = STATUS_LABEL[record.status] ?? record.status;
    refs.badge.className = `visit-badge badge-${record.status}`;
    refs.chartLine.textContent = chartLineText(record);
    refs.layoutLine.textContent = layoutLineText(record);
    syncCardActions(record, refs);
  }

  function refresh({ keepSelection = true } = {}) {
    updateToolbar();
    renderList();
    if (keepSelection && selectedId && getVisit(selectedId)) {
      renderDetail(selectedId);
    } else {
      resultEl.replaceChildren();
      selectedId = null;
    }
  }

  function showDetail(id) {
    selectedId = id;
    renderDetail(id);
  }

  function handleAction(action, id) {
    try {
      if (action === 'detail') {
        showDetail(id);
        return;
      }
      if (action === 'repeat') {
        const record = getVisit(id);
        onRepeat?.(record);
        return;
      }
      if (action === 'resolve') {
        resolveSufficient(id);
        setNotice(`凭据 ${shortId(id)} 已复核为「有效结论」：原申请材料足够继续，现在可以达标办理`);
      } else if (action === 'separate') {
        const created = createSeparateObservation(id);
        setNotice(`已另立一笔实测凭据 ${shortId(created.id)}；原申请 ${shortId(id)} 仍保持待核`);
        filter = 'all';
        selectedId = created.id;
      } else if (action === 'compliance') {
        markComplied(id);
        setNotice(`访问 ${shortId(id)} 已完成达标办理并写入回执`);
      }
      refresh();
      if (action === 'separate') renderDetail(selectedId);
    } catch (error) {
      setNotice(error.message || '操作未完成', true);
    }
  }

  // 事件委托：卡片操作。
  measurementsEl.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button || !measurementsEl.contains(button)) return;
    const card = button.closest('.visit-card');
    const id = card?.dataset.visitId;
    if (!id) return;
    handleAction(button.dataset.action, id);
  });

  // 事件委托：明细内操作。
  resultEl.addEventListener('click', event => {
    const button = event.target.closest('button[data-detail-action]');
    if (!button) return;
    const id = selectedId;
    if (!id) return;
    handleAction(button.dataset.detailAction, id);
  });

  document.querySelectorAll('[data-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      filter = btn.dataset.filter;
      updateToolbar();
      renderList();
    });
  });

  // 领域层变更：图事件定点补丁；结构变更整表刷新。
  subscribe(change => {
    if (change.type === 'chart-event') {
      updateToolbar();
      patchCard(change.id);
      if (selectedId === change.id) renderDetail(change.id);
    } else {
      refresh();
    }
  });

  refresh({ keepSelection: false });

  return { refresh, showDetail, patchCard, setNotice };
}
