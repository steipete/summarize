import { vi } from "vitest";

// Keep fixture requests in memory while exercising the normal redirect and address checks.
vi.mock(
  import("../../packages/core/src/content/transcript/providers/resource-fetch.js"),
  async (load) => {
    const { createTranscriptResourceFetch } = await load();
    const { markFetchAsDnsPinned } =
      await import("../../packages/core/src/content/fetch-capabilities.js");
    return {
      createTranscriptResourceFetch(fetchImpl, lookup) {
        const transport = markFetchAsDnsPinned(async (input, init) => fetchImpl(input, init));
        return createTranscriptResourceFetch(
          transport,
          lookup ?? (async () => [{ address: "93.184.216.34", family: 4 }]),
        );
      },
    };
  },
);
