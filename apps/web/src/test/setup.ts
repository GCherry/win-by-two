import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';

export const DEFAULT_TEST_NOW_ISO = '2026-12-20T12:30:00.000Z';
export const DEFAULT_TEST_NOW_MS = Date.parse(DEFAULT_TEST_NOW_ISO);

beforeEach(() => {
  // Fake only Date so Testing Library waitFor and React/Query timers keep running normally.
  vi.useFakeTimers({
    toFake: ['Date'],
    now: new Date(DEFAULT_TEST_NOW_ISO),
  });
});

afterEach(() => {
  vi.useRealTimers();
});

if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub;
}

if (
  typeof HTMLDialogElement !== 'undefined' &&
  typeof HTMLDialogElement.prototype.showModal !== 'function'
) {
  HTMLDialogElement.prototype.showModal = function showModalPolyfill() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function closePolyfill(returnValue?: string) {
    if (returnValue !== undefined) {
      this.returnValue = returnValue;
    }
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}
