export type ViewerOptions<Elements> = {
  elements: Elements;
  getToken: () => string;
  isActive: () => boolean;
  fetchImpl?: typeof fetch;
};

export function readViewerLimit(
  input: HTMLInputElement,
  min: number,
  max: number,
  fallback: number,
) {
  const value = Number(input.value);
  const limit = Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
  input.value = String(limit);
  return limit;
}

export async function viewerError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error || `${response.status} ${response.statusText}`;
}

export function createViewerRefresh(
  { refreshBtn, autoEl }: { refreshBtn: HTMLButtonElement; autoEl: HTMLInputElement },
  isActive: () => boolean,
  load: (auto: boolean) => Promise<void>,
) {
  let autoTimer = 0;
  let loading = false;
  let queued = false;

  // Many changes during a slow request need just one follow-up with current inputs.
  async function refresh({ auto = false }: { auto?: boolean } = {}) {
    if (loading) {
      queued = true;
      return;
    }
    if (!isActive()) return;
    loading = true;
    queued = false;
    try {
      await load(auto);
    } finally {
      loading = false;
      if (queued && isActive()) void refresh({ auto: true });
    }
  }

  function stopAuto() {
    if (autoTimer) window.clearInterval(autoTimer);
    autoTimer = 0;
  }

  function startAuto() {
    stopAuto();
    autoTimer = window.setInterval(() => {
      if (isActive()) void refresh({ auto: true });
    }, 2000);
  }

  refreshBtn.addEventListener("click", () => void refresh());
  return {
    refresh,
    startAuto,
    stopAuto,
    handleTabActivated() {
      void refresh();
      if (autoEl.checked) startAuto();
    },
    handleTabDeactivated: stopAuto,
    handleTokenChanged() {
      if (isActive()) void refresh();
      else queued = true;
    },
  };
}
