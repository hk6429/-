import { expect, test } from "@playwright/test";

import {
  enableAnonymousSync,
  enterSafeCaseToDrafts,
  finishFollowUp,
  installApiMock,
  setupAndOpenHome,
  unlock,
} from "./support";

const requiredBannedCloudData = /王小明|七年三班|0912|連續兩天未交作業/;

async function expectThumbAction(
  page: import("@playwright/test").Page,
  name: string,
): Promise<void> {
  const viewport = page.viewportSize();
  const box = await page.getByRole("button", { name }).boundingBox();
  expect(viewport).not.toBeNull();
  expect(box).not.toBeNull();
  if (!viewport || !box) return;
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(box.y + box.height).toBeGreaterThan(viewport.height - 96);
}

async function openDataManagement(
  page: import("@playwright/test").Page,
): Promise<void> {
  await page.getByText("資料、隱私與說明").click();
  await page.getByRole("button", { name: "開啟資料管理" }).click();
}

test("完整手機流程只同步匿名追蹤資料", async ({ context, page }) => {
  const api = await installApiMock(page);
  await setupAndOpenHome(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
  expect(api.captured).toHaveLength(0);
  await expect(
    page.getByRole("heading", { name: "資料要怎麼保存？" }),
  ).toBeVisible();
  await page.getByText("查看傳送資料細節").click();
  await expect(page.getByText(/Cloudflare Workers.*Neon/)).toBeVisible();
  await expect(page.getByText(/姓名.*事件內文.*草稿/)).toBeVisible();
  await enableAnonymousSync(page);
  await expect
    .poll(
      () =>
        api.captured.filter(({ pathname }) => pathname === "/api/workspaces")
          .length,
      { timeout: 15_000 },
    )
    .toBe(1);

  await page.getByRole("button", { name: "建立新的溝通事件" }).click();
  await page.getByText("加入辨識資訊（選填）").click();
  await page.getByLabel("學生姓名").fill("王小明");
  await page
    .getByLabel("可觀察事實")
    .fill("王小明，七年三班 12 號，0912-345-678，連續兩天未交作業");
  await page.getByText("感受、推測與待確認事項（選填）").click();
  await page.getByLabel("老師感受").fill("我擔心學習進度受到影響");
  await page.getByLabel("目前推測").fill("可能需要重新安排作息");
  await page.getByLabel("待確認事項").fill("想了解在家完成作業的情況");
  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByLabel("LINE").check();
  await page.getByLabel("共同合作").check();
  await page.getByLabel("學習").check();
  await page.getByLabel("希望形成的合作行動").fill("一起安排補交時間");
  await page.getByRole("button", { name: "下一步" }).click();

  const factsPreview = page
    .locator(".redaction-sections article")
    .filter({
      has: page.getByRole("heading", { name: "可觀察事實" }),
    })
    .locator(".preview");
  await expect(factsPreview).toContainText("學生 A");
  await expect(factsPreview).not.toContainText("王小明");
  await expect(
    page.getByText("仍偵測到可辨識資訊，請返回修改後再繼續。"),
  ).toBeVisible();

  await page.getByRole("button", { name: "編輯可觀察事實" }).click();
  await page.getByLabel("可觀察事實").fill("王小明連續兩天未交作業");
  await page.getByRole("button", { name: "回到匿名預覽" }).click();

  const preview = page
    .locator(".redaction-sections article")
    .filter({
      has: page.getByRole("heading", { name: "可觀察事實" }),
    })
    .locator(".preview");
  await expect(preview).toContainText("學生 A");
  await expect(preview).not.toContainText("王小明");
  await expect(preview).not.toContainText("七年三班");
  await expect(preview).not.toContainText("0912");
  await page.getByLabel("我已確認匿名內容").check();
  await page.getByRole("button", { name: "產生溝通草稿" }).click();

  await expect(page.getByRole("button", { name: "溫和版" })).toBeVisible();
  await expect(page.getByRole("button", { name: "直接版" })).toBeVisible();
  await expect(page.getByRole("button", { name: "協作版" })).toBeVisible();
  await expect(
    page.getByText("已使用本機溝通句型。你的事件內容不會傳送到外部服務。"),
  ).toBeVisible();
  expect(api.draftCalls()).toBe(0);

  await page.getByRole("button", { name: "協作版" }).click();
  const selectedDraft = page.getByLabel("老師確認後使用的草稿");
  await selectedDraft.fill(
    `${await selectedDraft.inputValue()}\n老師補充：會在校內持續關心。`,
  );
  for (const label of [
    "只有可觀察事實，沒有把推測當成事實",
    "待確認事項是中性問句",
    "語氣尊重並邀請家長補充",
    "沒有需先依校內流程處理的危機或高風險內容",
  ]) {
    await page.getByLabel(label).check();
  }
  await page.getByRole("button", { name: "複製草稿" }).click();
  await expect(page.getByText("草稿已複製")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "老師補充",
  );

  await page.getByRole("button", { name: "已聯絡，記錄結果" }).click();
  await page.getByLabel("聯絡結果").selectOption("consensus");
  await page.getByLabel("家長回應").fill("家長願意協助確認");
  await page.getByLabel("雙方約定").fill("週五前完成補交");
  await page.getByLabel("老師下一步").fill("下週再追蹤");
  await page.getByLabel("追蹤日期").fill("2026-08-15");
  await page.getByRole("button", { name: "完成本次紀錄" }).click();

  await expect(page.getByRole("heading", { name: "親師導航員" })).toBeVisible();
  await expect(page.getByText("持續觀察")).toBeVisible();
  await expect(page.getByText("追蹤日期：2026-08-15")).toBeVisible();
  await expect
    .poll(
      () =>
        api.captured.filter(({ pathname }) =>
          pathname.startsWith("/api/events"),
        ).length,
      { timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(2);

  const cloudRequests = api.captured.filter(({ pathname }) =>
    pathname.startsWith("/api/events"),
  );
  expect(JSON.stringify(api.captured)).not.toMatch(requiredBannedCloudData);
  expect(
    cloudRequests.every(({ body }) => {
      if (typeof body !== "object" || body === null) return false;
      const keys = Object.keys(body);
      return keys.every((key) =>
        [
          "eventId",
          "category",
          "status",
          "followUpAt",
          "clientUpdatedAt",
        ].includes(key),
      );
    }),
  ).toBe(true);

  await page.reload();
  await unlock(page);
  await expect(page.getByText("持續觀察")).toBeVisible();
  await expect(page.getByText("追蹤日期：2026-08-15")).toBeVisible();
  await expect(page.getByText("王小明")).toHaveCount(0);
  expect(api.draftCalls()).toBe(0);
});

test("360/390 手機可完整檢視、修正與安全切換草稿", async ({ page }) => {
  await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "只存這台裝置（建議先用）" }).click();
  await page.getByRole("button", { name: "建立新的溝通事件" }).click();
  await page
    .getByLabel("可觀察事實")
    .fill("學生連續兩天未交作業，電話 0912-345-678");
  await page.getByText("感受、推測與待確認事項（選填）").click();
  await page.getByLabel("目前推測").fill("可能是故意拖延");
  await page.getByLabel("待確認事項").fill("孩子在家開始作業時是否遇到困難");
  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByLabel("LINE").check();
  await page.getByLabel("共同合作").check();
  await page.getByLabel("學習").check();
  await page.getByLabel("希望形成的合作行動").fill("一起安排補交時間。");
  await page.getByRole("button", { name: "下一步" }).click();

  for (const heading of ["可觀察事實", "待確認事項", "溝通目的", "合作行動"]) {
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
  await expect(page.locator(".sensitive-signals")).toContainText("電話號碼");
  await expect(page.locator('mark[data-signal-kind="phone"]')).toContainText(
    "0912-345-678",
  );
  await expect(
    page.getByRole("button", { name: "產生溝通草稿" }),
  ).toBeDisabled();

  await page.getByRole("button", { name: "編輯可觀察事實" }).click();
  await expect(page.getByLabel("可觀察事實")).toBeFocused();
  await page.getByLabel("可觀察事實").fill("學生連續兩天未交作業。");
  await page.getByRole("button", { name: "回到匿名預覽" }).click();
  await expect(page.getByText("共同合作")).toBeVisible();
  await expect(page.getByText("一起安排補交時間。")).toBeVisible();
  await expect(page.getByLabel("我已確認匿名內容")).not.toBeChecked();
  await page.getByLabel("我已確認匿名內容").check();
  await page.getByRole("button", { name: "產生溝通草稿" }).click();

  await expect(page.getByText("適合先降低壓力、溫和開場")).toBeVisible();
  await expect(page.getByText("適合快速確認事實與下一步")).toBeVisible();
  await expect(page.getByText("適合邀請家長一起找方法")).toBeVisible();
  const gentle = page.getByRole("button", { name: "溫和版" });
  const direct = page.getByRole("button", { name: "直接版" });
  await gentle.click();
  await expect(gentle).toHaveAttribute("aria-pressed", "true");
  const editor = page.getByLabel("老師確認後使用的草稿");
  await editor.fill("老師人工修改後的完整內容");

  await direct.click();
  await expect(page.getByRole("dialog")).toContainText(
    "切換版本會覆寫目前的人工修改",
  );
  await page.getByRole("button", { name: "保留目前修改" }).click();
  await expect(editor).toHaveValue("老師人工修改後的完整內容");
  await direct.click();
  await page.getByRole("button", { name: "使用直接版並覆寫" }).click();
  await expect(direct).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "復原上一版" }).click();
  await expect(editor).toHaveValue("老師人工修改後的完整內容");

  const copy = page.getByRole("button", { name: "複製草稿" });
  await expect(copy).toBeDisabled();
  for (const label of [
    "只有可觀察事實，沒有把推測當成事實",
    "待確認事項是中性問句",
    "語氣尊重並邀請家長補充",
    "沒有需先依校內流程處理的危機或高風險內容",
  ]) {
    await page.getByLabel(label).check();
  }
  await expect(copy).toBeEnabled();
  await editor.fill(`${await editor.inputValue()}補充`);
  await expect(copy).toBeDisabled();
  await expect(
    page.getByLabel("只有可觀察事實，沒有把推測當成事實"),
  ).not.toBeChecked();

  const viewport = page.viewportSize();
  expect(viewport?.width === 360 || viewport?.width === 390).toBe(true);
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
});

