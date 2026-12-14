import { LocalTileServer, type AttributionRule, type TileProvider } from '@mapconductor/js-sdk-core';
import { PMTilesSources } from '../vendor/vectortile/dist/index.js';

// The non-UI half of react-vectortile's VectorTileLayer: the module-private
// helpers of VectorTileLayer.tsx, moved here so the React and Vue layers share
// them (the PMTiles route counts in particular are shared state). Text
// unchanged apart from `export`.

/**
 * The `attribution` of every source in a style object, without duplicates.
 * A URL string cannot be read here; the map credits those sources itself.
 */
export function styleAttributions(style: string | object): AttributionRule[] {
    if (typeof style === 'string') return [];
    const sources = (style as { sources?: Record<string, { attribution?: unknown }> }).sources;
    if (!sources) return [];
    const seen = new Set<string>();
    for (const source of Object.values(sources)) {
        const attribution = source?.attribution;
        if (typeof attribution === 'string' && attribution.trim() !== '') seen.add(attribution);
    }
    return [...seen].map((attribution) => ({ attribution }));
}

/**
 * The style as text, fetched when it is a URL.
 *
 * Only `rules` needs this: without them the document is handed to the
 * renderer untouched and it does its own fetching. The rule for telling a
 * URL from a document is the renderer's, so both agree.
 */
export async function styleText(style: string | object): Promise<string> {
    if (typeof style === 'object') return JSON.stringify(style);
    if (/^\s*\{/.test(style)) return style;
    const response = await fetch(style);
    if (!response.ok) throw new Error(`style fetch failed: ${response.status} ${style}`);
    return response.text();
}

/**
 * How long a layer being replaced stays up.
 *
 * Replacing a raster layer's source URL is implemented as remove-then-add, so
 * the layer vanishes for as long as the new source takes to fetch its first
 * tiles. Mounting the replacement alongside and dropping the old one a moment
 * later hands over instead. No signal says a raster source has drawn, so this
 * is a window rather than a wait: too short brings the flash back, too long
 * leaves two layers stacked, which costs a moment of overdraw and nothing else.
 *
 * Matches `HANDOVER_MS` in android-vectortile.
 */
export const HANDOVER_MS = 900;

/**
 * How long a served archive outlives the layer that showed it: longer than
 * the grace period `VectorStyleSupport.clearStyle` waits before restoring
 * the map's own design.
 */
export const PMTILES_RELEASE_MS = 1_000;

/** Archives served to maps that draw a style themselves, by route. */
const pmtilesRoutes = new Map<string, number>();

/**
 * `style` with its PMTiles sources served from the local tile server, for a
 * map that draws the style itself.
 *
 * A route per archive, named after the archive rather than after this layer:
 * the style handed over has to be the same text every time the same style is
 * shown, or a map that rebuilds on a design change would remount this layer
 * by the change it caused, and do so without end. Layers showing the same
 * archive share the route, and the last one to go takes it down.
 *
 * Tiles go out as stored MVT. Where the archive has none, the answer is an
 * empty tile -- which every map reads as "nothing here" -- rather than the
 * tile server's transparent picture, which is not a vector tile.
 */
export async function servePMTiles(
    style: string | object,
    headers: Record<string, string> | undefined,
    tileServer: LocalTileServer,
    releases: (() => void)[],
): Promise<object> {
    if (!LocalTileServer.isServiceWorkerSupported()) {
        throw new Error('a PMTiles source needs the local tile server, which needs a secure context');
    }
    tileServer.startServiceWorker('/tile-sw.js');
    await tileServer.waitForController();
    const sources = new PMTilesSources(headers);
    const served = await sources.rewriteServedBy(style, (token) => {
        const routeId = `vectortile-pmtiles-${token}`;
        const provider: TileProvider = {
            // The signal gives up the range read when the map no longer
            // wants the tile.
            renderTile: async (request, signal) =>
                (await sources.servedTile(token, request.z, request.x, request.y, signal)) ?? new Uint8Array(0),
        };
        const count = pmtilesRoutes.get(routeId) ?? 0;
        // Data for the renderer, not pictures: a failed tile must stay a failure.
        if (count === 0) tileServer.register(routeId, provider, { content: 'data' });
        pmtilesRoutes.set(routeId, count + 1);
        releases.push(() => {
            const left = (pmtilesRoutes.get(routeId) ?? 1) - 1;
            if (left > 0) {
                pmtilesRoutes.set(routeId, left);
                return;
            }
            pmtilesRoutes.delete(routeId);
            tileServer.unregister(routeId);
        });
        // The map fetches tiles from its own worker, which resolves nothing
        // against the page.
        return `${location.origin}${tileServer.urlTemplate({ routeId, tileSize: 512 })}`;
    });
    return JSON.parse(served) as object;
}

/** Device pixels per CSS pixel, clamped to something sane. */
export function devicePixelRatioClamped(): number {
    if (typeof window === 'undefined') return 1;
    return Math.max(1, Math.min(3, Math.round(window.devicePixelRatio || 1)));
}
