import { daemonFetch } from "../../lib/daemon-fetch";
import { isDaemonTimeout, probeDaemon } from "../../lib/daemon-probe";
import { getDaemonOrigin } from "../../lib/daemon-url";
import { setText as setUiText, message as uiMessage, type LocalizedText } from "../../lib/i18n";

function formatDaemonConnectionError(err: unknown) {
  if (isDaemonTimeout(err)) return uiMessage("error.daemonTimeout");
  const message = err instanceof Error ? err.message.trim() : "";
  const lower = message.toLowerCase();
  if (
    lower.includes(
      /* i18n-ignore: Chrome extension messaging diagnostic. */ "receiving end does not exist",
    ) ||
    lower.includes(
      /* i18n-ignore: Chrome extension messaging diagnostic. */ "extension context invalidated",
    ) ||
    lower.includes(/* i18n-ignore: Chrome extension messaging diagnostic. */ "message port closed")
  ) {
    return uiMessage("extension.context.stale.reload.the.extension.then.reopen.the.side.panel");
  }
  if (
    lower.includes(/* i18n-ignore: Chrome native-messaging diagnostic. */ "host exited") ||
    lower.includes(/* i18n-ignore: Chrome native-messaging diagnostic. */ "host has exited") ||
    lower.includes(
      /* i18n-ignore: Chrome native-messaging diagnostic. */ "connection closed unexpectedly",
    )
  ) {
    return uiMessage(
      "native.host.exited.run.summarize.daemon.status.and.check.summarize.logs.daemon.err.log",
    );
  }
  if (
    lower.includes(
      /* i18n-ignore: Chrome native-messaging diagnostic. */ "failed to start native messaging host",
    )
  ) {
    return uiMessage(
      "native.host.failed.to.start.rerun.the.install.command.and.verify.launcher.permissions",
    );
  }
  if (
    lower.includes(
      /* i18n-ignore: Chrome native-messaging diagnostic. */ "error when communicating with the native messaging host",
    )
  ) {
    return uiMessage(
      "native.host.communication.failed.run.summarize.daemon.status.and.check.summarize.logs.daemon.err.log",
    );
  }
  if (
    lower.includes(
      /* i18n-ignore: Chrome native-messaging diagnostic. */ "specified native messaging host not found",
    ) ||
    lower.includes(
      /* i18n-ignore: Chrome native-messaging diagnostic. */ "native messaging host not found",
    ) ||
    lower.includes(
      /* i18n-ignore: Chrome native-messaging diagnostic. */ "no such native application",
    ) ||
    lower.includes(
      /* i18n-ignore: Chrome native-messaging diagnostic. */ "specified native messaging host is forbidden",
    )
  ) {
    return uiMessage("native.host.unavailable.rerun.the.install.command.then.reload.the.extension");
  }
  if (lower.includes("permission")) {
    return uiMessage("local.companion.permission.missing.enable.it.in.runtime.settings");
  }
  return uiMessage(
    "daemon.unreachable.run.summarize.daemon.status.verify.the.port.then.reload.the.extension",
  );
}

export function createDaemonStatusChecker({
  statusEl,
  fetchImpl = daemonFetch,
  getExtensionVersion,
  isDaemonMode = () => true,
}: {
  statusEl: HTMLDivElement;
  fetchImpl?: typeof fetch;
  getExtensionVersion: () => string;
  isDaemonMode?: () => boolean;
}) {
  const setDaemonStatus = (text: LocalizedText, state?: "ok" | "warn" | "error") => {
    const textEl = statusEl.querySelector<HTMLElement>(".daemonStatus__text");
    if (textEl) {
      setUiText(textEl, text);
    } else {
      setUiText(statusEl, text);
    }
    if (state) {
      statusEl.dataset.state = state;
    } else {
      delete statusEl.dataset.state;
    }
  };

  let daemonCheckId = 0;

  const setBrowserStatus = () => {
    daemonCheckId += 1;
    setDaemonStatus(
      uiMessage("daemon.runtime.off.choose.daemon.for.ai.or.media.to.connect"),
      "warn",
    );
  };

  const checkDaemonStatus = async (token: string) => {
    if (!isDaemonMode()) {
      setBrowserStatus();
      return;
    }
    daemonCheckId += 1;
    const checkId = daemonCheckId;
    const trimmedToken = token.trim();
    if (!trimmedToken) {
      setDaemonStatus(uiMessage("daemon.addToken"), "warn");
      return;
    }

    setDaemonStatus(uiMessage("checking.daemon"));

    try {
      const origin = await getDaemonOrigin();
      const res = await probeDaemon(fetchImpl, `${origin}/health`, { readVersion: true });
      if (checkId !== daemonCheckId) return;
      if (!res.ok) {
        setDaemonStatus(
          uiMessage("daemon.httpError", { code: String(res.status), status: res.statusText }),
          "error",
        );
        return;
      }
      const daemonVersion = res.version;
      const extVersion = getExtensionVersion();

      try {
        const ping = await probeDaemon(fetchImpl, `${origin}/v1/ping`, { token: trimmedToken });
        if (checkId !== daemonCheckId) return;
        if (!ping.ok) {
          setDaemonStatus(
            uiMessage("daemon.authProblem", {
              version: daemonVersion,
              hasVersion: Boolean(daemonVersion),
              kind: ping.status === 401 || ping.status === 403 ? "token" : "auth",
            }),
            "warn",
          );
          return;
        }
      } catch (error) {
        if (checkId !== daemonCheckId) return;
        if (isDaemonTimeout(error)) {
          setDaemonStatus(uiMessage("error.daemonTimeout"), "warn");
          return;
        }
        setDaemonStatus(
          uiMessage("daemon.authProblem", {
            version: daemonVersion,
            hasVersion: Boolean(daemonVersion),
            kind: "auth",
          }),
          "warn",
        );
        return;
      }

      if (daemonVersion && extVersion && daemonVersion !== extVersion) {
        setDaemonStatus(
          uiMessage("daemon.versionMismatch", { version: daemonVersion, extension: extVersion }),
          "warn",
        );
        return;
      }

      setDaemonStatus(
        uiMessage("daemon.connected", {
          version: daemonVersion,
          hasVersion: Boolean(daemonVersion),
        }),
        "ok",
      );
    } catch (error) {
      if (checkId !== daemonCheckId) return;
      setDaemonStatus(formatDaemonConnectionError(error), "error");
    }
  };

  return { checkDaemonStatus, setBrowserStatus, setDaemonStatus };
}
