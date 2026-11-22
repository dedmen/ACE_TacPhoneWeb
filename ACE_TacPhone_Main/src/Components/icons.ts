// Inline SVG path data for the shared icon set.
//
// Single source for icon names and geometry. Apps receive the `Icon`
// component through `window.TacPhone.components`; they must not import this
// file. Every icon uses a 24x24 viewBox, `currentColor` and a 1.5 px stroke.
//
// Only cross-app icons belong here. An icon used by a single app stays in
// that app's own source and is rendered with the `Icon` `path` prop.
//
// Paths are pure ASCII source. Keep them simple geometric strokes so they
// remain legible at 16 px on the in-game Chromium.

import type { IconName as ApiIconName } from "@ace-tacphone/api";

export const ICON_PATHS = {
    map: "M3 6 9 4l6 2 6-2v14l-6 2-6-2-6 2V6Zm6-2v14m6-12v14",
    gps: "M12 3v3m0 12v3M3 12h3m12 0h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
    layers: "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5",
    marker: "M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Zm0-9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    polyline: "m3 17 6-6 4 4 8-9M3 21h18",
    search: "M10 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 5",
    send: "m3 11 18-8-8 18-2-8-8-2Z",
    back: "m15 5-7 7 7 7",
    close: "M6 6l12 12M18 6 6 18",
    add: "M12 4v16M4 12h16",
    remove: "M4 12h16",
    settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm8.5 3-2.1-.6-.7-1.7 1.1-1.9-1.9-1.9-1.9 1.1-1.7-.7L12.7 3h-2.7l-.6 2.1-1.7.7-1.9-1.1-1.9 1.9 1.1 1.9-.7 1.7L3 11.3v2.7l2.1.6.7 1.7-1.1 1.9 1.9 1.9 1.9-1.1 1.7.7.6 2.1h2.7l.6-2.1 1.7-.7 1.9 1.1 1.9-1.9-1.1-1.9.7-1.7 2.1-.6v-2.7Z",
    signal: "M4 20v-4m5 4v-8m5 8V8m5 12V4",
    link: "M10 14a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1m-2 6a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1",
    warning: "M12 3 2 21h20L12 3Zm0 6v6m0 3v.5",
    check: "m4 12 5 5L20 6",
    "chevron-down": "m6 9 6 6 6-6",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2",
    user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9a8 8 0 0 1 16 0",
    group: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM2 20a6 6 0 0 1 12 0m2-6a5 5 0 0 1 6 5",
    radio: "M4 8h16v11H4V8Zm0 0 14-4M8 13h4m-4 3h8",
    antenna: "M12 21V9m0 0a4 4 0 1 0 0-6 4 4 0 0 0 0 6Zm-6 8 3-6m9 6-3-6",
    volume: "M4 10v4h4l5 4V6l-5 4H4Zm12-2a5 5 0 0 1 0 8m2-11a9 9 0 0 1 0 14",
    speaker: "M4 8h16v9H4V8Zm3 12h10",
    mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-7 9a7 7 0 0 0 14 0M12 19v3",
    power: "M12 3v9m5.5-6a8 8 0 1 1-11 0",
    route: "M4 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm16-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM7 16h6a4 4 0 0 0 4-4V7",
    battery: "M3 8h16v8H3V8Zm16 2h2v4h-2M6 11v2m3-2v2",
    lock: "M6 11h12v9H6v-9Zm3 0V8a3 3 0 0 1 6 0v3",
    copy: "M9 9h11v11H9V9ZM4 15V4h11",
    qr: "M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 0h2v2h-2v-2Zm4 0h2v6h-4m-2-4v4",
    package: "m12 3 8 4v10l-8 4-8-4V7l8-4Zm0 0v18M4 7l8 4 8-4",
    truck: "M3 7h10v9H3V7Zm10 3h4l3 3v3h-7v-6ZM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm11 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
    clipboard: "M8 5h8v3H8V5Zm-2 3h12v13H6V8Zm3 4h6m-6 4h6",
    pin: "M12 21s6-5.4 6-10a6 6 0 1 0-12 0c0 4.6 6 10 6 10Zm0-7a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    filter: "M3 5h18l-7 8v6l-4 2v-8L3 5Z",
    refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
} as const satisfies Record<ApiIconName, string>;

export type IconName = ApiIconName;
