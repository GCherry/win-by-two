import type { ExportXlsxResult } from '@wb2/core/types';

export function triggerBrowserXlsxDownload(result: ExportXlsxResult): void {
  const bytesCopy = new Uint8Array(result.bytes.byteLength);
  bytesCopy.set(result.bytes);
  const blob = new Blob([bytesCopy], { type: result.contentType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = result.filename || 'wb2-export.xlsx';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Defer revocation slightly so slower browsers finish initiating the download stream.
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1_000);
}
