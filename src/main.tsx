import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isValidWidgetId } from './widgets/registry';
import './styles/globals.css';

const DesktopWidgetApp = lazy(() =>
  import('./widgets/DesktopWidgetApp').then((m) => ({ default: m.DesktopWidgetApp })),
);

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
  'number',
]);

// 屏蔽 WebView 默认网页右键菜单（仅保留文本输入框内的原生复制/粘贴右键菜单）。
window.addEventListener('contextmenu', (event) => {
  const target = event.target;
  if (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement &&
      TEXT_INPUT_TYPES.has((target.type || 'text').toLowerCase())) ||
    (target instanceof HTMLElement && target.isContentEditable)
  ) {
    return;
  }
  event.preventDefault();
});

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

const widgetParam = new URLSearchParams(window.location.search).get('widget');
const desktopWidgetId = isValidWidgetId(widgetParam) ? widgetParam : null;

createRoot(rootEl, {
  onUncaughtError: (error, errorInfo) => {
    console.error('[DeskDock:uncaught]', error, errorInfo.componentStack);
  },
  onCaughtError: (error, errorInfo) => {
    console.warn('[DeskDock:caught]', error, errorInfo.componentStack);
  },
  onRecoverableError: (error, errorInfo) => {
    console.warn('[DeskDock:recoverable]', error, errorInfo.componentStack);
  },
}).render(
  <StrictMode>
    <ErrorBoundary
      variant="root"
      label={desktopWidgetId ? `widget:${desktopWidgetId}` : 'DeskDock'}
    >
      {desktopWidgetId ? (
        <Suspense fallback={null}>
          <DesktopWidgetApp widgetId={desktopWidgetId} />
        </Suspense>
      ) : (
        <App />
      )}
    </ErrorBoundary>
  </StrictMode>,
);
