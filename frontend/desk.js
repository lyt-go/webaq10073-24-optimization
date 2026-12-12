import { createMeasurementPanel } from './desk-measurements.js';
import { createChartController } from './desk-charts.js';
import { LayoutMonitor } from './desk-layout.js';

const profile = document.querySelector('#profile');
const status = document.querySelector('#profile-status');

// 全页共享一个位移监测器：图控制器的每轮布局复核与保存时的位移合计同口径。
const layout = new LayoutMonitor();
const capture = createMeasurementPanel({ layout });
const charts = createChartController({
  layout,
  emit: event => capture.handleChartEvent(event),
});

document.querySelector('#open').addEventListener('click', async () => {
  status.textContent = '正在读取沿线剖面';
  try {
    const { renderProfile } = await import('./profile.js');
    renderProfile(profile, {
      recordView: capture.recordView,
      charts,
    });
    capture.recordView({ section: '沿线剖面', view: '路线列表' });
    status.textContent = '已打开沿线剖面：东谷高程详图已做尺寸预留，慢图到达不再推动页面';
  } catch {
    status.textContent = '沿线剖面暂时无法读取';
  }
});

// 供外部自动化 / 复核脚本读取页面内状态。
window.__dongguDesk = {
  layout,
  charts,
  capture,
};
