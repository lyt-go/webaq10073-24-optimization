// 东谷高程详图挂载器。
// 关键布局稳定性：<img> 在发起请求前就带上 PNG 的固有宽高属性，
// 配合 CSS width:100%; height:auto 保留与最终图片一致的图框，
// 慢图（如人为延迟 850ms）到达时只在预留框内绘制，不再推动页面，
// 从而把“打开 → 真正显示”期间的非近期输入 CLS 压到 0.005 以内。
//
// 生命周期：waiting → displayed（必须真正显示且有当前视口证据）
//                        → collapsed（用户在显示前收起，不算合格观察）
//                        → error

import { LayoutMonitor, CLS_LIMIT } from './desk-layout.js';

let seq = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function collectViewportEvidence(img) {
  const rect = img.getBoundingClientRect();
  const viewport = {
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
  };
  const box = {
    x: Math.round(rect.x * 100) / 100,
    y: Math.round(rect.y * 100) / 100,
    width: Math.round(rect.width * 100) / 100,
    height: Math.round(rect.height * 100) / 100,
  };
  const inViewport = box.width > 0 && box.height > 0 &&
    rect.bottom > 0 && rect.top < viewport.height &&
    rect.right > 0 && rect.left < viewport.width;
  const fullyInViewport = rect.top >= -0.5 && rect.left >= -0.5 &&
    rect.bottom <= viewport.height + 0.5 && rect.right <= viewport.width + 0.5;
  // “图片确实显示”：响应完成、解码出固有尺寸、预留图框有真实几何、元素仍在文档中。
  // 视口尺寸与图框坐标一并留证；是否恰好处于滚动视口内单独标记，不否定已发生的显示。
  const rendered = img.complete && img.naturalWidth > 0 && img.naturalHeight > 0 &&
    box.width > 0 && box.height > 0 && img.isConnected;
  const qualified = rendered;
  let urlPath = '';
  try {
    urlPath = new URL(img.currentSrc || img.src, window.location.href).pathname;
  } catch {
    urlPath = img.src;
  }
  return {
    qualified,
    rendered,
    inViewport,
    fullyInViewport,
    naturalWidth: img.naturalWidth || 0,
    naturalHeight: img.naturalHeight || 0,
    viewport,
    rect: box,
    scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
    urlPath,
    at: new Date().toISOString(),
  };
}

