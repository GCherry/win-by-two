import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { LlmConnectionTestResponse, LlmSettingsResponse, OllamaModelsResponse } from '@wb2/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createDb } from '../db/client.js';
import { assertSafeLlmBaseUrl, resolveActiveLlmRuntimeConfig, UnsafeLlmUrlError } from '../llm/index.js';
import { loadDotEnvIntoProcessEnv } from '../shared/env.js';

const tempDirs: string[] = [];

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-llm-settings-'));
  tempDirs.push(dir);
  return path.join(dir, 'wb2.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('assertSafeLlmBaseUrl SSRF policy', () => {
  it('allows https and http loopback (including IPv4 and bracketed IPv6)', () => {
    expect(assertSafeLlmBaseUrl('http://localhost:11434/', { label: 'Ollama' })).toBe(
      'http://localhost:11434',
    );
    expect(assertSafeLlmBaseUrl('http://127.0.0.1:11434/v1/', { label: 'Ollama' })).toBe(
      'http://127.0.0.1:11434/v1',
    );
    expect(assertSafeLlmBaseUrl('http://[::1]:11434/', { label: 'Ollama' })).toBe(
      'http://[::1]:11434',
    );
    expect(assertSafeLlmBaseUrl('https://llm.example.com/v1/', { label: 'OpenAI-compatible' })).toBe(
      'https://llm.example.com/v1',
    );
  });

  it('blocks credentials, non-http(s) schemes, link-local metadata, and public http', () => {
    expect(() =>
      assertSafeLlmBaseUrl('http://user:pass@localhost:11434', { label: 'Ollama' }),
    ).toThrow(UnsafeLlmUrlError);
    expect(() => assertSafeLlmBaseUrl('file:///etc/passwd', { label: 'Ollama' })).toThrow(
      UnsafeLlmUrlError,
    );
    expect(() =>
      assertSafeLlmBaseUrl('http://169.254.169.254/latest/meta-data', {
        label: 'Ollama',
        allowLanHttp: true,
      }),
    ).toThrow(UnsafeLlmUrlError);
    expect(() =>
      assertSafeLlmBaseUrl('http://public.example.com:8080/v1', {
        label: 'OpenAI-compatible',
        allowLanHttp: true,
      }),
    ).toThrow(UnsafeLlmUrlError);
    expect(() => assertSafeLlmBaseUrl('https://[::]/', { label: 'Ollama' })).toThrow(
      UnsafeLlmUrlError,
    );
    expect(() => assertSafeLlmBaseUrl('https://[::ffff:0.0.0.0]/', { label: 'Ollama' })).toThrow(
      UnsafeLlmUrlError,
    );
  });

  it('gates private LAN http URLs behind allowLanHttp (WB2_ALLOW_LAN_LLM_URLS)', () => {
    expect(() =>
      assertSafeLlmBaseUrl('http://192.168.1.40:11434', { label: 'Ollama', allowLanHttp: false }),
    ).toThrow(UnsafeLlmUrlError);
    expect(() =>
      assertSafeLlmBaseUrl('http://10.0.0.15:11434', { label: 'Ollama', allowLanHttp: false }),
    ).toThrow(UnsafeLlmUrlError);
    expect(() =>
      assertSafeLlmBaseUrl('http://homelab.local:11434', { label: 'Ollama', allowLanHttp: false }),
    ).toThrow(UnsafeLlmUrlError);

    expect(
      assertSafeLlmBaseUrl('http://192.168.1.40:11434/', { label: 'Ollama', allowLanHttp: true }),
    ).toBe('http://192.168.1.40:11434');
    expect(
      assertSafeLlmBaseUrl('http://10.0.0.15:11434', { label: 'Ollama', allowLanHttp: true }),
    ).toBe('http://10.0.0.15:11434');
    expect(
      assertSafeLlmBaseUrl('http://[fd00::10]:11434', { label: 'Ollama', allowLanHttp: true }),
    ).toBe('http://[fd00::10]:11434');
    expect(
      assertSafeLlmBaseUrl('http://homelab.local:11434', { label: 'Ollama', allowLanHttp: true }),
    ).toBe('http://homelab.local:11434');
  });
});

