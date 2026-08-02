import { readFile } from "node:fs/promises";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { installApiMock } from "./support";

async function tabTo(
  page: Page,
  target: Locator,
  maximumTabs = 30,
): Promise<void> {
  for (let index = 0; index <= maximumTabs; index += 1) {
    if (
      await target.evaluate((element) => element === document.activeElement)
    ) {
      await expect(target).toBeFocused();
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error("找不到預期的鍵盤焦點目標");
}

async function expectVisibleFocus(target: Locator): Promise<void> {
  await expect(target).toBeFocused();
  const style = await target.evaluate((element) => {
    const computed = getComputedStyle(element);
    return {
      outlineStyle: computed.outlineStyle,
      outlineWidth: Number.parseFloat(computed.outlineWidth),
      outlineColor: computed.outlineColor,
    };
  });
  expect(style.outlineStyle).not.toBe("none");
  expect(style.outlineWidth).toBeGreaterThanOrEqual(3);
  expect(style.outlineColor).not.toBe("transparent");
  expect(style.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
}

async function typeAt(
  page: Page,
  target: Locator,
  value: string,
): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.type(value);
}

async function activateAt(
  page: Page,
  target: Locator,
  key: "Enter" | "Space" = "Enter",
): Promise<void> {
  await tabTo(page, target);
  await expectVisibleFocus(target);
  await page.keyboard.press(key);
}

async function keyboardDesktopFlow(
  page: Page,
  viewport: { width: 1280 | 1440; height: 800 | 900 },
): Promise<void> {
  await page.setViewportSize(viewport);
  expect(page.viewportSize()).toEqual(viewport);
  await installApiMock(page);
  await page.goto("/");

  const password = page.getByLabel("裝置密語", { exact: true });
  await typeAt(page, password, "teacher-passphrase");
  const confirmation = page.getByLabel("確認裝置密語", { exact: true });
  await typeAt(page, confirmation, "teacher-passphrase");
  const setup = page.getByRole("button", { name: "設定裝置密語" });
  await activateAt(page, setup);
  await expect(page.getByRole("heading", { name: "親師導航員" })).toBeVisible();

  const screenWidth = await page
    .locator("main.screen")
    .evaluate((element) => element.getBoundingClientRect().width);
  expect(screenWidth).toBeLessThanOrEqual(1152);

  const create = page.getByRole("button", {
    name: "建立新的溝通事件",
  });
  await activateAt(page, create);
  await typeAt(page, page.getByLabel("可觀察事實"), "學生連續兩天未交作業");
  await activateAt(page, page.getByRole("button", { name: "下一步" }));

  const channel = page.getByLabel("LINE");
  await tabTo(page, channel);
  await page.keyboard.press("Space");
  await expect(channel).toBeChecked();

  const firstGoal = page.getByLabel("告知近況");
  await tabTo(page, firstGoal);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const collaborativeGoal = page.getByLabel("共同合作");
  await expect(collaborativeGoal).toBeFocused();
  await expect(collaborativeGoal).toBeChecked();

  const category = page.getByLabel("學習");
  await tabTo(page, category);
  await page.keyboard.press("Space");
  await expect(category).toBeChecked();
  await typeAt(page, page.getByLabel("希望形成的合作行動"), "一起安排補交時間");
  await activateAt(page, page.getByRole("button", { name: "下一步" }));

  const confirmationCheck = page.getByLabel("我已確認匿名內容");
  await tabTo(page, confirmationCheck);
  await page.keyboard.press("Space");
  await expect(confirmationCheck).toBeChecked();
  await activateAt(page, page.getByRole("button", { name: "產生溝通草稿" }));

  await activateAt(page, page.getByRole("button", { name: "協作版" }));
  const draftEditor = page.getByLabel("老師確認後使用的草稿");
  await tabTo(page, draftEditor);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\n老師已用鍵盤確認內容。");
  await activateAt(
    page,
    page.getByRole("button", { name: "已聯絡，記錄結果" }),
  );

  const outcome = page.getByLabel("聯絡結果");
  await tabTo(page, outcome);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(outcome).toHaveValue("consensus");
  await typeAt(page, page.getByLabel("家長回應"), "家長願意協助確認");
  await typeAt(page, page.getByLabel("雙方約定"), "本週完成待辦");
  await typeAt(page, page.getByLabel("老師下一步"), "下週再確認");

  const followUp = page.getByLabel("追蹤日期");
  await tabTo(page, followUp);
  await page.keyboard.type("08152026");
  await expect(followUp).toHaveValue("2026-08-15");

  const save = page.getByRole("button", { name: "完成本次紀錄" });
  await expect(save).toBeEnabled();
  await activateAt(page, save);
  await expect(page.getByRole("heading", { name: "親師導航員" })).toBeVisible();
  await expect(
    page.locator(".status-chip").getByText("持續觀察", { exact: true }),
  ).toBeVisible();

  const mouseOnly = await page
    .locator(
      '[onclick]:not(button):not(a):not(input):not(select):not(textarea), [role="button"]:not([tabindex])',
    )
    .count();
  expect(mouseOnly).toBe(0);
}

test("桌機流程不含程式化指標操作方法", async () => {
  const source = await readFile(__filename, "utf8");
  const methodNames = [
    ["fo", "cus"].join(""),
    ["fi", "ll"].join(""),
    ["select", "Option"].join(""),
    ["cli", "ck"].join(""),
  ];
  for (const methodName of methodNames) {
    expect(source).not.toContain(`.${methodName}(`);
  }
});

test("1280px 桌機可只用鍵盤完成關鍵流程", async ({ page }) => {
  await keyboardDesktopFlow(page, { width: 1280, height: 800 });
});

test("1440px 桌機可只用鍵盤完成關鍵流程", async ({ page }) => {
  await keyboardDesktopFlow(page, { width: 1440, height: 900 });
});
