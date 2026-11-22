/**
 * OpenLayers style builders for the marker layers.
 *
 * Builds the per-feature icon and polyline styles used by
 * MarkerLayerManager. The manager keeps the channel dimming, marker
 * config and texture cache; the builders reach them through the back
 * reference. The color helpers are shared with the manager's debug
 * snapshot and property application.
 */

import type { FeatureLike } from 'ol/Feature';
import LineString from 'ol/geom/LineString';
import { Style, Icon, Text, Fill, Stroke } from 'ol/style';
import { shared as iconImageCache } from 'ol/style/IconImageCache';
import { NAMED_CSS_COLORS, markerColorToOpaqueCss, markerLabelColor } from './MarkerColorUtils';
import { isShapeMarker } from './ShapeGeometry';
import type { MarkerLayerManager } from './MarkerLayers';

// Custom RGBA drags create a tinted icon per color, and OpenLayers caches each
// by texture + color. Keep that cache bounded so a long drag cannot accumulate
// thousands of tinted canvases; styles already in use keep their reference.
iconImageCache.setSize(256);

/** Unknown marker types already reported, so the upsert loop warns once each. */
const warnedUnknownMarkerTypes = new Set<string>();

/** Alpha component of a resolved CSS color, used for the debug opacity. */
export function colorAlpha(color: string): number {
    if (/^#[0-9a-f]{8}$/i.test(color)) {
        return parseInt(color.slice(7, 9), 16) / 255;
    }

    const rgba = /^rgba\([^,]+,[^,]+,[^,]+,([^)]+)\)$/.exec(color);
    if (rgba) {
        const value = Number(rgba[1]);
        // Clamp like PolylineDrawing's twin: a malformed color must not push
        // the debug opacity above 1 or below 0.
        return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
    }

    return 1;
}

