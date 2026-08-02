import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { getDb } from './db';

type SourceBudgetDependencies = {
  pepper?: string;
  consume?: (
    sourceHash: string,
    scope: string,
    limit: number,
  ) => Promise<boolean>;
};

function trustedSource(request: Request): string {
  const platform = process.env.DEPLOYMENT_PLATFORM;
  let source: string | undefined;
  if (platform === 'cloudflare') {
    source = request.headers.get('cf-connecting-ip')?.trim().toLowerCase();
  } else if (platform === 'vercel') {
    source = request.headers
      .get('x-vercel-forwarded-for')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase();
  } else {
    throw new Error('部署平台未設定或不受支援');
  }
  if (!source) throw new Error('可信來源標頭缺失');
  if (isIP(source) === 0) throw new Error('可信來源標頭無效');
  return source;
}

export async function consumeSourceRateLimit(
  sourceHash: string,
  scope: string,
  limit: number,
): Promise<boolean> {
  const sql = getDb();
  const windowStart = new Date();
  windowStart.setUTCMinutes(0, 0, 0);
  const rows = await sql`
    INSERT INTO source_rate_limits (
      source_hash,
      scope,
      window_start,
      request_count
    )
    VALUES (${sourceHash}, ${scope}, ${windowStart.toISOString()}, 1)
    ON CONFLICT (source_hash, scope, window_start)
    DO UPDATE SET request_count = source_rate_limits.request_count + 1
    WHERE source_rate_limits.request_count < ${limit}
    RETURNING request_count
  `;
  return rows.length === 1;
}

export async function consumeWorkspaceCreationBudget(
  request: Request,
  dependencies: SourceBudgetDependencies = {},
): Promise<boolean> {
  const source = trustedSource(request);

  const pepper = dependencies.pepper ?? process.env.RATE_LIMIT_PEPPER;
  if (!pepper) throw new Error('RATE_LIMIT_PEPPER 未設定');

  const sourceHash = createHmac('sha256', pepper)
    .update(source)
    .digest('hex');
  const consume = dependencies.consume ?? consumeSourceRateLimit;
  return consume(sourceHash, 'workspace-create', 5);
}