describe('LLM Settings API, .env precedence & zero secret leakage', () => {
  it('persists write-only SQLite keys, preserves omitted keys, never returns raw keys, and honors .env precedence', async () => {
    const dbPath = makeTempDbPath();
    const secretSqlKey = 'saved-test-key-000';
    const secretEnvKey = 'env-test-key-000';

    const handle1 = createDb(dbPath);
    const app1 = createApp({ dbHandle: handle1, env: {} });

    const initial = (await (await app1.request('/api/llm/settings')).json()) as LlmSettingsResponse;
    expect(initial.activeProvider).toBe('none');
    expect(initial.ready).toBe(false);

    const saveRes = await app1.request('/api/llm/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        activeProvider: 'openai',
        openai: { model: 'gpt-4o-mini', apiKey: secretSqlKey },
      }),
    });
    expect(saveRes.status).toBe(200);
    const saveText = await saveRes.text();
    expect(saveText).not.toContain(secretSqlKey);
    const saved = JSON.parse(saveText) as LlmSettingsResponse;
    expect(saved.activeProvider).toBe('openai');
    expect(saved.ready).toBe(true);
    expect(saved.openai.key).toEqual({
      provider: 'openai',
      configured: true,
      source: 'saved',
      hasEnvKey: false,
      hasSavedKey: true,
    });

    // Updating another provider must preserve the saved OpenAI key
    const partialRes = await app1.request('/api/llm/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ollama: { baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:7b' },
      }),
    });
    expect(partialRes.status).toBe(200);
    const partial = (await partialRes.json()) as LlmSettingsResponse;
    expect(partial.openai.key.hasSavedKey).toBe(true);
    expect(partial.ollama.model).toBe('qwen2.5:7b');

    handle1.close();

    // Reopen DB with OPENAI_API_KEY set in .env -> env takes precedence
    const handle2 = createDb(dbPath);
    const app2 = createApp({ dbHandle: handle2, env: { OPENAI_API_KEY: secretEnvKey } });
    const envRes = await app2.request('/api/llm/settings');
    const envText = await envRes.text();
    expect(envText).not.toContain(secretSqlKey);
    expect(envText).not.toContain(secretEnvKey);
    const envSettings = JSON.parse(envText) as LlmSettingsResponse;
    expect(envSettings.openai.key.source).toBe('env');
    expect(envSettings.openai.key.hasEnvKey).toBe(true);
    expect(envSettings.openai.key.hasSavedKey).toBe(true);

    const runtime = resolveActiveLlmRuntimeConfig(handle2.db, {
      env: { OPENAI_API_KEY: secretEnvKey },
    });
    expect(runtime.ok).toBe(true);
    if (runtime.ok) {
      expect(runtime.config.apiKey).toBe(secretEnvKey);
      expect(runtime.config.keySource).toBe('env');
    }

    // Clear saved SQLite key; .env key still active
    const clearRes = await app2.request('/api/llm/settings/api-key/openai', { method: 'DELETE' });
    expect(clearRes.status).toBe(200);
    const afterClear = (await clearRes.json()) as LlmSettingsResponse;
    expect(afterClear.openai.key.hasSavedKey).toBe(false);
    expect(afterClear.openai.key.source).toBe('env');

    // Reject LAN URL when WB2_ALLOW_LAN_LLM_URLS is unset
    const badLanRes = await app2.request('/api/llm/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ollama: { baseUrl: 'http://192.168.1.50:11434' } }),
    });
    expect(badLanRes.status).toBe(400);

    handle2.close();
  });

  it('discovers Ollama models and runs connection tests via injected fetchFn', async () => {
    const dbHandle = createDb(':memory:');
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'http://localhost:11434/api/tags') {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'llama3.2:latest', size: 2_000_000_000, details: { parameter_size: '3B' } },
              { name: 'qwen2.5:7b', size: 4_500_000_000, details: { parameter_size: '7B' } },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const app = createApp({ dbHandle, env: {}, fetchFn: fetchMock });

    const modelsRes = await app.request('/api/llm/ollama/models');
    expect(modelsRes.status).toBe(200);
    const models = (await modelsRes.json()) as OllamaModelsResponse;
    expect(models.reachable).toBe(true);
    expect(models.models.map((m) => m.name)).toEqual(['llama3.2:latest', 'qwen2.5:7b']);

    // Save Ollama selection & run test
    await app.request('/api/llm/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        activeProvider: 'ollama',
        ollama: { baseUrl: 'http://localhost:11434', model: 'qwen2.5:7b' },
      }),
    });

    const testRes = await app.request('/api/llm/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'ollama' }),
    });
    expect(testRes.status).toBe(200);
    const testBody = (await testRes.json()) as LlmConnectionTestResponse;
    expect(testBody.ok).toBe(true);
    expect(testBody.toolsHint).toBe('fallback-ready');

    // Reject SSRF URL query param on discovery
    const badDiscovery = await app.request(
      '/api/llm/ollama/models?baseUrl=http%3A%2F%2F169.254.169.254',
    );
    expect(badDiscovery.status).toBe(400);

    dbHandle.close();
  });

  it('loadDotEnvIntoProcessEnv loads .env at startup, preserves existing process.env, and no-ops when missing', () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-dotenv-empty-'));
    const envDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-dotenv-'));
    tempDirs.push(emptyDir, envDir);

    const prevA = process.env.WB2_TEST_DOTENV_A;
    const prevB = process.env.WB2_TEST_DOTENV_B;
    try {
      delete process.env.WB2_TEST_DOTENV_A;
      process.env.WB2_TEST_DOTENV_B = 'from-shell-bbb';

      // Missing .env is a clean no-op
      expect(() => loadDotEnvIntoProcessEnv(emptyDir)).not.toThrow();

      fs.writeFileSync(
        path.join(envDir, '.env'),
        'WB2_TEST_DOTENV_A=from-dotenv-aaa\nWB2_TEST_DOTENV_B=from-dotenv-override\n',
      );
      loadDotEnvIntoProcessEnv(envDir);

      expect(process.env.WB2_TEST_DOTENV_A).toBe('from-dotenv-aaa');
      expect(process.env.WB2_TEST_DOTENV_B).toBe('from-shell-bbb');
    } finally {
      if (prevA === undefined) {
        delete process.env.WB2_TEST_DOTENV_A;
      } else {
        process.env.WB2_TEST_DOTENV_A = prevA;
      }
      if (prevB === undefined) {
        delete process.env.WB2_TEST_DOTENV_B;
      } else {
        process.env.WB2_TEST_DOTENV_B = prevB;
      }
    }
  });
});
