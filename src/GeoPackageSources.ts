import { styleText } from './VectorTileLayerSupport';
import {
    GeoPackage,
    GeoPackageVectorTiles,
    LocalTileServer,
    type TileProvider,
} from '@mapconductor/js-sdk-core';

/** What a style names a GeoPackage's feature tables with. */
export const GEOPACKAGE_SCHEME = 'geopackage://';

interface Opened {
    readonly tiles: Promise<{ tiles: GeoPackageVectorTiles; changeCounter: number }>;
}

/** GeoPackages opened for a style, by location; kept while any route serves them. */
const opened = new Map<string, Opened>();
/** Routes serving them, by route id, with how many layers use each. */
const routes = new Map<string, number>();
/** Locations whose last route is gone, forgotten after a moment in case a restyle names them again. */
const forgetTimers = new Map<string, ReturnType<typeof setTimeout>>();

const FORGET_MS = 5_000;

/** Whether `style` may name a GeoPackage; cheap, and may say yes wrongly. */
export function styleMayNameGeoPackage(style: string | object): boolean {
    const text = typeof style === 'string' ? style : JSON.stringify(style);
    return text.includes('geopackage:');
}

function open(location: string, headers: Record<string, string> | undefined): Opened {
    const key = `${location}\u0000${JSON.stringify(headers ?? {})}`;
    const timer = forgetTimers.get(key);
    if (timer) {
        clearTimeout(timer);
        forgetTimers.delete(key);
    }
    let entry = opened.get(key);
    if (!entry) {
        const tiles = (async () => {
            const geoPackage = await GeoPackage.open(location, { headers });
            return {
                tiles: await GeoPackageVectorTiles.open(geoPackage),
                changeCounter: geoPackage.database.header.changeCounter,
            };
        })();
        entry = { tiles };
        opened.set(key, entry);
        // A file that could not be opened is tried again next time.
        tiles.catch(() => opened.delete(key));
    }
    return entry;
}

function forgetLater(key: string): void {
    if (forgetTimers.has(key)) return;
    forgetTimers.set(
        key,
        setTimeout(() => {
            forgetTimers.delete(key);
            opened.delete(key);
        }, FORGET_MS),
    );
}

/** A short, stable token for text: keeps slashes and colons out of a route id. */
function token(text: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    }
    return h1.toString(36) + h2.toString(36);
}

interface StyleLayer {
    source?: unknown;
    'source-layer'?: unknown;
    layout?: { visibility?: unknown };
}

interface StyleDocument {
    sources?: Record<string, Record<string, unknown>>;
    layers?: StyleLayer[];
}

/**
 * `style` with the feature tables of its GeoPackage sources served as vector
 * tiles from the local tile server.
 *
 * A source names a GeoPackage the way a PMTiles archive is named:
 *
 * ```json
 * "sources": { "gpkg": { "type": "vector", "url": "geopackage://https://example.com/data.gpkg" } }
 * ```
 *
 * and every feature table is a source layer, named after the table. Nothing
 * reads that scheme -- neither the renderer here nor a map that draws a style
 * itself -- so each such source becomes a tile template on the local tile
 * server, answered by cutting the tables into MVT as tiles are asked for
 * ({@link GeoPackageVectorTiles}). Only the tables the style's layers draw are
 * read. The source's zoom range and bounds are filled in from the tables
 * unless the style sets them.
 *
 * The route is named after the file, the tables drawn and the file's change
 * counter, so a cached tile is never served for a file that has since been
 * written.
 *
 * @param releases each route registered is handed back as a function that
 *   takes it down; the caller runs them when the style is no longer shown
 * @param report told of tables the style draws that cannot be shown
 * @throws when a GeoPackage cannot be opened, or the page has no local tile server
 */
