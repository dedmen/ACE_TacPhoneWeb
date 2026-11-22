/** Joins truthy class names; the kit never depends on a CSS-in-JS runtime. */
export function cx(...parts: Array<string | false | null | undefined>): string {
    return parts.filter((part): part is string => Boolean(part)).join(" ");
}