export function applyAlphaToColor(color: string, alpha: number): string {
    const effectiveAlpha = Number.isFinite(alpha) ? alpha : 1;
    if (effectiveAlpha === 1) {
        return color;
    }

    // Hex colors from the game are #rrggbbaa. Strokes have no separate opacity,
    // so the marker alpha has to be part of the stroke color.
    if (color.startsWith('#') && color.length === 7) {
        const r = parseInt(color.slice(1, 3), 16);
        const g = parseInt(color.slice(3, 5), 16);
        const b = parseInt(color.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${effectiveAlpha})`;
    }

    if (color.startsWith('#') && color.length === 9) {
        const r = parseInt(color.slice(1, 3), 16);
        const g = parseInt(color.slice(3, 5), 16);
        const b = parseInt(color.slice(5, 7), 16);
        // A hex color may already carry alpha (CfgMarkerColors is #rrggbbaa, and
        // an 8-digit custom color keeps its own alpha); multiply, never replace.
        const baseAlpha = parseInt(color.slice(7, 9), 16) / 255;
        return `rgba(${r}, ${g}, ${b}, ${baseAlpha * effectiveAlpha})`;
    }

    if (color.startsWith('rgba')) {
        return color.replace(
            /rgba\(([^,]+),([^,]+),([^,]+),([^)]+)\)/,
            (_match, r, g, b, alphaPart) => `rgba(${r},${g},${b},${Number(alphaPart) * effectiveAlpha})`,
        );
    }

    if (color.startsWith('rgb(')) {
        return color.replace(/rgb\(([^,]+),([^,]+),([^,]+)\)/, `rgba($1,$2,$3,${effectiveAlpha})`);
    }

    // Named CSS colors (e.g. a marker type's black `color[]`) would otherwise
    // fall through unchanged and lose the dimming of inactive channels.
    const named = NAMED_CSS_COLORS[color.trim().toLowerCase()];
    if (named) {
        return `rgba(${named[0]}, ${named[1]}, ${named[2]}, ${effectiveAlpha})`;
    }

    return color;
}

/**
 * Mutable style objects for a marker's dynamic style, created once per
 * (feature, base style) pair and mutated on every render: the style function
 * runs per frame, and a fresh Text or style clone per frame is pure churn.
 */
interface DynamicStyleCache {
    /** The base style this cache was built for; a new baseStyle invalidates it. */
    baseStyle: Style;
    /** The label Text attached to the base style; null until a label appears. */
    text: Text | null;
    /** The shadow clone drawn behind the marker; null until one is needed. */
    shadow: Style | null;
}

export class MarkerStyles {
    private readonly m: MarkerLayerManager;

    /** Per-feature dynamic style cache, garbage-collected with the feature. */
    private readonly styleCaches = new WeakMap<FeatureLike, DynamicStyleCache>();

    /** Last alpha baked into each shape style's fill and stroke colors. */
    private readonly shapeAlphas = new WeakMap<Style, number>();

    constructor(m: MarkerLayerManager) {
        this.m = m;
    }

    public dynamicIconStyleFunction = (feature: FeatureLike, resolution: number) => {
        // Each feature owns its base style. Anything that changes per update is
        // baked into that style in createFeatureStyle; only render-time values
        // are applied here.

        const baseStyle = feature.get('baseStyle') as Style;
        if (!baseStyle) {
            return baseStyle;
        }

        const geometry = feature.getGeometry();
        if (geometry instanceof LineString) {
            // The line color (including marker alpha) is baked into this
            // feature's own style when it is created/updated.
            return baseStyle;
        }

        // Everything we can dynamically solve here, is slower (updated every render, instead of once at marker creation), but we don't fill the style cache with lots of crap

        const rotationInRadians = (feature.get('dir') || 0) * (Math.PI / 180);
        const rawAlpha = feature.get('alpha') as number | undefined;
        const markerAlpha = (Number.isFinite(rawAlpha) ? rawAlpha as number : 1)
            * this.m.getChannelDim(feature.get('channel'));
        // A custom `#(r,g,b,a)` color keeps its alpha in the resolved CSS color.
        // OpenLayers cannot express that through the icon tint (a translucent
        // tint washes the icon toward white), so apply it as icon opacity. That
        // also fades the cloned shadow style, which copies the opacity.
        const rawColorAlpha = feature.get('colorAlpha') as number | undefined;
        const colorAlphaValue = Number.isFinite(rawColorAlpha)
            ? Math.max(0, Math.min(1, rawColorAlpha as number))
            : 1;
        const alpha = markerAlpha * colorAlphaValue;

        if (isShapeMarker(feature.get('shape'))) {
            // Shape markers carry no icon, label or shadow. OpenLayers has no
            // per-feature style opacity and its pattern tint cannot carry
            // alpha, so the alpha is baked into the fill and stroke colors;
            // re-bake only when the product (marker alpha, channel dim,
            // custom-colour alpha) actually changes. Returning here also
            // keeps the label path's `32 * size[0]` offset out of the mix,
            // which for a shape would be computed in metres and fly the text
            // off-screen.
            const last = this.shapeAlphas.get(baseStyle);
            if (last !== alpha) {
                this.shapeAlphas.set(baseStyle, alpha);
                const resolved = (feature.get('resolvedColor') as string | undefined) ?? '';
                this.applyShapeColors(feature, baseStyle, markerColorToOpaqueCss(resolved), alpha);
            }
            return baseStyle;
        }

        const size = feature.get('size') as [number, number];
        const shadow = feature.get('shadow') as boolean;
        const elevated = feature.get('elevated') === true;


        // The label and shadow objects are created once and mutated below:
        // this function runs on every render, so a fresh Text, Fill or clone
        // per frame is pure allocation churn. A new baseStyle (rebuilt on
        // upsert) invalidates the cache.
        let cache = this.styleCaches.get(feature);
        if (!cache || cache.baseStyle !== baseStyle) {
            cache = { baseStyle, text: null, shadow: null };
            this.styleCaches.set(feature, cache);
        }

        // Try to replicate Arma's text zooming size behavior
        let zoom = 1 / resolution;
        if (zoom > 1.5)
            zoom = 1.5;
        if (zoom < 0.5)
            zoom = 0.5;

        const labelText = feature.get('label');

        if (labelText !== '')
        {
            let text = cache.text;
            if (!text) {
                // The resolved color is stored on the feature when its style
                // is created; Icon.getColor() may return an OL Color object
                // instead of a CSS string, which used to force every label to
                // white.
                text = new Text({
                    font: `normal bold condensed 24px "Roboto", sans-serif`,
                    fill: new Fill({}),
                    declutterMode: "declutter",
                    textAlign: "left",
                });
                cache.text = text;
            }

            text.setText(labelText);
            // The label sits to the right of the icon; the offset is half
            // the icon's rendered width plus a fixed gap, so it scales with
            // the horizontal icon size.
            text.setOffsetX(size ? 32 * size[0] : 32);
            text.setScale(zoom);
            text.getFill()?.setColor(applyAlphaToColor(
                markerLabelColor(feature.get('resolvedColor') as string | undefined),
                markerAlpha,
            ));

            baseStyle.setText(text);
        }

        baseStyle.getImage()?.setRotation(rotationInRadians);
        baseStyle.getImage()?.setOpacity(alpha);
        baseStyle.getImage()?.setScale(size);


        if (shadow || elevated)
        {
            // One cloned style drawn behind the marker. It never carries the
            // label, otherwise the text would be rendered twice.
            if (!cache.shadow) {
                cache.shadow = baseStyle.clone();
                cache.shadow.setText(new Text({ text: '' }));
            }
            const subShadow = cache.shadow;

            // The cached clone must track the base icon (texture load,
            // rotation, size, opacity); the historic per-frame clone picked
            // all of that up for free.
            const baseImage = baseStyle.getImage() as Icon | undefined;
            const shadowImage = subShadow.getImage() as Icon | undefined;
            if (baseImage && shadowImage) {
                const baseSrc = baseImage.getSrc();
                if (baseSrc !== undefined && baseSrc !== shadowImage.getSrc()) {
                    shadowImage.setSrc(baseSrc);
                }
                shadowImage.setRotation(rotationInRadians);
                shadowImage.setOpacity(alpha);
                shadowImage.setScale(size);
            }

            // OpenLayers applies the displacement in screen pixels, not
            // icon-local ones, so scale it with the icon size to keep the
            // shadow offset proportional.
            const [sx, sy] = size ?? [1, 1];

            if (elevated) {
                // A lifted marker always gets a shadow, even when its type has
                // none, so the drag target reads as "picked up".
                shadowImage?.setDisplacement([5 * sx, -5 * sy]);
                (shadowImage as Icon).setColor('rgba(0, 0, 0, 0.55)');
            } else {
                shadowImage?.setDisplacement([3 * sx, -3 * sy]);
                (shadowImage as Icon).setColor('rgba(0, 0, 0, 0.8)');
            }

            return [
                subShadow,
                baseStyle
            ];
        }

        return baseStyle;
    };

    /**
     * Bakes the effective alpha into a shape style's fill and stroke. The
     * solid fill and stroke take the alpha in their color; the pattern fill
     * uses a pre-tinted tile with color and alpha baked in, because OL's
     * pattern tint multiplies the color but always yields an opaque tile.
     */
    private applyShapeColors(feature: FeatureLike, style: Style, opaqueColor: string, alpha: number): void {
        const fill = style.getFill();
        const brushName = (feature.get('brush') as string | undefined) ?? '';
        const tile = this.m.getCachedBrushTile(brushName, opaqueColor, alpha);

        if (fill) {
            if (tile) {
                // The tile already carries color and alpha; a tint here
                // would multiply them a second time.
                fill.setColor({ src: tile });
            } else {
                fill.setColor(applyAlphaToColor(opaqueColor, alpha));
                // Build the tinted tile in the background; the manager
                // refreshes the sources when it lands, and the swap below
                // runs only if this alpha is still the current one.
                void this.m.loadBrushTile(brushName, opaqueColor, alpha).then((url) => {
                    if (!this.m.destroyed && url && this.shapeAlphas.get(style) === alpha) {
                        this.applyShapeColors(feature, style, opaqueColor, alpha);
                    }
                }).catch(() => {
                    // Keep the solid tint fill.
                });
            }
        }

        style.getStroke()?.setColor(applyAlphaToColor(opaqueColor, alpha));
    }

    public createFeatureStyle(
        type: string,
        shape: string,
        color: string,
        _size: string | [number, number],
        alpha: number,
        channel: number = this.m.activeChannelId,
        brushName: string = '',
    ): Style {

        if (shape === 'POLYLINE' || shape === 'polyline') {
            var lineColor = this.m.resolveColorFor(type, color);
            var strokeWidth = 2;

            // Styles are per-feature, so applying the alpha here cannot leak
            // into another polyline and is restored when alpha becomes 1.
            return new Style({
                stroke: new Stroke({
                    color: applyAlphaToColor(lineColor, alpha * this.m.getChannelDim(channel)),
                    width: strokeWidth,
                }),
            });
        }

        // Shape markers render as filled polygons, never as icons: the
        // branch comes before the icon code so an unknown type on a shape
        // marker cannot trigger the spinner icon or the "Unknown marker
        // type" warning.
        if (isShapeMarker(shape)) {
            // The fill and stroke carry the marker alpha, channel dim and
            // custom-colour alpha baked into the color: OpenLayers has no
            // per-feature style opacity. dynamicIconStyleFunction re-bakes
            // the colors whenever that product changes, and the first render
            // triggers the brush tile load (solid tint until it lands).
            const resolvedColor = this.m.resolveColorFor(type, color);
            const fillColor = markerColorToOpaqueCss(resolvedColor);
            const initialAlpha = alpha * this.m.getChannelDim(channel)
                * colorAlpha(resolvedColor);
            const shapeStyle = new Style({
                fill: new Fill({ color: applyAlphaToColor(fillColor, initialAlpha) }),
            });

            // The border is a per-brush flag, drawn in the marker colour.
            if (this.m.markerBrushes.get(brushName)?.drawBorder !== 0) {
                shapeStyle.setStroke(new Stroke({
                    color: applyAlphaToColor(fillColor, initialAlpha),
                    width: 2,
                }));
            }

            this.shapeAlphas.set(shapeStyle, initialAlpha);
            return shapeStyle;
        }

        var markerIcon = new Icon({
                // Placeholder spinner image
                src: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA1MCA1MCIgd2lkdGg9IjUwIiBoZWlnaHQ9IjUwIj4KICA8c3R5bGU+CiAgICAuc3Bpbm5lciB7CiAgICAgIGFuaW1hdGlvbjogcm90YXRlIDJzIGxpbmVhciBpbmZpbml0ZTsKICAgICAgdHJhbnNmb3JtLW9yaWdpbjogY2VudGVyIGNlbnRlcjsKICAgIH0KICAgIC5wYXRoIHsKICAgICAgc3Ryb2tlOiAjM2I4MmY2OwogICAgICBzdHJva2UtbGluZWNhcDogcm91bmQ7CiAgICAgIGFuaW1hdGlvbjogZGFzaCAxLjVzIGVhc2UtaW4tb3V0IGluZmluaXRlOwogICAgfQogICAgQGtleWZyYW1lcyByb3RhdGUgewogICAgICAxMDAlIHsgdHJhbnNmb3JtOiByb3RhdGUoMzYwZGVnKTsgfQogICAgfQogICAgQGtleWZyYW1lcyBkYXNoIHsKICAgICAgMCUgewogICAgICAgIHN0cm9rZS1kYXNoYXJyYXk6IDEsIDE1MDsKICAgICAgICBzdHJva2UtZGFzaG9mZnNldDogMDsKICAgICAgfQogICAgICA1MCUgewogICAgICAgIHN0cm9rZS1kYXNoYXJyYXk6IDkwLCAxNTA7CiAgICAgICAgc3Ryb2tlLWRhc2hvZmZzZXQ6IC0zNTsKICAgICAgfQogICAgICAxMDAlIHsKICAgICAgICBzdHJva2UtZGFzaGFycmF5OiA5MCwgMTUwOwogICAgICAgIHN0cm9rZS1kYXNob2Zmc2V0OiAtMTI0OwogICAgICB9CiAgICB9CiAgPC9zdHlsZT4KICA8Y2lyY2xlIGNsYXNzPSJzcGlubmVyIiBjeD0iMjUiIGN5PSIyNSIgcj0iMjAiIGZpbGw9Im5vbmUiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlPSIjZTJlOGYwIiAvPgogIDxjaXJjbGUgY2xhc3M9InNwaW5uZXIgcGF0aCIgY3g9IjI1IiBjeT0iMjUiIHI9IjIwIiBmaWxsPSJub25lIiBzdHJva2Utd2lkdGg9IjQiIC8+Cjwvc3ZnPg==",
                anchor: [0.5, 0.5], // Centers horizontal axis, anchors bottom vertical axis
                scale: 1,
                crossOrigin: 'anonymous',
                // Icons must stay out of the declutter tree: a feature with a
                // marker shadow returns two styles (shadow + icon) at the same
                // position, and OpenLayers would otherwise declutter the icon
                // (and the label rendered with it) away, leaving only the
                // black shadow. Labels still declutter on their own.
                declutterMode: 'none',
            });

        var resStyle = new Style({
            image: markerIcon,
        });


        /// Texture from main type

        var typeResolved = this.m.markerTypes.get(type);

        if (typeResolved == null) {
            // One warning per unknown type: upserts re-run this style for every
            // position update, so an unguarded warn spams the console.
            if (!warnedUnknownMarkerTypes.has(type)) {
                warnedUnknownMarkerTypes.add(type);
                console.warn(`Unknown marker type "${type}"`);
            }
            return resStyle;
        }

        var cachedTexture = this.m.markerTextures.get(typeResolved.icon);
        if (typeof cachedTexture === 'string') {
            markerIcon.setSrc(cachedTexture);
        } else {
            this.m.loadMarkerIcon(typeResolved.icon).then((iconData) => {
                if (!this.m.destroyed) {
                    markerIcon.setSrc(iconData);
                }
            }).catch(() => {
                // Keep the placeholder spinner if the icon could not be loaded
            });
        }

        // `color` is a CfgMarkerColors class name, or empty for the marker type's
        // own color. markerColors is keyed by class name, not by a hex value.
        // The custom color's alpha is applied as icon opacity (see
        // dynamicIconStyleFunction); the tint itself stays opaque.
        markerIcon.setColor(markerColorToOpaqueCss(this.m.resolveColorFor(type, color)));
        return resStyle;
    }
}