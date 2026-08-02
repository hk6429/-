import { z } from 'zod';
import {
  createEvent,
  listEvents,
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

const cloudEventSchema = z
  .object({
    eventId: z.uuid(),
    category: z.enum([
      'learning',
      'behavior',
      'attendance',
      'peer',
      'other',
    ]),
    status: z.literal('contacted'),
    followUpAt: z.iso.date().nullable(),
    clientUpdatedAt: z.iso.datetime(),
  })
  .strict();

export function validateCloudEventInput(value: unknown) {
  return cloudEventSchema.parse(value);
}

function readWorkspaceHash(request: Request): string | null {
  try {
    return hashWorkspaceToken(readWorkspaceToken(request));
  } catch {
    return null;
  }
}

const errors = {
  unauthorized: () =>
    Response.json(
      { error: { code: 'UNAUTHORIZED', message: '工作區驗證失敗' } },
      { status: 401 },
    ),
  invalid: () =>
    Response.json(
      { error: { code: 'INVALID_EVENT', message: '追蹤資料格式不符' } },
      { status: 422 },
    ),
  conflict: () =>
    Response.json(
      { error: { code: 'EVENT_CONFLICT', message: '追蹤資料版本衝突' } },
      { status: 409 },
    ),
  rateLimited: () =>
    Response.json(
      {
        error: {
          code: 'RATE_LIMITED',
          message: '同步操作次數已達本小時上限',
        },
      },
      {
        status: 429,
        headers: { 'Retry-After': String(eventBudgetRetryAfter()) },
      },
    ),
  unavailable: () =>
    Response.json(
      { error: { code: 'DATABASE_UNAVAILABLE', message: '同步服務暫時無法使用' } },
      { status: 503 },
    ),
};

export async function handleListEvents(
  request: Request,
  dependencies: {
    consumeBudget: typeof consumeWorkspaceEventBudget;
    list: typeof listEvents;
  } = {
    consumeBudget: consumeWorkspaceEventBudget,
    list: listEvents,
  },
): Promise<Response> {
  const workspaceHash = readWorkspaceHash(request);
  if (!workspaceHash) return errors.unauthorized();
  try {
    if (!(await dependencies.consumeBudget(workspaceHash))) {
      return errors.rateLimited();
    }
    return Response.json({ events: await dependencies.list(workspaceHash) });
  } catch {
    return errors.unavailable();
  }
}

export async function handleCreateEvent(
  request: Request,
  dependencies: {
    consumeBudget: typeof consumeWorkspaceEventBudget;
    create: (
      workspaceHash: string,
      input: z.output<typeof cloudEventSchema>,
    ) => Promise<EventMutationResult>;
  } = {
    consumeBudget: consumeWorkspaceEventBudget,
    create: createEvent,
  },
): Promise<Response> {
  const workspaceHash = readWorkspaceHash(request);
  if (!workspaceHash) return errors.unauthorized();

  try {
    if (!(await dependencies.consumeBudget(workspaceHash))) {
      return errors.rateLimited();
    }
  } catch {
    return errors.unavailable();
  }

  let input: z.output<typeof cloudEventSchema>;
  try {
    input = validateCloudEventInput(await request.json());
  } catch {
    return errors.invalid();
  }

  try {
    const result = await dependencies.create(workspaceHash, input);
    if (result.kind !== 'ok') return errors.conflict();
    return Response.json(result.event, { status: 201 });
  } catch {
    return errors.unavailable();
  }
}

export async function GET(request: Request): Promise<Response> {
  return handleListEvents(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleCreateEvent(request);
}
