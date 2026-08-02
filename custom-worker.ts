// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore OpenNext generates this module during the Cloudflare build.
import handler from "./.open-next/worker.js";

import { runScheduledRetention } from "./src/lib/server/retention";

type ScheduledController = {
  scheduledTime: number;
};

type CustomWorker = {
  fetch: typeof handler.fetch;
  scheduled(event: ScheduledController): Promise<void>;
};

export default {
  fetch: handler.fetch,

  async scheduled(event) {
    await runScheduledRetention(event.scheduledTime);
  },
} satisfies CustomWorker;