export async function serveGeoPackages(
    style: string | object,
    headers: Record<string, string> | undefined,
    tileServer: LocalTileServer,
    releases: (() => void)[],
    report?: (messages: string[]) => void,
): Promise<string | object> {
    if (!styleMayNameGeoPackage(style)) return style;
    const document = (typeof style === 'string' ? JSON.parse(style) : structuredClone(style)) as StyleDocument;
    const sources = document.sources ?? {};
    const names = Object.keys(sources).filter((name) => {
        const url = sources[name]?.url;
        return sources[name]?.type === 'vector' && typeof url === 'string' && url.startsWith(GEOPACKAGE_SCHEME);
    });
    if (names.length === 0) return style;
    if (!LocalTileServer.isServiceWorkerSupported()) {
        throw new Error('a GeoPackage source needs the local tile server, which needs a secure context');
    }
    tileServer.startServiceWorker('/tile-sw.js');
    await tileServer.waitForController();

    for (const name of names) {
        const source = sources[name];
        const location = new URL((source.url as string).slice(GEOPACKAGE_SCHEME.length), pageUrl()).href;
        const key = `${location}\u0000${JSON.stringify(headers ?? {})}`;
        const { tiles, changeCounter } = await open(location, headers).tiles;
        const drawn = [
            ...new Set(
                (document.layers ?? [])
                    .filter((layer) => layer.source === name && typeof layer['source-layer'] === 'string')
                    .map((layer) => layer['source-layer'] as string),
            ),
        ];
        const served = drawn.filter((table) => tiles.minZoomOf(table) !== undefined);
        const missing = drawn.filter((table) => tiles.minZoomOf(table) === undefined);
        if (missing.length > 0) {
            report?.(
                missing.map((table) => {
                    const skipped = tiles.skipped.find((s) => s.tableName.toLowerCase() === table.toLowerCase());
                    return skipped
                        ? `GeoPackage table ${table} cannot be shown: ${skipped.reason}`
                        : `the GeoPackage at ${location} has no feature table named ${table}`;
                }),
            );
        }
        const routeId = `vectortile-gpkg-${token(location)}-${token(served.join('\u0000'))}-c${changeCounter}`;
        const provider: TileProvider = {
            renderTile: (request, signal) => tiles.getTile(request.z, request.x, request.y, { layers: served, signal }),
        };
        const count = routes.get(routeId) ?? 0;
        // Vector tiles for the renderer, not pictures: a failed tile must stay a failure.
        if (count === 0) tileServer.register(routeId, provider, { content: 'data' });
        routes.set(routeId, count + 1);
        releases.push(() => {
            const left = (routes.get(routeId) ?? 1) - 1;
            if (left > 0) {
                routes.set(routeId, left);
                return;
            }
            routes.delete(routeId);
            tileServer.unregister(routeId);
            if (![...routes.keys()].some((id) => id.startsWith(`vectortile-gpkg-${token(location)}-`))) forgetLater(key);
        });

        const minZooms = served.map((table) => tiles.minZoomOf(table)!);
        const bounds = tiles.bounds;
        const rewritten: Record<string, unknown> = { ...source };
        delete rewritten.url;
        // The map fetches tiles from its own worker, which resolves nothing
        // against the page.
        rewritten.tiles = [`${origin()}${tileServer.urlTemplate({ routeId, tileSize: 512 })}`];
        rewritten.minzoom ??= minZooms.length > 0 ? Math.min(...minZooms) : tiles.minZoom;
        rewritten.maxzoom ??= tiles.maxZoom;
        if (bounds && rewritten.bounds === undefined) {
            rewritten.bounds = [bounds.west, bounds.south, bounds.east, bounds.north];
        }
        sources[name] = rewritten;
    }
    return document;
}

/** The page's origin; tile URLs have to be absolute. */
function origin(): string {
    return globalThis.location?.origin ?? 'http://localhost';
}

/** What a relative GeoPackage location is resolved against. */
function pageUrl(): string {
    return globalThis.location?.href ?? 'http://localhost/';
}

/**
 * A feature of a vector tile layer that a click hit: the source layer (for a
 * GeoPackage, the feature table) it is in, its id and its attributes.
 *
 * android-vectortile's and ios-vectortile's `VectorTileFeature` are the same.
 */
export interface VectorTileFeature {
    readonly sourceLayer: string;
    readonly id: number | string | null;
    readonly properties: Readonly<Record<string, unknown>>;
}

/** How near, in screen pixels, a click has to be to a line or a point to hit it. */
export const VECTOR_TILE_CLICK_TOLERANCE_PX = 8;

/**
 * The feature a click at a point hits among the `geopackage://` sources of
 * `style`: the style's layers from the top (the last drawn) down, each
 * feature table once, a layer with `visibility: none` skipped; in a table, the
 * last row hit (drawn on top). Null when nothing is hit.
 *
 * Only the R-tree nodes and rows near the point are read, from the same opened
 * file the tiles are cut from. Other sources (PMTiles, tile URLs) have no
 * features to read here and are passed over.
 *
 * @param style the style as {@link serveGeoPackages} takes it: a URL, its text or the object
 * @param zoom the camera's zoom
 */
export async function geoPackageFeatureAt(
    style: string | object,
    headers: Record<string, string> | undefined,
    longitude: number,
    latitude: number,
    zoom: number,
    tolerancePx: number = VECTOR_TILE_CLICK_TOLERANCE_PX,
    signal?: AbortSignal,
): Promise<VectorTileFeature | null> {
    const document = (typeof style === 'string' ? JSON.parse(await styleText(style)) : style) as StyleDocument;
    const sources = document.sources ?? {};
    const seen = new Set<string>();
    for (const layer of [...(document.layers ?? [])].reverse()) {
        const name = layer.source;
        const table = layer['source-layer'];
        if (typeof name !== 'string' || typeof table !== 'string') continue;
        if (layer.layout?.visibility === 'none') continue;
        const url = sources[name]?.url;
        if (sources[name]?.type !== 'vector' || typeof url !== 'string' || !url.startsWith(GEOPACKAGE_SCHEME)) continue;
        const location = new URL(url.slice(GEOPACKAGE_SCHEME.length), pageUrl()).href;
        const key = `${location}\u0000${table.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const { tiles } = await open(location, headers).tiles;
        const featureTable = tiles.tables.find((t) => t.tableName.toLowerCase() === table.toLowerCase());
        if (!featureTable) continue;
        const hits = await featureTable.featuresAt(longitude, latitude, zoom, tolerancePx, signal);
        const top = hits[hits.length - 1];
        if (top) return { sourceLayer: featureTable.tableName, id: top.id, properties: top.properties };
    }
    return null;
}