test("360 與 390 手機在鍵盤高度下仍可觸及每一步主要操作", async ({ page }) => {
  await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "建立新的溝通事件" }).click();

  const facts = page.getByLabel("可觀察事實");
  await facts.fill("本週三次早自習未帶閱讀紀錄");
  await expectThumbAction(page, "下一步");

  const originalViewport = page.viewportSize();
  if (!originalViewport) throw new Error("viewport unavailable");
  await facts.focus();
  await page.setViewportSize({ width: originalViewport.width, height: 500 });
  await expectThumbAction(page, "下一步");
  const factsBox = await facts.boundingBox();
  const factsNextBox = await page
    .getByRole("button", { name: "下一步" })
    .boundingBox();
  expect(factsBox).not.toBeNull();
  expect(factsNextBox).not.toBeNull();
  if (factsBox && factsNextBox) {
    expect(factsBox.y + factsBox.height).toBeLessThan(factsNextBox.y);
  }
  await page.setViewportSize(originalViewport);

  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByLabel("LINE").check();
  await page.getByLabel("共同合作").check();
  await page.getByLabel("學習").check();
  await page.getByLabel("希望形成的合作行動").fill("本週五前一起確認閱讀紀錄");
  await expectThumbAction(page, "下一步");
  await expectThumbAction(page, "回到釐清事實");

  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByLabel("我已確認匿名內容").check();
  await expectThumbAction(page, "產生溝通草稿");
  await expectThumbAction(page, "回到方式與目標");
  await page.getByRole("button", { name: "產生溝通草稿" }).click();

  await page.getByRole("button", { name: "協作版" }).click();
  await page.setViewportSize({ width: originalViewport.width, height: 500 });
  await expectThumbAction(page, "回到匿名預覽");
  await expectThumbAction(page, "已聯絡，記錄結果");
  await page.setViewportSize(originalViewport);
  await page.getByRole("button", { name: "已聯絡，記錄結果" }).click();

  await page.getByLabel("聯絡結果").selectOption("consensus");
  await page.getByLabel("家長回應").fill("家長願意協助");
  await page.getByLabel("雙方約定").fill("本週一起確認");
  await page.getByLabel("老師下一步").fill("下週追蹤");
  await page.getByLabel("追蹤日期").fill("2026-08-15");
  await page.setViewportSize({ width: originalViewport.width, height: 500 });
  await expectThumbAction(page, "回到溝通草稿");
  await expectThumbAction(page, "完成本次紀錄");
  await page.setViewportSize(originalViewport);
});

