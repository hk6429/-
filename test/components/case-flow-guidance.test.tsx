import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CaseFlow } from "@/components/case-flow";
import type { LocalCase } from "@/lib/domain/case";

function createAutosave() {
  return vi.fn(async (item: LocalCase) => {
    void item;
  });
}

function renderFlow(onAutosave = createAutosave()) {
  render(
    <CaseFlow
      password="teacher-passphrase"
      onAutosave={onAutosave}
      onComplete={() => undefined}
    />,
  );
  return onAutosave;
}

describe("guided phone-first case entry", () => {
  afterEach(cleanup);

  it("starts with only the required observable facts expanded", async () => {
    const user = userEvent.setup();
    renderFlow();

    expect(screen.getByLabelText("可觀察事實")).toBeVisible();
    expect(screen.getByLabelText(/學生姓名/)).not.toBeVisible();
    expect(screen.getByLabelText(/老師感受/)).not.toBeVisible();
    expect(screen.getByLabelText(/目前推測/)).not.toBeVisible();
    expect(screen.getByLabelText(/待確認事項/)).not.toBeVisible();

    await user.type(
      screen.getByLabelText("可觀察事實"),
      "今天第一節課未交閱讀紀錄",
    );
    expect(screen.getByRole("button", { name: "下一步" })).toBeEnabled();
  });

  it("distinguishes facts from optional reflections and autosaves expanded fields", async () => {
    const user = userEvent.setup();
    const autosave = renderFlow();

    expect(
      screen.getByText(/只寫看見、聽見、時間或次數/),
    ).toBeVisible();
    expect(
      screen.getByText(/感受、推測與待確認事項（選填）/),
    ).toBeVisible();

    await user.type(
      screen.getByLabelText("可觀察事實"),
      "他很懶、故意不交",
    );
    expect(
      screen.getByText(/可能是標籤或尚未確認的原因/),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "下一步" })).toBeEnabled();

    await user.click(
      screen.getByText(/感受、推測與待確認事項（選填）/),
    );
    expect(screen.getByText(/例：我擔心他跟不上本週進度/)).toBeVisible();
    expect(screen.getByText(/這是尚未證實的可能原因/)).toBeVisible();
    expect(screen.getByText(/例：想確認孩子在家是否也提到這件事/)).toBeVisible();

    await user.type(screen.getByLabelText("老師感受"), "我有些擔心");
    await user.type(screen.getByLabelText("目前推測"), "可能還不熟悉做法");
    await user.type(screen.getByLabelText("待確認事項"), "想確認在家情況");

    await waitFor(() =>
      expect(autosave.mock.calls.at(-1)?.[0]).toMatchObject({
        teacherFeelings: "我有些擔心",
        hypotheses: "可能還不熟悉做法",
        questionsToConfirm: "想確認在家情況",
      }),
    );
  });

  it("presents the goal choices as short sections with a situation for every purpose", async () => {
    const user = userEvent.setup();
    renderFlow();

    await user.type(
      screen.getByLabelText("可觀察事實"),
      "本週三次早自習未帶閱讀紀錄",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));

    expect(
      screen.getByRole("heading", { name: "1. 選擇溝通方式" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "2. 決定溝通目的" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "3. 標記事件分類" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "4. 寫下合作行動" }),
    ).toBeVisible();
    expect(screen.getByText(/告知近況：讓家長先知道校內觀察/)).toBeVisible();
    expect(screen.getByText(/了解原因：想先聽見家長或學生的資訊/)).toBeVisible();
    expect(screen.getByText(/共同合作：希望一起形成可執行做法/)).toBeVisible();
    expect(screen.getByText(/確認約定：雙方已討論，要核對共識/)).toBeVisible();
    expect(screen.getByText(/其他：上述目的都不完全適用/)).toBeVisible();
  });

  it("keeps both back and primary actions in the shared action bar for the last two steps", async () => {
    const user = userEvent.setup();
    renderFlow();

    await user.type(
      screen.getByLabelText("可觀察事實"),
      "本週三次早自習未帶閱讀紀錄",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByRole("radio", { name: "LINE" }));
    await user.click(screen.getByRole("radio", { name: "共同合作" }));
    await user.click(screen.getByRole("radio", { name: "學習" }));
    await user.type(
      screen.getByLabelText("希望形成的合作行動"),
      "本週五前一起確認兩次閱讀紀錄",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "產生溝通草稿" }));

    let actions = screen.getByRole("navigation", { name: "流程操作" });
    expect(
      within(actions).getByRole("button", { name: "回到匿名預覽" }),
    ).toBeVisible();
    expect(
      within(actions).getByRole("button", { name: "已聯絡，記錄結果" }),
    ).toBeVisible();

    await user.click(
      within(actions).getByRole("button", { name: "回到匿名預覽" }),
    );
    expect(
      screen.getByRole("heading", { name: "確認匿名內容" }),
    ).toBeVisible();

    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "產生溝通草稿" }));
    await user.click(screen.getByRole("button", { name: "協作版" }));
    actions = screen.getByRole("navigation", { name: "流程操作" });
    await user.click(
      within(actions).getByRole("button", { name: "已聯絡，記錄結果" }),
    );

    actions = screen.getByRole("navigation", { name: "流程操作" });
    expect(
      within(actions).getByRole("button", { name: "回到溝通草稿" }),
    ).toBeVisible();
    expect(
      within(actions).getByRole("button", { name: "完成本次紀錄" }),
    ).toBeVisible();

    await user.click(
      within(actions).getByRole("button", { name: "回到溝通草稿" }),
    );
    expect(screen.getByRole("heading", { name: "選擇並編輯草稿" })).toBeVisible();
  });
});
