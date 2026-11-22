// The app option keys of the Logistics app (plan section 7.6), shared by the
// app entry (`main.tsx`, which registers the schema) and the panel (which
// writes the role). L-4: its own module, so neither depends on the other
// through the entry module.

/**
 * Keys of the Logistics options registered with the host. The values are
 * stored-option wire strings: changing one would silently lose the user's
 * stored choice.
 */
export const LOGISTICS_OPTION_KEYS = {
    role: 'role',
} as const;
