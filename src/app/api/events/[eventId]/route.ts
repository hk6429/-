import { z } from 'zod';
import {
  deleteEvent,
  updateEvent,
  type EventMutationResult,
} from '@/lib/server/events';
import {
  hashWorkspaceToken,
  readWorkspaceToken,
} from '@/lib/server/workspace';
import {
  consumeWorkspaceEventBudget,
  eventBudgetRetryAfter,
} from '@/lib/server/event-rate-limit';

const eventIdSchema = z.uuid();
const updateSchema = z
  .object({
    status: z.enum([
      'contacted',
      'observing',
      'contact_again',
      'referred',
      'completed',
    ]),
    followUpAt: z.iso.date().nullable(),
    clientUpdatedAt: z.iso.datetime(),
  })
  .strict();

type Context = { params: Promise<{ eventId: string }> };

function readWorkspaceHash(request: Request): string | null {
  try {
    return hashWorkspaceToken(readWorkspaceToken(request));
  } catch {
    return null;
  }
}

function error(code: string, message: string, status: number): Response {
  return Response.json(
    { error: { code, message } },
    status === 429
      ? {
          status,
          headers: { 'Retry-After': String(eventBudgetRetryAfter()) },
        }
      : { status },
  );
}

export async function handleUpdateEvent(
  request: Request,
  context: Context,
  dependencies: {
    consumeBudget: typeof consumeWorkspaceEventBudget;
    update: (
      workspaceHash: string,
      eventId: string,
      input: z.output<typeof updateSchema>,
    ) => Promise<EventMutationResult>;
  } = {
    consumeBudget: consumeWorkspaceEventBudget,
    update: updateEvent,
  },
): Promise<Response> {
  const workspaceHash = readWorkspaceHash(request);
  if (!workspaceHash) return error('UNAUTHORIZED', '工作區驗證失敗', 401);

  try {
    if (!(await dependencies.consumeBudget(workspaceHash))) {
      return error('RATE_LIMITED', '同步操作次數已達本小時上限', 429);
    }
  } catch {
    return error('DATABASE_UNAVAILABLE', '同步服務暫時無法使用', 503);
  }

  let eventId: string;
  let input: z.output<typeof updateSchema>;
  try {
    eventId = eventIdSchema.parse((await context.params).eventId);
    input = updateSchema.parse(await request.json());
  } catch {
    return error('INVALID_EVENT', '追蹤資料格式不符', 422);
  }

  try {
    const result = await dependencies.update(workspaceHash, eventId, input);
    if (result.kind === 'not_found') {
      return error('NOT_FOUND', '找不到追蹤事件', 404);
    }
    if (result.kind === 'conflict') {
      return error('EVENT_CONFLICT', '狀態轉移或版本衝突', 409);
    }
    return Response.json(result.event);
  } catch {
    return error('DATABASE_UNAVAILABLE', '同步服務暫時無法使用', 503);
  }
}

export async function handleDeleteEvent(
  request: Request,
  context: Context,
  dependencies: {
    consumeBudget: typeof consumeWorkspaceEventBudget;
    delete: typeof deleteEvent;
  } = {
    consumeBudget: consumeWorkspaceEventBudget,
    delete: deleteEvent,
  },
): Promise<Response> {
  const workspaceHash = readWorkspaceHash(request);
  if (!workspaceHash) return error('UNAUTHORIZED', '工作區驗證失敗', 401);

  try {
    if (!(await dependencies.consumeBudget(workspaceHash))) {
      return error('RATE_LIMITED', '同步操作次數已達本小時上限', 429);
    }
  } catch {
    return error('DATABASE_UNAVAILABLE', '同步服務暫時無法使用', 503);
  }

  let eventId: string;
  try {
    eventId = eventIdSchema.parse((await context.params).eventId);
  } catch {
    return error('INVALID_EVENT_ID', '事件編號格式不符', 422);
  }

  try {
    await dependencies.delete(workspaceHash, eventId);
    return new Response(null, { status: 204 });
  } catch {
    return error('DATABASE_UNAVAILABLE', '同步服務暫時無法使用', 503);
  }
}

export async function PATCH(
  request: Request,
  context: Context,
): Promise<Response> {
  return handleUpdateEvent(request, context);
}

export async function DELETE(
  request: Request,
  context: Context,
): Promise<Response> {
  return handleDeleteEvent(request, context);
}
