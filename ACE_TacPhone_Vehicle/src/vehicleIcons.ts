// Vehicle app's own icon geometry: the eight control-tile icons are specific
// to this app, so they stay here instead of the host's shared icon set.
// Rendered through the host `Icon` component's `path` prop (24x24 viewBox,
// `currentColor`, 1.5 px stroke — same contract as the shared set).

export const VEHICLE_ICONS = {
    engine: "M4 9h3l2-3h7v3h4v6h-4v3H9l-2-3H4V9Zm5 2v3m4-3v3",
    gear: "M12 3v4m0 10v4M3 12h4m10 0h4M6 6l3 3m6 6 3 3M18 6l-3 3m-6 6-3 3M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
    hook: "M12 3v12m0 0a4 4 0 1 1-4 4m4-4a4 4 0 1 0 4 4M8 3h8",
    sensor: "M12 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-4-4a6 6 0 0 1 8 0M6 6a9 9 0 0 1 12 0",
    light: "M12 2a7 7 0 0 0-4 12.7c.6.4 1 1.1 1 1.8V17h6v-.5c0-.7.4-1.4 1-1.8A7 7 0 0 0 12 2ZM10 20h4m1 2h-2",
    beacon: "M7 15a5 5 0 0 1 10 0ZM5 15h14M12 7.5V5M8.5 11 6.8 9.2M15.5 11l1.8-1.8",
    hover: "M4 12h4M16 12h4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
    brake: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM12 5v4.5M12 14.5V19M5 12h4.5M14.5 12H19",
} as const;

export type VehicleIconName = keyof typeof VEHICLE_ICONS;
