import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CaseFlow } from '@/components/case-flow';
import { createEmptyCase } from '@/lib/domain/case';

const localOnlyMessage =
  '已使用本機溝通句型。你的事件內容不會傳送到外部服務。';

async function reachConfirmedPreview() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('學生姓名'), '王小明');
  await user.type(screen.getByLabelText('家長姓名（選填）'), '0912-345-678');
  await user.type(
    screen.getByLabelText('可觀察事實'),
    '王小明連續兩天未交作業，家長電話 0912-345-678',
  );
  await user.type(
    screen.getByLabelText('目前推測'),
    '可能是故意拖延',
  );
  await user.type(
    screen.getByLabelText('待確認事項'),
    '孩子在家開始作業時是否遇到困難',
  );
  await user.click(screen.getByRole('button', { name: '下一步' }));
  await user.click(screen.getByLabelText('LINE'));
  await user.click(screen.getByLabelText('共同合作'));
  await user.click(screen.getByLabelText('學習'));
  await user.type(
    screen.getByLabelText('希望形成的合作行動'),
    '一起安排補交時間',
  );
  await user.click(screen.getByRole('button', { name: '下一步' }));
  await user.click(screen.getByLabelText('我已確認匿名內容'));
  return user;
}

describe('local-only draft flow', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('stays local even when every AI environment variable is misconfigured as enabled', async () => {
    vi.stubEnv(['AI', 'ONLINE', 'ENABLED'].join('_'), 'true');
    vi.stubEnv(['AI', 'MODEL'].join('_'), 'provider/model');
    vi.stubEnv(
      ['AI', 'GATEWAY', 'API', 'KEY'].join('_'),
      'misconfigured-test-key',
    );
    const fetchSpy = vi.fn().mockResolvedValue(
      Response.json({
        gentle: '線上溫和版',
        direct: '線上直接版',
        collaborative: '線上合作版',
        safetyNotes: [],
      }),
    );
    vi.stubGlobal('fetch', fetchSpy as typeof fetch);
    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    const user = await reachConfirmedPreview();

    await user.click(screen.getByRole('button', { name: '產生溝通草稿' }));
    expect(
      await screen.findByRole('heading', { name: '選擇並編輯草稿' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: '溫和版' })).toBeVisible();
    expect(screen.getByRole('button', { name: '直接版' })).toBeVisible();
    expect(screen.getByRole('button', { name: '協作版' })).toBeVisible();
    expect(screen.getByText(localOnlyMessage)).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
    const serializedNetworkCalls = JSON.stringify(fetchSpy.mock.calls);
    expect(serializedNetworkCalls).not.toContain('王小明');
    expect(serializedNetworkCalls).not.toContain(
      '王小明連續兩天未交作業，家長電話 0912-345-678',
    );
    expect(serializedNetworkCalls).not.toContain('0912-345-678');
  });

  it('uses local drafts with the exact privacy notice', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    const user = await reachConfirmedPreview();

    await user.click(screen.getByRole('button', { name: '產生溝通草稿' }));

    expect(await screen.findByText(localOnlyMessage)).toBeVisible();
    expect(
      screen.getByRole('heading', { name: '選擇並編輯草稿' }),
    ).toBeVisible();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('includes redacted questions but never hypotheses in any draft', async () => {
    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    const user = await reachConfirmedPreview();

    await user.click(screen.getByRole('button', { name: '產生溝通草稿' }));

    const editor = await screen.findByLabelText('老師確認後使用的草稿');
    for (const label of ['溫和版', '直接版', '協作版']) {
      await user.click(screen.getByRole('button', { name: label }));
      expect((editor as HTMLTextAreaElement).value).toContain(
        '孩子在家開始作業時是否遇到困難？',
      );
      expect((editor as HTMLTextAreaElement).value).not.toContain(
        '可能是故意拖延',
      );
    }
  });

  it('shows every composer input as a separate anonymous preview section', async () => {
    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    await reachConfirmedPreview();

    expect(screen.getByRole('heading', { name: '可觀察事實' })).toBeVisible();
    expect(screen.getByRole('heading', { name: '待確認事項' })).toBeVisible();
    expect(screen.getByRole('heading', { name: '溝通目的' })).toBeVisible();
    expect(screen.getByRole('heading', { name: '合作行動' })).toBeVisible();
    expect(screen.getByText('共同合作')).toBeVisible();
    expect(screen.getByText('一起安排補交時間')).toBeVisible();
    expect(screen.getByText(/孩子在家開始作業時是否遇到困難/)).toBeVisible();
    expect(document.body).not.toHaveTextContent('可能是故意拖延');
  });

  it('labels a sensitive fragment and returns directly to focused facts editing', async () => {
    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText('可觀察事實'),
      '學生連續兩天未交作業，電話 0912-345-678',
    );
    await user.click(screen.getByRole('button', { name: '下一步' }));
    await user.click(screen.getByLabelText('LINE'));
    await user.click(screen.getByLabelText('共同合作'));
    await user.click(screen.getByLabelText('學習'));
    await user.type(
      screen.getByLabelText('希望形成的合作行動'),
      '一起安排補交時間',
    );
    await user.click(screen.getByRole('button', { name: '下一步' }));

    expect(screen.getByText(/電話號碼：/)).toBeVisible();
    expect(screen.getAllByText('0912-345-678').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', { name: '產生溝通草稿' }),
    ).toBeDisabled();

    await user.click(
      screen.getByRole('button', { name: '編輯可觀察事實' }),
    );
    const facts = screen.getByLabelText('可觀察事實');
    await waitFor(() => expect(facts).toHaveFocus());
    await user.clear(facts);
    await user.type(facts, '學生連續兩天未交作業');
    await user.click(screen.getByRole('button', { name: '回到匿名預覽' }));

    expect(screen.queryByText(/偵測到疑似可辨識資訊/)).not.toBeInTheDocument();
    expect(screen.getByText('共同合作')).toBeVisible();
    expect(screen.getByText('一起安排補交時間')).toBeVisible();
    expect(screen.getByLabelText('我已確認匿名內容')).not.toBeChecked();
  });

  it('blocks generation when the cooperation action contains identifiable data', async () => {
    const item = createEmptyCase('action-pii', new Date(0).toISOString());
    item.observableFacts = '學生最近兩次沒有完成作業';
    item.channel = 'line';
    item.communicationGoal = 'collaborate';
    item.category = 'learning';
    item.desiredAction = '請家長撥打 0912-345-678 約時間';
    render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={item}
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '下一步' }));
    await user.click(screen.getByRole('button', { name: '下一步' }));

    expect(screen.getByRole('alert')).toHaveTextContent('電話號碼');
    expect(screen.getAllByText('0912-345-678').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', { name: '產生溝通草稿' }),
    ).toBeDisabled();
  });

  it('invalidates final checks after the cooperation action is changed', async () => {
    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    const user = await reachConfirmedPreview();
    await user.click(screen.getByRole('button', { name: '產生溝通草稿' }));
    await user.click(screen.getByRole('button', { name: '溫和版' }));
    for (const label of [
      '只有可觀察事實，沒有把推測當成事實',
      '待確認事項是中性問句',
      '語氣尊重並邀請家長補充',
      '沒有需先依校內流程處理的危機或高風險內容',
    ]) {
      await user.click(screen.getByLabelText(label));
    }
    expect(screen.getByRole('button', { name: '複製草稿' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '回到匿名預覽' }));
    await user.click(screen.getByRole('button', { name: '回到方式與目標' }));
    const action = screen.getByLabelText('希望形成的合作行動');
    await user.clear(action);
    await user.type(action, '先約定本週補交一份');
    await user.click(screen.getByRole('button', { name: '下一步' }));
    await user.click(screen.getByLabelText('我已確認匿名內容'));
    await user.click(screen.getByRole('button', { name: '產生溝通草稿' }));
    await user.click(screen.getByRole('button', { name: '溫和版' }));

    expect(
      (
        screen.getByLabelText(
          '老師確認後使用的草稿',
        ) as HTMLTextAreaElement
      ).value,
    ).toContain('先約定本週補交一份');
    expect(screen.getByRole('button', { name: '複製草稿' })).toBeDisabled();
    expect(
      screen.getByLabelText('只有可觀察事實，沒有把推測當成事實'),
    ).not.toBeChecked();
  });

  it('copies the teacher-edited draft through an accessible control', async () => {
    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    const user = await reachConfirmedPreview();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(screen.getByRole('button', { name: '產生溝通草稿' }));
    await user.click(screen.getByRole('button', { name: '協作版' }));
    const editor = screen.getByLabelText('老師確認後使用的草稿');
    await user.clear(editor);
    await user.type(editor, '老師修改後的溝通草稿');

    expect(
      screen.getByRole('button', { name: '複製草稿' }),
    ).toBeDisabled();
    for (const label of [
      '只有可觀察事實，沒有把推測當成事實',
      '待確認事項是中性問句',
      '語氣尊重並邀請家長補充',
      '沒有需先依校內流程處理的危機或高風險內容',
    ]) {
      await user.click(screen.getByLabelText(label));
    }
    await user.click(screen.getByRole('button', { name: '複製草稿' }));

    expect(await screen.findByText('草稿已複製')).toBeVisible();
    expect(writeText).toHaveBeenCalledWith('老師修改後的溝通草稿');
  });
});
