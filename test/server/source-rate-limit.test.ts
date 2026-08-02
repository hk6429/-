import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeWorkspaceCreationBudget } from '@/lib/server/source-rate-limit';

describe('workspace source rate limiting', () => {
  beforeEach(() => vi.stubEnv('DEPLOYMENT_PLATFORM', 'vercel'));
  afterEach(() => vi.unstubAllEnvs());

  it('fails closed when only an untrusted client forwarding header exists', async () => {
    const request = new Request('https://example.test/api/workspaces', {
      headers: { 'x-forwarded-for': '198.51.100.9' },
    });
    const consume = vi.fn();

    await expect(
      consumeWorkspaceCreationBudget(request, {
        pepper: 'unit-test-pepper',
        consume,
      }),
    ).rejects.toThrow('可信來源標頭缺失');
    expect(consume).not.toHaveBeenCalled();
  });

  it('fails closed when the rate-limit pepper is missing', async () => {
    const request = new Request('https://example.test/api/workspaces', {
      headers: { 'x-vercel-forwarded-for': '203.0.113.7' },
    });
    const consume = vi.fn();

    await expect(
      consumeWorkspaceCreationBudget(request, { pepper: '', consume }),
    ).rejects.toThrow('RATE_LIMIT_PEPPER 未設定');
    expect(consume).not.toHaveBeenCalled();
  });

  it('hashes only the first trusted Vercel source before consuming the budget', async () => {
    const trustedSource = '203.0.113.7';
    const untrustedSource = '198.51.100.9';
    const pepper = 'unit-test-pepper';
    const request = new Request('https://example.test/api/workspaces', {
      headers: {
        'x-vercel-forwarded-for': `${trustedSource}, 10.0.0.1`,
        'x-forwarded-for': untrustedSource,
      },
    });
    const consume = vi.fn().mockResolvedValue(true);

    await expect(
      consumeWorkspaceCreationBudget(request, { pepper, consume }),
    ).resolves.toBe(true);

    const expectedHash = createHmac('sha256', pepper)
      .update(trustedSource)
      .digest('hex');
    expect(consume).toHaveBeenCalledWith(expectedHash, 'workspace-create', 5);
    const serializedCalls = JSON.stringify(consume.mock.calls);
    expect(serializedCalls).not.toContain(trustedSource);
    expect(serializedCalls).not.toContain(untrustedSource);
    expect(serializedCalls).not.toContain(pepper);
  });

  it('trusts only the Cloudflare client header in Cloudflare mode', async () => {
    vi.stubEnv('DEPLOYMENT_PLATFORM', 'cloudflare');
    const trustedSource = '203.0.113.8';
    const pepper = 'unit-test-pepper';
    const consume = vi.fn().mockResolvedValue(true);
    const request = new Request('https://example.test/api/workspaces', {
      headers: {
        'cf-connecting-ip': trustedSource,
        'x-vercel-forwarded-for': '198.51.100.9',
      },
    });

    await consumeWorkspaceCreationBudget(request, { pepper, consume });

    const expectedHash = createHmac('sha256', pepper)
      .update(trustedSource)
      .digest('hex');
    expect(consume).toHaveBeenCalledWith(expectedHash, 'workspace-create', 5);
  });

  it.each([
    ['cloudflare', { 'x-vercel-forwarded-for': '203.0.113.7' }],
    ['vercel', { 'cf-connecting-ip': '203.0.113.7' }],
    ['unknown', { 'cf-connecting-ip': '203.0.113.7' }],
  ])('fails closed for cross-platform spoofing in %s mode', async (platform, headers) => {
    vi.stubEnv('DEPLOYMENT_PLATFORM', platform);
    const consume = vi.fn();
    await expect(
      consumeWorkspaceCreationBudget(
        new Request('https://example.test/api/workspaces', { headers }),
        { pepper: 'unit-test-pepper', consume },
      ),
    ).rejects.toThrow();
    expect(consume).not.toHaveBeenCalled();
  });

});