test("手機高風險界線攔截三類敘述但不誤判閱讀紀錄", async ({ page }) => {
  await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "建立新的溝通事件" }).click();
  const facts = page.getByLabel("可觀察事實");

  for (const example of [
    "學生說可能會自傷",
    "學生說在家遭遇家暴",
    "學生收到同學霸凌與威脅訊息",
  ]) {
    await facts.fill(example);
    await expect(
      page.getByRole("heading", { name: "先停止一般親師草稿流程" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "下一步" })).toBeDisabled();
  }

  await facts.fill("學生今天第一節課未交閱讀紀錄");
  await expect(
    page.getByRole("heading", { name: "先停止一般親師草稿流程" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "下一步" })).toBeEnabled();
});

test("API 中斷時保留本機案例，恢復後只送匿名資料", async ({ page }) => {
  const api = await installApiMock(page);
  await setupAndOpenHome(page);
  expect(api.captured).toHaveLength(0);
  await enableAnonymousSync(page);
  api.setEventsAvailable(false);

  await page.getByRole("button", { name: "建立新的溝通事件" }).click();
  await page.getByLabel("可觀察事實").fill("學生忘記攜帶作業");
  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByLabel("LINE").check();
  await page.getByLabel("共同合作").check();
  await page.getByLabel("學習").check();
  await page.getByLabel("希望形成的合作行動").fill("明天帶到學校");
  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByLabel("我已確認匿名內容").check();
  await page.getByRole("button", { name: "產生溝通草稿" }).click();
  await finishFollowUp(page);

  await expect(page.getByText("持續觀察")).toBeVisible();
  await expect(page.getByText("追蹤日期：2026-08-15")).toBeVisible();
  await expect
    .poll(
      () =>
        api.captured.filter(
          ({ pathname, method }) =>
            pathname === "/api/events" && method === "POST",
        ).length,
    )
    .toBeGreaterThanOrEqual(1);
  expect(api.deliveredEvents).toHaveLength(0);
  expect(JSON.stringify(api.captured)).not.toMatch(requiredBannedCloudData);

  await page.reload();
  await unlock(page);
  await expect(page.getByText("持續觀察")).toBeVisible();
  await expect(page.getByText("追蹤日期：2026-08-15")).toBeVisible();
  await expect(page.getByRole("button", { name: /繼續填寫/ })).toBeVisible();
  await expect(page.getByText(/學生忘記攜帶作業/)).toHaveCount(0);
  expect(api.deliveredEvents).toHaveLength(0);

  api.setEventsAvailable(true);
  await expect
    .poll(
      async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        return api.deliveredEvents.length;
      },
      { timeout: 15_000, intervals: [500, 1_000, 2_000] },
    )
    .toBeGreaterThanOrEqual(1);

  const eventBodies = api.captured
    .filter(({ pathname }) => pathname.startsWith("/api/events"))
    .map(({ body }) => body);
  expect(JSON.stringify(eventBodies)).not.toMatch(
    /學生忘記攜帶作業|家長願意一起確認|本週完成待辦|下週再確認/,
  );
  expect(JSON.stringify(api.captured)).not.toMatch(requiredBannedCloudData);
  expect(
    api.deliveredEvents.every(({ body }) => {
      if (typeof body !== "object" || body === null) return false;
      return Object.keys(body).every((key) =>
        [
          "eventId",
          "category",
          "status",
          "followUpAt",
          "clientUpdatedAt",
        ].includes(key),
      );
    }),
  ).toBe(true);
  expect(api.draftCalls()).toBe(0);
});

