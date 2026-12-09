export const SUMMARIZE_CONTEXT_MENU_ID = "summarize-page";

export type ContextMenuTarget = { id: number; url: string };

type MenuSession = { windowId: number; panelOpen: boolean };

export function createContextMenuController<Session extends MenuSession>(options: {
  openPanel: (windowId: number) => Promise<void>;
  getSession: (windowId: number) => Session | null;
  getActiveTab: (windowId: number) => Promise<chrome.tabs.Tab | null>;
  canSummarizeUrl: (url: string | undefined) => boolean;
  summarize: (session: Session, target: ContextMenuTarget) => void;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const pending = new Map<number, ContextMenuTarget & { expiresAt: number }>();

  function consume(session: Session, onSkipped: () => void = () => {}): boolean {
    const target = pending.get(session.windowId);
    if (!target) return false;
    pending.delete(session.windowId);
    if (target.expiresAt < now()) return false;
    void options
      .getActiveTab(session.windowId)
      .then((tab) => {
        if (tab?.id === target.id && tab.url === target.url) {
          options.summarize(session, target);
        } else {
          onSkipped();
        }
      })
      .catch(onSkipped);
    return true;
  }

  function click(tab: chrome.tabs.Tab): void {
    if (typeof tab.id !== "number" || !tab.url || !options.canSummarizeUrl(tab.url)) return;
    const target = { id: tab.id, url: tab.url, expiresAt: now() + 30_000 };
    pending.set(tab.windowId, target);
    // Call the browser API before awaiting anything: opening a panel needs the click's user gesture.
    let opening: Promise<void>;
    try {
      opening = options.openPanel(tab.windowId);
    } catch {
      pending.delete(tab.windowId);
      return;
    }
    void opening.then(
      () => {
        const session = options.getSession(tab.windowId);
        if (session?.panelOpen) consume(session);
      },
      () => {
        if (pending.get(tab.windowId) === target) pending.delete(tab.windowId);
      },
    );
  }

  return {
    click,
    consume,
    forgetTab(tabId: number) {
      for (const [windowId, target] of pending) {
        if (target.id === tabId) pending.delete(windowId);
      }
    },
  };
}
