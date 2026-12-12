// 东谷图册：布局位移（CLS）监测。
// 只统计非近期用户输入（hadRecentInput === false）的位移，
// 与 390 × 844 视口下验收口径一致：慢图从打开到真正显示，
// 累计非近期输入布局偏移不得超过 CLS_LIMIT（0.005 分）。

export const CLS_LIMIT = 0.005;

function roundSnapshot(round) {
  const nonRecent = round.entries.filter(entry => !entry.hadRecentInput);
  const cls = nonRecent.reduce((sum, entry) => sum + entry.value, 0);
  return {
    key: round.key,
    status: round.status,
    cls: Math.round(cls * 100000) / 100000,
    limit: CLS_LIMIT,
    entries: round.entries.length,
    nonRecentEntries: nonRecent.length,
  };
}

export class LayoutMonitor {
  constructor() {
    this.shifts = [];
    this.rounds = new Map();
    this.observer = null;
    if (typeof PerformanceObserver !== 'undefined' &&
        PerformanceObserver.supportedEntryTypes?.includes('layout-shift')) {
      this.observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          this.shifts.push(entry);
          for (const round of this.rounds.values()) {
            if (round.finished) continue;
            // startTime 与 performance.now() 共用同一时间原点。
            if (entry.startTime + 0.5 >= round.startedAt) {
              round.entries.push(entry);
            }
          }
        }
      });
      this.observer.observe({ type: 'layout-shift', buffered: true });
    }
  }

  // 开启一轮“打开详图 → 真正显示”的布局复核。
  startRound(key) {
    const round = {
      key,
      startedAt: performance.now(),
      entries: [],
      finished: false,
      status: 'waiting',
    };
    this.rounds.set(key, round);
    return roundSnapshot(round);
  }

  currentRound(key) {
    const round = this.rounds.get(key);
    return round ? roundSnapshot(round) : null;
  }

  // 图片真正显示后结算：displayed=true 才允许判定通过。
  finishRound(key, { displayed = true, reason = '' } = {}) {
    const round = this.rounds.get(key);
    if (!round) return null;
    const snapshot = roundSnapshot(round);
    round.finished = true;
    if (!displayed) {
      round.status = reason === 'collapsed' ? 'collapsed' : 'failed';
    } else {
      round.status = snapshot.cls <= CLS_LIMIT ? 'passed' : 'failed';
    }
    const result = roundSnapshot(round);
    result.reason = reason;
    return result;
  }

  // 放弃一轮（例如用户在图显示前收起），永远不能算作通过。
  abandonRound(key, reason = 'collapsed') {
    return this.finishRound(key, { displayed: false, reason });
  }

  // 某时刻以来的位移合计（保存测量时沿用旧字段 shiftScore 的口径）。
  sumSince(startedAt, { nonRecentOnly = false } = {}) {
    return this.shifts
      .filter(entry => entry.startTime + 0.5 >= startedAt)
      .filter(entry => !nonRecentOnly || !entry.hadRecentInput)
      .reduce((sum, entry) => sum + entry.value, 0);
  }
}

export function formatCls(value) {
  return Number(value).toFixed(3);
}

export function layoutReviewText(review) {
  if (!review) return '布局复核：未开始';
  const cls = formatCls(review.cls ?? 0);
  switch (review.status) {
    case 'waiting':
      return `布局复核：等待详图显示（当前非近期偏移 ${cls} / 阈值 ${CLS_LIMIT.toFixed(3)}）`;
    case 'passed':
      return `布局复核：通过（非近期偏移 ${cls} ≤ ${CLS_LIMIT.toFixed(3)}）`;
    case 'failed':
      return `布局复核：未通过（非近期偏移 ${cls} > ${CLS_LIMIT.toFixed(3)}）`;
    case 'collapsed':
      return '布局复核：已随收起终止，未产生合格观察';
    default:
      return `布局复核：${review.status}`;
  }
}
