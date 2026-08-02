import {
  createWorkspaceToken,
  deleteWorkspace,
  hashWorkspaceToken,
  insertWorkspace,
  readWorkspaceToken,
} from '@/lib/server/workspace';
import { consumeWorkspaceCreationBudget } from '@/lib/server/source-rate-limit';

type Dependencies = {
  consumeSourceBudget: (request: Request) => Promise<boolean>;
  insert: (workspaceHash: string) => Promise<void>;
};

export async function handleCreateWorkspace(
  request: Request,
  dependencies: Dependencies = {
    consumeSourceBudget: consumeWorkspaceCreationBudget,
    insert: insertWorkspace,
  },
): Promise<Response> {
  if (!(await dependencies.consumeSourceBudget(request))) {
    return Response.json(
      {
        error: {
          code: 'RATE_LIMITED',
          message: '工作區建立次數已達本小時上限',
        },
      },
      { status: 429, headers: { 'Retry-After': '3600' } },
    );
  }
  const token = createWorkspaceToken();
  await dependencies.insert(hashWorkspaceToken(token));
  return Response.json({ token }, { status: 201 });
}

export async function POST(request: Request): Promise<Response> {
  try {
    return await handleCreateWorkspace(request);
  } catch {
    return Response.json(
      {
        error: {
          code: 'WORKSPACE_CREATE_FAILED',
          message: '目前無法建立工作區',
        },
      },
      { status: 503 },
    );
  }
}

export async function handleDeleteWorkspace(
  request: Request,
  dependencies: { delete: typeof deleteWorkspace } = {
    delete: deleteWorkspace,
  },
): Promise<Response> {
  let workspaceHash: string;
  try {
    workspaceHash = hashWorkspaceToken(readWorkspaceToken(request));
  } catch {
    return Response.json(
      { error: { code: 'UNAUTHORIZED', message: '工作區驗證失敗' } },
      { status: 401 },
    );
  }
  try {
    await dependencies.delete(workspaceHash);
    return new Response(null, { status: 204 });
  } catch {
    return Response.json(
      {
        error: {
          code: 'WORKSPACE_DELETE_FAILED',
          message: '目前無法刪除工作區',
        },
      },
      { status: 503 },
    );
  }
}

export async function DELETE(request: Request): Promise<Response> {
  return handleDeleteWorkspace(request);
}
