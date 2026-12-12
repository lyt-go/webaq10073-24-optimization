// 访问测量面板：开始 / 保存一次访问。
// 与旧版的区别：
// 1. 保存时把东谷高程详图的等待 / 显示 / 收起状态与本轮布局复核一起落盘，
//    提前保存也会形成明确的「待核」凭据并指出图正在等待；
// 2. 早保存后图才迟到显示时，图事件回写到原凭据并定点刷新复核卡片；
// 3. 待核与有效结论在访问复核中分组、筛选、分别查回。

import { LayoutMonitor } from './desk-layout.js';
import {
  addVisit,
  buildVisitFromDraft,
  loadVisits,
  applyChartEvent,
  uid,
  shortId,
} from './desk-domain.js';
import { createReviewView } from './desk-review.js';

const storageKey = 'bundle-audit-desk:route-visits'; // 与领域层保持同一键

function readResources(startedAt) {
  return performance.getEntriesByType('resource')
    .filter(entry => entry.startTime >= startedAt)
    .map(entry => ({
      path: new URL(entry.name).pathname,
      kind: entry.initiatorType,
      startedAt: Math.round(entry.startTime - startedAt),
      elapsed: Math.round(entry.duration),
      bytes: entry.transferSize,
    }));
}

export function createMeasurementPanel({ layout } = {}) {
  const start = document.querySelector('#capture-start');
  const stop = document.querySelector('#capture-stop');
  const status = document.querySelector('#capture-status');
  const measurements = document.querySelector('#measurements');
  const review = document.querySelector('#review-result');
  const notice = document.querySelector('#review-notice');

  const monitor = layout ?? new LayoutMonitor();

  const reviewView = createReviewView({
    measurementsEl: measurements,
    resultEl: review,
    noticeEl: notice,
    onRepeat: begin,
  });

  let capture = null;

  function begin(previous = null) {
    if (capture) return;
    capture = {
      id: uid(),
      startedAt: performance.now(),
      viewport: `${window.innerWidth} × ${window.innerHeight}`,
      viewportSize: { width: window.innerWidth, height: window.innerHeight },
      views: [],
      charts: [],
      previous,
    };
    start.disabled = true;
    stop.disabled = false;
    const order = previous?.views?.map(view => `${view.section} ${view.view}`).join('、');
    status.textContent = previous
      ? `正在按凭据 ${shortId(previous.id)} 复跑。请按原次序查看：${order || '原测量没有成功打开的内容'}`
      : '已开始记录：打开沿线剖面与东谷高程详图；图等待期间也可以直接保存，保存后进入待核';
  }

  start.addEventListener('click', () => begin());

  stop.addEventListener('click', () => {
    if (!capture) return;
    const draft = capture;
    const resources = readResources(draft.startedAt);
    const shiftScore = monitor.sumSince(draft.startedAt);
    const nonRecentShiftScore = monitor.sumSince(draft.startedAt, { nonRecentOnly: true });
    const record = buildVisitFromDraft({
      ...draft,
      resources,
      shiftScore,
      nonRecentShiftScore,
    });
    try {
      addVisit(record);
    } catch {
      status.textContent = '访问未能保存，请释放本地存储空间后再试';
      return;
    }
    capture = null;
    start.disabled = false;
    stop.disabled = true;
    status.textContent = record.status === 'pending'
      ? `已保存待核访问 ${shortId(record.id)}：东谷高程详图仍在等待，复核区已标明等待状态；图显示取证后再复核`
      : `已保存有效结论 ${shortId(record.id)}：东谷高程详图已在当前视口显示并取证`;
    reviewView.refresh();
    reviewView.showDetail(record.id);
    // 不强制滚动到复核区：记录人若正在等图，页面位置应保持在详图附近，
    // 复核区就在同页下方，可自行滚动或由自动化定位核对。
  });

  // 图控制器事件入口（由 desk.js 注入到 ChartController 的 emit）。
  function handleChartEvent(event) {
    if (capture) {
      let chart = capture.charts.find(item => item.key === event.key);
      if (!chart) {
        chart = {};
        capture.charts.push(chart);
      }
      // 用事件快照覆盖该图的最新状态。
      for (const key of Object.keys(event)) {
        if (key === 'type') continue;
        chart[key] = event[key];
      }
      if (event.type === 'chart-displayed') {
        capture.views.push({ section: event.section, view: '高程详图' });
      }
      return;
    }

    // 没有进行中的捕获：若该图属于某笔已保存但仍在等待的凭据，
    // 把迟到的显示 / 收起事件回写，保持“最初凭据 + 后续观察”可区分。
    const bound = loadVisits().find(record =>
      Array.isArray(record.liveKeys) && record.liveKeys.includes(event.key));
    if (bound) applyChartEvent(bound.id, event);
  }

  // 暴露给 desk.js 的接线 API。
  return {
    recordView: view => {
      if (capture) capture.views.push(view);
    },
    handleChartEvent,
    begin,
    // 便于自动化复核读取当前面板状态（不依赖 DOM 文本）。
    getCapture: () => capture ? { ...capture } : null,
  };
}

// 保持旧引用可用（历史脚本可能直接读取键名）。
export { storageKey };
