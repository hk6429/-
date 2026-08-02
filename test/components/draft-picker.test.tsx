import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DraftPicker } from "@/components/draft-picker";
import type { DraftVariants } from "@/lib/domain/case";

const drafts: DraftVariants = {
  gentle: "您好，想先和您分享孩子最近的情況，也想聽聽您在家的觀察。",
  direct: "您好，想和您確認目前可觀察到的情況，再請您補充在家的觀察。",
  collaborative: "您好，想邀請您一起了解孩子的想法，再共同決定一個小步驟。",
  safetyNotes: ["請再次核對事實與稱謂後再傳送。"],
};

describe("draft picker", () => {
  afterEach(cleanup);

  it("shows three self-explanatory preview cards with an accessible selected state", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <DraftPicker
        drafts={drafts}
        selected={drafts.direct}
        onSelect={onSelect}
      />,
    );

    expect(screen.getByText("適合先降低壓力、溫和開場")).toBeVisible();
    expect(screen.getByText("適合快速確認事實與下一步")).toBeVisible();
    expect(screen.getByText("適合邀請家長一起找方法")).toBeVisible();
    expect(
      screen.getByLabelText("老師確認後使用的草稿"),
    ).toHaveValue(drafts.direct);
    expect(screen.getByText("目前選擇：直接版")).toBeVisible();
    expect(screen.getByRole("button", { name: "直接版" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "溫和版" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await user.click(screen.getByRole("button", { name: "協作版" }));
    expect(onSelect).toHaveBeenCalledWith(drafts.collaborative);
    rerender(
      <DraftPicker
        drafts={drafts}
        selected={drafts.collaborative}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole("button", { name: "協作版" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("preserves manual edits until overwrite is explicit and can undo the switch", async () => {
    function Harness() {
      const [selected, setSelected] = useState(drafts.gentle);
      return (
        <DraftPicker
          drafts={drafts}
          selected={selected}
          onSelect={setSelected}
        />
      );
    }
    const user = userEvent.setup();
    render(<Harness />);
    const editor = screen.getByLabelText("老師確認後使用的草稿");
    await user.clear(editor);
    await user.type(editor, "老師人工修改後的完整內容");

    await user.click(screen.getByRole("button", { name: "直接版" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "切換版本會覆寫目前的人工修改",
    );
    expect(editor).toHaveValue("老師人工修改後的完整內容");

    await user.click(screen.getByRole("button", { name: "保留目前修改" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(editor).toHaveValue("老師人工修改後的完整內容");

    await user.click(screen.getByRole("button", { name: "直接版" }));
    await user.click(
      screen.getByRole("button", { name: "使用直接版並覆寫" }),
    );
    expect(editor).toHaveValue(drafts.direct);
    expect(screen.getByRole("button", { name: "直接版" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "復原上一版" }));
    expect(editor).toHaveValue("老師人工修改後的完整內容");
    expect(screen.getByRole("button", { name: "溫和版" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("requires four final checks and invalidates them after draft editing", async () => {
    function Harness() {
      const [selected, setSelected] = useState(drafts.gentle);
      return (
        <DraftPicker
          drafts={drafts}
          selected={selected}
          onSelect={setSelected}
        />
      );
    }
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    render(<Harness />);
    const copy = screen.getByRole("button", { name: "複製草稿" });
    expect(copy).toBeDisabled();

    for (const label of [
      "只有可觀察事實，沒有把推測當成事實",
      "待確認事項是中性問句",
      "語氣尊重並邀請家長補充",
      "沒有需先依校內流程處理的危機或高風險內容",
    ]) {
      await user.click(screen.getByLabelText(label));
    }
    expect(copy).toBeEnabled();
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith(drafts.gentle);

    await user.type(
      screen.getByLabelText("老師確認後使用的草稿"),
      "老師補充",
    );
    expect(copy).toBeDisabled();
    expect(
      screen.getByLabelText("只有可觀察事實，沒有把推測當成事實"),
    ).not.toBeChecked();
  });
});
