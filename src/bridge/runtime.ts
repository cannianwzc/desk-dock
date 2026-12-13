import { invoke, type InvokeArgs } from '@tauri-apps/api/core';

/**
 * 判断当前是否运行在 Tauri 桌面宿主环境中。
 * 浏览器独立预览（npm run dev）下会返回 false，桥接层可平滑降级。
 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export interface StructuredIpcError {
  code: string;
  message: string;
  retryable?: boolean;
}

export class BridgeError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, retryable = false, cause?: unknown) {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
    this.retryable = retryable;
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

function isStructuredIpcError(value: unknown): value is StructuredIpcError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    typeof (value as Record<string, unknown>).code === 'string' &&
    'message' in value &&
    typeof (value as Record<string, unknown>).message === 'string'
  );
}

/**
 * Normalizes Tauri IPC rejections (`{ code, message, retryable }`, plain `string`, or `Error`)
 * into a strongly-typed `BridgeError` instance so callers never lose backend error details.
 */
export function toBridgeError(err: unknown, fallbackMessage = '操作失败，请重试'): BridgeError {
  if (err instanceof BridgeError) {
    return err;
  }
  if (isStructuredIpcError(err)) {
    return new BridgeError(err.code, err.message, Boolean(err.retryable), err);
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return new BridgeError('IPC_ERROR', err.trim(), false, err);
  }
  if (err instanceof Error) {
    return new BridgeError('JS_ERROR', err.message || fallbackMessage, false, err);
  }
  return new BridgeError('UNKNOWN_ERROR', fallbackMessage, false, err);
}

export async function invokeBridge<T>(command: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw toBridgeError(err);
  }
}
