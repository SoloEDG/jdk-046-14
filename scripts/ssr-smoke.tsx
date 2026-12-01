/* SSR 冒烟：把整个 App 渲染为静态标记，捕获组件渲染期错误（effect/动画不运行）。 */
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { App } from '../src/app/App';

try {
  const html = renderToStaticMarkup(createElement(App));
  const checks = ['远星邮航', '联程调度', '停港次序', '曙光港', '翡翠站', '余烬港', '推荐方案', '运输订单', '货舱', '航程回放'];
  const missing = checks.filter((c) => !html.includes(c));
  console.log(`SSR_OK htmlLength=${html.length}`);
  console.log(`checks=${checks.length - missing.length}/${checks.length}${missing.length ? ' missing=' + missing.join(',') : ''}`);
  // 联程面板的 8 条次序 id 应都在
  const ids = ['alpha-fastHeavy-stay', 'alpha-fastHeavy-detour', 'alpha-slowLight-stay', 'alpha-slowLight-detour',
    'beta-fastHeavy-stay', 'beta-fastHeavy-detour', 'beta-slowLight-stay', 'beta-slowLight-detour'];
  const missingIds = ids.filter((id) => !html.includes(id.replace(/^(alpha|beta)-/, '')));
  console.log(`connectRows=${8 - missingIds.length}/8${missingIds.length ? ' missing=' + missingIds.join(',') : ''}`);
  if (missing.length || missingIds.length) process.exit(2);
  console.log('SSR_SMOKE_DONE');
} catch (err) {
  console.error('SSR_FAIL', err);
  process.exit(1);
}
