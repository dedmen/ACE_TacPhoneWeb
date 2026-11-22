/**
 * Helpers for colours that must be computed in JavaScript: OpenLayers styles,
 * canvas art and inline SVG cannot read the `--tp-*` custom properties.
 *
 * The source palette is `window.TacPhone.theme.palette()`, which returns the
 * same frozen object while the display variant is unchanged, so a per-feature
 * call does not allocate.
 */

import { asString, fromString } from 'ol/color';

/** One palette colour with an explicit alpha, as an OpenLayers style string. */
export function withAlpha(color: string, alpha: number): string {
    const [red, green, blue] = fromString(color);
    return asString([red, green, blue, alpha]);
}