export function createChartController({ layout = new LayoutMonitor(), emit = () => {} } = {}) {
  const sessions = new Map();

  function patchState(session, state, message) {
    session.state = state;
    session.stateEl.dataset.chartState = state;
    session.stateEl.textContent = message;
    if (session.loadingEl) session.loadingEl.classList.toggle('is-hidden', state === 'displayed');
  }

  function snapshot(session) {
    return {
      key: session.key,
      section: session.section,
      label: session.label,
      urlPath: session.urlPath,
      width: session.width,
      height: session.height,
      state: session.state,
      openedAt: new Date(session.openedAtEpoch).toISOString(),
      displayedAt: session.displayedAt ?? null,
      evidence: session.evidence ?? null,
      layoutReview: layout.currentRound(session.roundKey),
    };
  }

  function mount(graphic, options) {
    const { section, name, chart, width, height } = options;
    seq += 1;
    const key = `chart-${Date.now().toString(36)}-${seq}`;
    const label = `${name}高程详图`;
    const round = layout.startRound(key);

    graphic.replaceChildren();

    const block = el('div', 'chart-block');
    block.dataset.chartKey = key;

    const frame = el('div', 'chart-frame');
    // 双保险：容器也声明固有比例，图片未到达时框尺寸已确定。
    frame.style.aspectRatio = `${width} / ${height}`;

    const img = document.createElement('img');
    img.className = 'chart-img';
    img.alt = `${name}高程详图`;
    img.width = width;
    img.height = height;
    img.style.aspectRatio = `${width} / ${height}`;
    img.decoding = 'async';
    img.loading = 'eager';
    img.dataset.chartKey = key;

    const loading = el('span', 'chart-loading', `${name}高程详图等待加载…`);
    frame.append(img, loading);

    const stateEl = el('p', 'chart-state', `${label}：图正在等待显示（慢图延迟时可先保存访问）`);
    stateEl.setAttribute('aria-live', 'polite');
    stateEl.dataset.chartState = 'waiting';

    block.append(frame, stateEl);
    graphic.append(block);

    let urlPath = chart;
    try { urlPath = new URL(chart, window.location.href).pathname; } catch { /* 相对地址 */ }

    const session = {
      key,
      section,
      name,
      label,
      urlPath,
      width,
      height,
      img,
      frame,
      loadingEl: loading,
      stateEl,
      roundKey: key,
      state: 'waiting',
      openedAt: performance.now(),
      openedAtEpoch: Date.now(),
      displayedAt: null,
      evidence: null,
      collapsed: false,
    };
    sessions.set(key, session);

    emit({ type: 'chart-open', ...snapshot(session), layoutReview: round });

    img.addEventListener('load', () => {
      // 用户已收起：图片可能仍在后台到达，但元素已脱离文档，不构成合格观察。
      if (session.collapsed || !img.isConnected) {
        layout.abandonRound(key, 'collapsed');
        return;
      }
      const evidence = collectViewportEvidence(img);
      session.evidence = evidence;
      session.displayedAt = new Date().toISOString();
      const review = layout.finishRound(key, { displayed: true });
      const viewNote = evidence.fullyInViewport
        ? `图框完整位于当前视口 ${evidence.viewport.width}×${evidence.viewport.height}`
        : evidence.inViewport
          ? `图框与当前视口 ${evidence.viewport.width}×${evidence.viewport.height} 相交`
          : `已按当前视口 ${evidence.viewport.width}×${evidence.viewport.height} 留证（可滚动回图查看）`;
      patchState(
        session,
        'displayed',
        `${label}已显示 · ${viewNote} · 布局复核${review.status === 'passed' ? '通过' : '未通过'} ${review.cls.toFixed(3)} 分`,
      );
      emit({ type: 'chart-displayed', ...snapshot(session), layoutReview: review });

      // 若显示瞬间图框不在滚动视口内（例如保存后已滚动到复核区），
      // 等记录人滚动回图、图真正进入当前视口时补充一次视口确认证据。
      if (!evidence.fullyInViewport) {
        const io = new IntersectionObserver(entries => {
          for (const entry of entries) {
            if (entry.isIntersecting && img.isConnected && !session.collapsed) {
              const fresh = collectViewportEvidence(img);
              fresh.viewportConfirmed = true;
              session.evidence = fresh;
              emit({ type: 'chart-evidence', key, section, label, evidence: fresh });
              io.disconnect();
            }
          }
        }, { threshold: 0.1 });
        io.observe(img);
        session.intersectionObserver = io;
      }
    });

    img.addEventListener('error', () => {
      const review = layout.finishRound(key, { displayed: false, reason: 'error' });
      patchState(session, 'error', `${label}暂时无法读取，可稍后重新打开`);
      emit({ type: 'chart-error', ...snapshot(session), layoutReview: review });
    });

    // 监听就绪后再发起请求。
    img.src = chart;

    return {
      key,
      snapshot: () => snapshot(session),
      collapse: () => collapse(session),
    };
  }

  function collapse(sessionOrHandle) {
    const session = typeof sessionOrHandle === 'string'
      ? sessions.get(sessionOrHandle)
      : sessions.get(sessionOrHandle?.key) ?? sessionOrHandle;
    if (!session || session.collapsed) return;
    session.collapsed = true;
    session.intersectionObserver?.disconnect?.();
    const alreadyDisplayed = session.state === 'displayed' && session.evidence?.qualified;
    if (!alreadyDisplayed) {
      const review = layout.abandonRound(session.roundKey, 'collapsed');
      patchState(session, 'collapsed', `${session.label}已收起：仅收到响应不计入合格观察`);
      emit({ type: 'chart-collapsed', ...snapshot(session), layoutReview: review });
    }
    sessions.delete(session.key);
  }

  return { mount, collapse, CLS_LIMIT };
}