test("手機可選擇只存本機並完成事件，全程零 API", async ({ page }) => {
  const api = await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "只存這台裝置（建議先用）" }).click();
  await expect(page.getByText(/資料模式：只存這台裝置/)).toBeVisible();

  await enterSafeCaseToDrafts(page);
  await finishFollowUp(page);

  await expect(page.getByText("持續觀察")).toBeVisible();
  expect(api.captured).toHaveLength(0);
});

test("手機草稿與追蹤可精確續接並誠實記錄匿名轉介", async ({ page }) => {
  const api = await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "只存這台裝置（建議先用）" }).click();
  await enterSafeCaseToDrafts(page);
  await page.getByRole("button", { name: "協作版" }).click();
  await page.getByRole("button", { name: "暫存，稍後聯絡" }).click();

  await expect(
    page.locator(".status-chip").getByText("準備聯繫", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /複製準備聯繫草稿/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: /繼續填寫/ }).click();
  await expect(page.getByText("步驟 4／5｜選擇草稿｜約 2 分鐘")).toBeVisible();
  await page.getByRole("button", { name: "已聯絡，記錄結果" }).click();
  await page.getByRole("button", { name: "儲存草稿並回首頁" }).click();
  await page.getByRole("button", { name: /繼續填寫/ }).click();
  await expect(
    page.getByText("步驟 5／5｜聯絡結果與追蹤｜約 2 分鐘"),
  ).toBeVisible();

  await page.getByLabel("聯絡結果").selectOption("referred");
  await page.getByLabel("匿名轉介類型").selectOption("counseling");
  await page.getByLabel("老師下一步").fill("確認輔導室已承接");
  await page.getByLabel("追蹤日期").fill("2026-08-15");
  await page.getByRole("button", { name: "完成本次紀錄" }).click();

  await expect(
    page.locator(".status-chip").getByText("已轉介", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("追蹤日期：2026-08-15")).toBeVisible();
  expect(api.captured).toHaveLength(0);
});

