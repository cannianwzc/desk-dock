import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  variant?: 'root' | 'module' | 'silent';
  resetKey?: string;
  label?: string;
  onError?: (error: Error, info: ErrorInfo) => void;
  onFallbackAction?: () => void;
  fallbackActionLabel?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.label ?? 'app'}]`, error, info.componentStack);
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    const variant = this.props.variant ?? 'module';
    if (variant === 'silent') {
      return null;
    }

    if (variant === 'root') {
      return (
        <div
          className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center"
          style={{ background: 'var(--surface-panel-solid)', color: 'var(--text-primary)' }}
        >
          <div
            className="flex h-11 w-11 items-center justify-center rounded-2xl"
            style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
          >
            <AlertTriangle className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold">DeskDock 遇到意外界面异常</p>
          <p
            className="max-w-xs text-xs leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            {error.message || '组件渲染异常，可尝试重新加载工作台。'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="fluent-pill inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-white"
            style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重新加载
          </button>
        </div>
      );
    }

    return (
      <div
        className="flex min-h-40 flex-1 flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed p-5 text-center"
        style={{ borderColor: 'var(--border-card)', background: 'var(--surface-subtle)' }}
      >
        <div
          className="flex h-10 w-10 items-center justify-center rounded-2xl"
          style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
        >
          <AlertTriangle className="h-4.5 w-4.5" />
        </div>
        <p className="text-[13px] font-semibold">
          {this.props.label ? `「${this.props.label}」暂时异常` : '当前模块暂时异常'}
        </p>
        <p className="max-w-xs text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          其他功能与侧边栏不受影响，可点击下方按钮重试。
        </p>
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={this.handleReset}
            className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-white"
            style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
          >
            <RotateCcw className="h-3 w-3" />
            重试
          </button>
          {this.props.onFallbackAction ? (
            <button
              type="button"
              onClick={this.props.onFallbackAction}
              className="fluent-pill cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium"
              style={{ background: 'var(--surface-card)', color: 'var(--text-primary)' }}
            >
              {this.props.fallbackActionLabel ?? '返回'}
            </button>
          ) : null}
        </div>
      </div>
    );
  }
}
