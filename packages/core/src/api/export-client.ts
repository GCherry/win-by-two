import type {
  ExportWorkbookRequest,
  ExportXlsxResult,
  GoogleDriveExportStatus,
  GoogleSheetsExportResponse,
} from '../types/index.js';
import {
  EXPORT_GOOGLE_SHEETS_PATH,
  EXPORT_XLSX_PATH,
  GOOGLE_DRIVE_DISCONNECT_PATH,
  GOOGLE_DRIVE_EXPORT_STATUS_PATH,
  XLSX_MIME_TYPE,
} from './paths.js';
import {
  extractApiErrorDetails,
  parseContentDispositionFilename,
  Wb2ApiError,
  type Wb2AbortSignal,
  type Wb2Fetch,
} from './transport.js';

export interface ExportClientMethods {
  getGoogleDriveExportStatus(options?: {
    signal?: Wb2AbortSignal;
  }): Promise<GoogleDriveExportStatus>;
  disconnectGoogleDrive(options?: { signal?: Wb2AbortSignal }): Promise<GoogleDriveExportStatus>;
  exportXlsx(
    input: ExportWorkbookRequest,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<ExportXlsxResult>;
  exportGoogleSheets(
    input: ExportWorkbookRequest,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<GoogleSheetsExportResponse>;
}

export function createExportClientMethods(deps: {
  baseUrl: string;
  getFetch: () => Wb2Fetch;
  requestJson: <T>(
    path: string,
    options?: {
      method?: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';
      body?: unknown;
      signal?: Wb2AbortSignal;
    },
  ) => Promise<T>;
}): ExportClientMethods {
  return {
    getGoogleDriveExportStatus(options) {
      return deps.requestJson<GoogleDriveExportStatus>(GOOGLE_DRIVE_EXPORT_STATUS_PATH, options);
    },
    disconnectGoogleDrive(options) {
      return deps.requestJson<GoogleDriveExportStatus>(GOOGLE_DRIVE_DISCONNECT_PATH, {
        method: 'POST',
        signal: options?.signal,
      });
    },
    async exportXlsx(input, options) {
      const fetchFn = deps.getFetch();
      const response = await fetchFn(`${deps.baseUrl}${EXPORT_XLSX_PATH}`, {
        method: 'POST',
        headers: {
          Accept: `${XLSX_MIME_TYPE}, application/json`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
        signal: options?.signal,
      });

      if (!response.ok) {
        const details = await extractApiErrorDetails(response);
        const message = details.message
          ? `WB2 API request failed (${response.status}) for ${EXPORT_XLSX_PATH}: ${details.message}`
          : undefined;
        throw new Wb2ApiError(response.status, EXPORT_XLSX_PATH, message, {
          code: details.code,
          requiresReconnect: details.requiresReconnect,
        });
      }

      if (typeof response.arrayBuffer !== 'function') {
        throw new Error('WB2 fetch implementation must provide response.arrayBuffer() for XLSX export');
      }

      const buffer = await response.arrayBuffer();
      const contentType = response.headers?.get('content-type') ?? XLSX_MIME_TYPE;
      const filename = parseContentDispositionFilename(
        response.headers?.get('content-disposition'),
        'wb2-export.xlsx',
      );
      return {
        bytes: new Uint8Array(buffer),
        filename,
        contentType,
      };
    },
    exportGoogleSheets(input, options) {
      return deps.requestJson<GoogleSheetsExportResponse>(EXPORT_GOOGLE_SHEETS_PATH, {
        method: 'POST',
        body: input,
        signal: options?.signal,
      });
    },
  };
}
