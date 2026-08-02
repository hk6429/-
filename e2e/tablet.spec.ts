import { expect, test, type Page } from "@playwright/test";

import {
  expectNoHorizontalOverflow,
  installApiMock,
  setupAndOpenHome,
  tap,
} from "./support";

async function tabletFlow(
  page: Page,
  viewport: { width: 768 | 1024; height: 1024 | 1366 },
): Promise<void> {
  await page.setViewportSize(viewport);
  expect(page.viewportSize()).toEqual(viewport);
  await installApiMock(page);
  await setupAndOpenHome(page);
  await expectNoHorizontalOverflow(page);

  await tap(page, page.getByRole("button", { name: "建立新的溝通事件" }));
  await expect(
    page.getByText("步驟 1／5｜釐清事實｜約 2 分鐘", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("可觀察事實").fill("學生連續兩天未交作業");
  await expectNoHorizontalOverflow(page);
  await tap(page, page.getByRole("button", { name: "下一步" }));
  await expect(
    page.getByText("步驟 2／5｜準備溝通｜約 2 分鐘", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("LINE").check();
  await page.getByLabel("共同合作").check();
  await page.getByLabel("學習").check();
  await page.getByLabel("希望形成的合作行動").fill("一起安排補交時間");
  await expectNoHorizontalOverflow(page);
  await tap(page, page.getByRole("button", { name: "下一步" }));
  await expect(
    page.getByRole("heading", { name: "確認匿名內容" }),
  ).toBeVisible();
  await page.getByLabel("我已確認匿名內容").check();
  await tap(page, page.getByRole("button", { name: "產生溝通草稿" }));
  await expect(
    page.getByRole("heading", { name: "選擇並編輯草稿" }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const gentle = await page
    .getByRole("button", { name: "溫和版" })
    .boundingBox();
  const direct = await page
    .getByRole("button", { name: "直接版" })
    .boundingBox();
  expect(gentle).not.toBeNull();
  expect(direct).not.toBeNull();
  expect(Math.abs((gentle?.y ?? 0) - (direct?.y ?? 0))).toBeLessThan(2);
  expect(direct?.x).toBeGreaterThan(gentle?.x ?? 0);

  await tap(page, page.getByRole("button", { name: "協作版" }));
  await tap(page, page.getByRole("button", { name: "已聯絡，記錄結果" }));
  await expect(
    page.getByRole("heading", { name: "記錄聯絡結果與追蹤" }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByLabel("聯絡結果").selectOption("consensus");
  await page.getByLabel("家長回應").fill("家長願意協助確認");
  await page.getByLabel("雙方約定").fill("本週完成待辦");
  await page.getByLabel("老師下一步").fill("下週再確認");
  await page.getByLabel("追蹤日期").fill("2026-08-15");
  const save = page.getByRole("button", { name: "完成本次紀錄" });
  await expect(save).toBeEnabled();
  await tap(page, save);
  await expect(page.getByRole("heading", { name: "親師導航員" })).toBeVisible();
  await expect(
    page.locator(".status-chip").getByText("持續觀察", { exact: true }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
}

test("768px 平板維持完整順序、雙欄與觸控操作", async ({ page }) => {
  await tabletFlow(page, { width: 768, height: 1024 });
});

test("1024px 平板維持完整順序、雙欄與觸控操作", async ({ page }) => {
  await tabletFlow(page, { width: 1024, height: 1366 });
});
