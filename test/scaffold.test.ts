import { describe, expect, it } from "vitest";

describe("app scaffold", () => {
  it("uses the product name in its metadata", async () => {
    const layout = await import("@/app/layout");

    expect(layout.metadata.title).toBe("親師導航員");
  });
});
