import { expect, type Locator, type Page } from "@playwright/test";

export const devicePassword = "teacher-passphrase";
export const workspaceToken =
  "e2e-workspace-token-that-is-long-enough-and-fake";

export type CapturedApiRequest = {
  method: string;
  pathname: string;
  body: unknown;
};

export type ApiMock = {
  captured: CapturedApiRequest[];
  deliveredEvents: CapturedApiRequest[];
  draftCalls: () => number;
  setEventsAvailable: (available: boolean) => void;
};

function readBody(postData: string | null): unknown {
  if (!postData) return null;
  try {
    return JSON.parse(postData) as unknown;
  } catch {
    return postData;
  }
}

export async function installApiMock(page: Page): Promise<ApiMock> {
  const captured: CapturedApiRequest[] = [];
  const deliveredEvents: CapturedApiRequest[] = [];
  let eventsAvailable = true;
  let draftCallCount = 0;

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    captured.push({
      method: request.method(),
      pathname,
      body: readBody(request.postData()),
    });

    if (pathname === "/api/drafts") {
      draftCallCount += 1;
      await route.abort("blockedbyclient");
      return;
    }

    if (pathname === "/api/workspaces" && request.method() === "POST") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ token: workspaceToken }),
      });
      return;
    }

    if (pathname === "/api/events" && request.method() === "POST") {
      if (!eventsAvailable) {
        await route.abort("internetdisconnected");
        return;
      }
      const body = readBody(request.postData()) as Record<string, unknown>;
      deliveredEvents.push({ method: request.method(), pathname, body });
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          eventId: body.eventId,
          category: body.category,
          status: body.status,
          followUpAt: body.followUpAt,
          clientUpdatedAt: body.clientUpdatedAt,
          createdAt: "2026-07-29T00:00:00.000Z",
          updatedAt: body.clientUpdatedAt,
          completedAt: null,
        }),
      });
      return;
    }

    if (
      /^\/api\/events\/[0-9a-f-]+$/i.test(pathname) &&
      request.method() === "PATCH"
    ) {
      if (!eventsAvailable) {
        await route.abort("internetdisconnected");
        return;
      }
      const body = readBody(request.postData()) as Record<string, unknown>;
      deliveredEvents.push({ method: request.method(), pathname, body });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          eventId: pathname.slice("/api/events/".length),
          category: "learning",
          status: body.status,
          followUpAt: body.followUpAt,
          clientUpdatedAt: body.clientUpdatedAt,
          createdAt: "2026-07-29T00:00:00.000Z",
          updatedAt: body.clientUpdatedAt,
          completedAt: null,
        }),
      });
      return;
    }

    await route.abort("blockedbyclient");
  });

  return {
    captured,
    deliveredEvents,
    draftCalls: () => draftCallCount,
    setEventsAvailable: (available) => {
      eventsAvailable = available;
    },
  };
}

export async function setupAndOpenHome(page: Page): Promise<void> {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "設定裝置密語" }),
  ).toBeVisible();
  await page.getByLabel("裝置密語", { exact: true }).fill(devicePassword);
  await page
    .getByLabel("確認裝置密語", { exact: true })
    .fill(devicePassword);
  await page.getByRole("button", { name: "設定裝置密語" }).click();
  await expect(
    page.getByRole("button", { name: "建立新的溝通事件" }),
  ).toBeVisible();
}

export async function enableAnonymousSync(page: Page): Promise<void> {
  await page.getByRole("button", { name: "啟用匿名同步" }).click();
  await expect(
    page.getByText(/資料模式：匿名同步已啟用/),
  ).toBeVisible();
}

export async function unlock(page: Page): Promise<void> {
  await expect(
    page.getByRole("heading", { name: "解鎖親師導航員" }),
  ).toBeVisible();
  await page.getByLabel("裝置密語", { exact: true }).fill(devicePassword);
  await page.getByRole("button", { name: "解鎖" }).click();
  await expect(page.getByRole("heading", { name: "親師導航員" })).toBeVisible();
}

export async function enterSafeCaseToDrafts(
  page: Page,
  facts = "學生連續兩天未交作業",
): Promise<void> {
  await page.getByRole("button", { name: "建立新的溝通事件" }).click();
  await page.getByLabel("可觀察事實").fill(facts);
  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByLabel("LINE").check();
  await page.getByLabel("共同合作").check();
  await page.getByLabel("學習").check();
  await page.getByLabel("希望形成的合作行動").fill("一起安排補交時間");
  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByLabel("我已確認匿名內容").check();
  await page.getByRole("button", { name: "產生溝通草稿" }).click();
  await expect(
    page.getByRole("heading", { name: "選擇並編輯草稿" }),
  ).toBeVisible();
}

export async function finishFollowUp(page: Page): Promise<void> {
  await page.getByRole("button", { name: "協作版" }).click();
  await page.getByRole("button", { name: "已聯絡，記錄結果" }).click();
  await page.getByLabel("聯絡結果").selectOption("consensus");
  await page.getByLabel("家長回應").fill("家長願意一起確認");
  await page.getByLabel("雙方約定").fill("本週完成待辦");
  await page.getByLabel("老師下一步").fill("下週再確認");
  await page.getByLabel("追蹤日期").fill("2026-08-15");
  await page.getByRole("button", { name: "完成本次紀錄" }).click();
  await expect(page.getByRole("heading", { name: "親師導航員" })).toBeVisible();
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);

  const viewport = page.viewportSize();
  if (!viewport) throw new Error("viewport unavailable");
  const controls = page.locator("button, input, textarea, select");
  for (let index = 0; index < (await controls.count()); index += 1) {
    const control = controls.nth(index);
    if (!(await control.isVisible())) continue;
    const box = await control.boundingBox();
    expect(box, `control ${index} has a box`).not.toBeNull();
    if (!box) continue;
    expect(box.x, `control ${index} left edge`).toBeGreaterThanOrEqual(-1);
    expect(
      box.x + box.width,
      `control ${index} right edge`,
    ).toBeLessThanOrEqual(viewport.width + 1);
  }
}

export async function tap(page: Page, locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error("touch target is not visible");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}
