import { createHash, randomBytes } from 'node:crypto';
import { getDb } from './db';

export function createWorkspaceToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashWorkspaceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function readWorkspaceToken(request: Request): string {
  const token = request.headers.get('x-workspace-token');
  if (!token || token.length < 32) throw new Error('工作區驗證失敗');
  return token;
}

export async function insertWorkspace(workspaceHash: string): Promise<void> {
  const sql = getDb();
  await sql`
    INSERT INTO workspaces (workspace_hash)
    VALUES (${workspaceHash})
    ON CONFLICT (workspace_hash) DO NOTHING
  `;
}

export async function deleteWorkspace(workspaceHash: string): Promise<boolean> {
  const sql = getDb();
  const rows = await sql`
    DELETE FROM workspaces
    WHERE workspace_hash = ${workspaceHash}
    RETURNING workspace_hash
  `;
  return rows.length > 0;
}
