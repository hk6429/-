import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PwaRegister } from "@/components/pwa-register";

describe("PWA registration", () => {
  afterEach(cleanup);

  it("registers the same-origin service worker after mounting", async () => {
    const register = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register },
    });

    render(<PwaRegister />);

    await waitFor(() => expect(register).toHaveBeenCalledWith("/sw.js"));
  });
});
