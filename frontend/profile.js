// 沿线剖面列表与各路段概要。
// 高程详图的挂载、尺寸预留与等待 / 显示 / 收起状态由 desk-charts.js 负责，
// 本模块只负责路段导航与概要渲染。

const sections = [
  { name: '北坡', start: 116, finish: 238, load: () => import('./desk-segments/north.js') },
  { name: '山脊', start: 238, finish: 351, load: () => import('./desk-segments/ridge.js') },
  { name: '东谷', start: 351, finish: 127, load: () => import('./desk-segments/valley.js') },
];

function textElement(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function action(text, run) {
  const button = textElement('button', text);
  button.type = 'button';
  button.addEventListener('click', run);
  return button;
}

export function renderProfile(container, hooks = {}) {
  const { recordView = () => {}, charts } = hooks;
  const list = document.createElement('ol');
  list.className = 'profile-list';
  const detail = document.createElement('div');
  detail.className = 'profile-detail';
  detail.setAttribute('aria-live', 'polite');

  for (const section of sections) {
    const row = textElement('li', `${section.name}：${section.start} 至 ${section.finish} 米 `);
    row.className = 'profile-row';
    row.append(action(`查看${section.name}`, async () => {
      detail.replaceChildren(textElement('p', `正在读取${section.name}`));
      try {
        const { description, chart, width, height } = await section.load();
        const heading = textElement('h3', section.name);
        const summary = textElement('p', description);
        const graphic = document.createElement('div');
        graphic.className = 'chart-graphic';
        let chartHandle = null;

        const showChart = action('打开高程详图', () => {
          if (!charts) return;
          chartHandle = charts.mount(graphic, {
            section: section.name,
            name: section.name,
            chart,
            width: width || 736,
            height: height || 280,
          });
        });

        const closeChart = action('收起高程详图', () => {
          // 先通知控制器（用于判定“收起不算合格观察”），再清空图区。
          chartHandle?.collapse();
          chartHandle = null;
          graphic.replaceChildren();
        });

        detail.replaceChildren(heading, summary, showChart, closeChart, graphic);
        recordView({ section: section.name, view: '路段概要' });
      } catch {
        detail.replaceChildren(textElement('p', `${section.name}暂时无法读取`));
      }
    }));
    list.append(row);
  }
  container.replaceChildren(list, detail);
}