test("手機可零 API 下載、檢查錯誤並二次確認匯入加密備份", async ({ page }) => {
  const api = await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "只存這台裝置（建議先用）" }).click();
  await openDataManagement(page);
  await page.locator("#export-device-password").fill("teacher-passphrase");
  await page.locator("#export-backup-password").fill("backup-password");
  const pendingDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "匯出加密備份" }).click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toMatch(
    /^parent-teacher-navigator-backup-\d{4}-\d{2}-\d{2}\.json$/,
  );
  const downloadPath = await download.path();
  if (!downloadPath) throw new Error("備份下載檔案不存在");

  await page.locator("#home-backup-file").setInputFiles(downloadPath);
  await page.locator("#import-backup-password").fill("wrong-password");
  await page.locator("#replace-device-password").fill("teacher-passphrase");
  await page.getByRole("button", { name: "檢查備份" }).click();
  await expect(
    page.getByText("無法讀取備份：檔案、版本或備份檔密碼不正確"),
  ).toBeVisible();

  await page.locator("#import-backup-password").fill("backup-password");
  await page.getByRole("button", { name: "檢查備份" }).click();
  await expect(page.getByText(/備份共 0 筆.*衝突 0 筆/)).toBeVisible();
  await expect(
    page.getByText("匯入會取代這台裝置上的全部案件，不會合併。"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "確認取代全部本機案件" })
    .press("Enter");

  expect(api.captured).toHaveLength(0);
});

test("手機可二次確認只清除本機並回到初始設定", async ({ page }) => {
  const api = await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "只存這台裝置（建議先用）" }).click();
  await openDataManagement(page);
  await page.getByRole("button", { name: "只清除這台裝置" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "這台裝置目前沒有匿名雲端資料。",
  );
  await page.getByLabel("輸入「只清除此裝置」以確認").fill("只清除此裝置");
  await page.getByRole("button", { name: "確認只清除此裝置" }).click();

  await expect(
    page.getByRole("heading", { name: "設定裝置密語" }),
  ).toBeVisible();
  expect(api.captured).toHaveLength(0);
});

test("手機可立即鎖定並在重新解鎖後從本機重讀", async ({ page }) => {
  await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "建立新的溝通事件" }).click();
  await page.getByText("加入辨識資訊（選填）").click();
  await page.getByLabel("學生姓名").fill("手動鎖定學生");
  await page.getByLabel("可觀察事實").fill("手動鎖定敏感內容");
  await expect(page.getByText("已安全儲存在這台裝置")).toBeVisible();

  await page.getByRole("button", { name: "立即鎖定" }).click();

  await expect(
    page.getByRole("heading", { name: "解鎖親師導航員" }),
  ).toBeVisible();
  await expect(page.getByLabel("學生姓名")).toHaveCount(0);
  await expect(page.getByLabel("可觀察事實")).toHaveCount(0);

  await unlock(page);
  const reopen = page.getByRole("button", {
    name: /繼續填寫/,
  });
  await reopen.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  await reopen.press("Enter");
  await expect(page.getByLabel("學生姓名")).toHaveValue("手動鎖定學生");
  await expect(page.getByLabel("可觀察事實")).toHaveValue("手動鎖定敏感內容");
});

test("手機切到背景會鎖定並移除敏感 DOM", async ({ page }) => {
  await installApiMock(page);
  await setupAndOpenHome(page);
  await page.getByRole("button", { name: "建立新的溝通事件" }).click();
  await page.getByText("加入辨識資訊（選填）").click();
  await page.getByLabel("學生姓名").fill("背景鎖定學生");
  await page.getByText("感受、推測與待確認事項（選填）").click();
  await page.getByLabel("老師感受").fill("背景鎖定敏感內容");

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  await expect(
    page.getByRole("heading", { name: "解鎖親師導航員" }),
  ).toBeVisible();
  await expect(page.getByLabel("學生姓名")).toHaveCount(0);
  await expect(page.getByLabel("老師感受")).toHaveCount(0);
});
