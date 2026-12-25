import type { Hono } from 'hono';
import type { GoogleSheetsExportResponse } from '@wb2/core/types';
import { getOrInitAppSettings } from '../db/settings.js';
import {
  buildExportWorkbook,
  ExportValidationError,
  getGoogleDriveExportStatus,
  GoogleDriveExportError,
  loadExportData,
  uploadWorkbookToGoogleSheets,
  validateExportWorkbookRequest,
} from '../export/index.js';
import { GOOGLE_DRIVE_SCOPES } from '../google/config.js';
import { buildGoogleAuthUrl, disconnectGoogleToken } from '../google/oauth.js';
import { readOptionalJsonObject } from '../shared/http-errors.js';
import type { AppRouteContext } from './context.js';
import { handleGoogleOAuthCallback } from './google-callback.js';

const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function registerExportRoutes(app: Hono, ctx: AppRouteContext): void {
  const { dbHandle, googleStateStore, resolveGoogleConfig, getNow } = ctx;

  app.get('/auth/google-drive/start', (c) => {
    const googleConfig = resolveGoogleConfig();
    if (!googleConfig) {
      return c.json(
        {
          error: 'Google OAuth credentials not configured (.env or client_secret.json)',
          code: 'missing_credentials',
        },
        503,
      );
    }

    // Never call revokePoisonedGoogleHealthTokenIfNeeded here: google-drive is strictly isolated from google-health.
    const returnPath = c.req.query('returnTo');
    const { url } = buildGoogleAuthUrl(googleConfig, googleStateStore, {
      source: 'google-drive',
      scopes: GOOGLE_DRIVE_SCOPES,
      redirectUri: googleConfig.driveRedirectUri ?? googleConfig.redirectUri,
      returnPath,
      nowMs: getNow().getTime(),
    });
    return c.redirect(url, 302);
  });

  app.get('/auth/google-drive/callback', (c) => handleGoogleOAuthCallback(c, ctx));

  app.post('/auth/google-drive/disconnect', async (c) => {
    const googleConfig = resolveGoogleConfig();
    await disconnectGoogleToken(dbHandle.db, googleConfig, {
      source: 'google-drive',
      fetchFn: ctx.fetchFn,
      now: getNow,
    });
    return c.json(getGoogleDriveExportStatus(dbHandle.db, googleConfig, getNow().getTime()));
  });

  app.get('/api/export/google-drive/status', (c) => {
    const googleConfig = resolveGoogleConfig();
    return c.json(getGoogleDriveExportStatus(dbHandle.db, googleConfig, getNow().getTime()));
  });

  app.post('/api/export/xlsx', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }

    try {
      const settings = getOrInitAppSettings(dbHandle.db);
      const validated = validateExportWorkbookRequest(
        bodyResult.data,
        settings.unitSystem,
        settings.timeRange,
      );
      const googleConfig = resolveGoogleConfig();
      const data = loadExportData(dbHandle.db, validated, {
        now: getNow(),
        googleOAuthConfigured: googleConfig !== null,
      });
      const built = await buildExportWorkbook(data);

      return new Response(new Uint8Array(built.buffer), {
        status: 200,
        headers: {
          'Content-Type': XLSX_CONTENT_TYPE,
          'Content-Disposition': `attachment; filename="${built.filename}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      if (err instanceof ExportValidationError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      throw err;
    }
  });

  app.post('/api/export/google-sheets', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }

    try {
      const settings = getOrInitAppSettings(dbHandle.db);
      const validated = validateExportWorkbookRequest(
        bodyResult.data,
        settings.unitSystem,
        settings.timeRange,
      );
      const googleConfig = resolveGoogleConfig();
      const data = loadExportData(dbHandle.db, validated, {
        now: getNow(),
        googleOAuthConfigured: googleConfig !== null,
      });
      const built = await buildExportWorkbook(data);
      const uploaded = await uploadWorkbookToGoogleSheets(
        dbHandle.db,
        googleConfig,
        { buffer: built.buffer, title: built.title },
        {
          fetchFn: ctx.fetchFn,
          now: getNow,
          sleep: ctx.sleep,
        },
      );

      const responseBody: GoogleSheetsExportResponse = {
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        webViewLink: uploaded.webViewLink,
        exportedAt: built.exportedAt,
        tabs: built.tabs,
        rangeLabel: built.rangeLabel,
      };
      return c.json(responseBody, 200);
    } catch (err) {
      if (err instanceof ExportValidationError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      if (err instanceof GoogleDriveExportError) {
        return c.json(
          {
            error: err.userMessage,
            code: err.code,
            requiresReconnect: err.requiresReconnect,
          },
          err.status,
        );
      }
      throw err;
    }
  });
}
