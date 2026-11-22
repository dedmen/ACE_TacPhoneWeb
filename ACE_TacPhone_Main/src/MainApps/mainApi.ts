// The non-panel surface of the built-in main app entry: the contract version,
// the init() replay of buffered host diagnostics and the `Host.Log` handler.
// Kept out of `main.tsx` so that file only exports component-shaped bindings
// (fast refresh); AppDirectory merges both modules back into one namespace.

import { TACPHONE_API_VERSION } from "@ace-tacphone/api";
import { registerHostOptions } from "../Backend/HostOptions";
import { t } from "../Backend/i18n";

/** Contract version this app was built against; checked by the host. */
export const apiVersion = TACPHONE_API_VERSION;

export type HostLogEntry = {
  level?: string;
  message?: string;
  time?: string;
};

/**
 * Emits one host-log entry to the page console and notifications.
 */
function emitHostLog(entry: HostLogEntry): void {
  const level = entry.level ?? "info";
  const body = entry.message ?? "";
  const prefix = entry.time ? `[${entry.time}] ` : "";
  const text = `[TacPhone host] ${prefix}${body}`;

  if (level === "error")
    console.error(text);
  else if (level === "warning")
    console.warn(text);
  else
    console.log(text);

  if ((level === "error" || level === "warning") && body) {
    try {
      window.TacPhone.notifications.show({
        title: level === "error" ? t('STR_ACE_Tacphone_Host_Log_ErrorTitle') : t('STR_ACE_Tacphone_Host_Log_WarningTitle'),
        body,
        duration: level === "error" ? 0 : 20_000,
      });
    } catch (error) {
      console.error("Could not show the TacPhone host log notification:", error);
    }
  }
}

/**
 * Host diagnostics arrive as `Host.Log` messages. Warnings (for example a
 * send to a browser connection that just closed) are only noisy in normal
 * play, so they are shown only while `GameInfo.debug` is true. This check is
 * in the web UI, so it also applies to a release web bundle running against a
 * debug game. Errors stay visible.
 */
export function showHostLog(entry: HostLogEntry): void {
  if ((entry.level ?? "info") === "warning") {
    void window.TacPhone.gameInfo.whenReady()
      .then(info => {
        if (info.debug)
          emitHostLog(entry);
      })
      .catch(() => {
        // No game info means no debug flag; keep normal play quiet.
      });

    return;
  }

  emitHostLog(entry);
}

export async function init(): Promise<void> {
  // The host's own options (audio volume + test sound) live in the same
  // Options panel as the apps'; register them once the stringtable is ready.
  registerHostOptions();

  // Replay diagnostics emitted before the page was ready. `GetHostLog` is
  // local-only, so the hosted page gets a "forbidden" object and ignores it.
  try {
    const entries = await window.TacPhone.networking.Request({ a: "main", c: "GetHostLog" });
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (entry && typeof entry === "object")
          showHostLog(entry as HostLogEntry);
      }
    }
  } catch (error) {
    console.log("TacPhone host log unavailable:", error);
  }
}
