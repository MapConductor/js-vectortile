import { MapStyleHost, LocalTileServer, AttributionRule } from '@mapconductor/js-sdk-core';
import { VectorStyleRasteriser, StyleAffects, VectorStyleRasterisation } from '@mapconductor/js-vectorstyle';
export { PMTilesSources, VectorTileProvider } from '../vendor/vectortile/dist/index.js';

interface VectorTileRasteriserOptions {
    /** Edge of a rendered tile in CSS pixels. The map's own preference wins. */
    readonly tileSize?: number;
    /** Sent with every source-tile, sprite and glyph request. */
    readonly headers?: Record<string, string>;
    /** Where the renderer's `.wasm` is served from, if not the default. */
    readonly wasmUrl?: string | URL;
    /** Path the tile service worker is registered from. */
    readonly serviceWorkerPath?: string;
}
/**
 * Draws a vector style for a map that cannot read one.
 *
 * ```tsx
 * <GoogleMapView
 *     state={state}
 *     mapStyle={createVectorStyle({ rules, rasteriser: new VectorTileRasteriser() })}
 * />
 * ```
 *
 * Google Maps, MapKit, HERE, ArcGIS, Leaflet, OpenLayers and the rest have
 * no vector renderer. This renders the same compiled document to tiles in
 * the browser and mounts them as the basemap, so the adjustments an app
 * writes once produce the same map on every backend. MapLibre, Mapbox and
 * MapTiler never call it — they are handed the document itself.
 *
 * ios-vectortile の `VectorTileRasteriser`、android-vectortile の同名クラスと
 * 対応する。世代の付け方、地と文字の分け方、restyle のまとめ方まで揃えてある。
 */
declare class VectorTileRasteriser implements VectorStyleRasteriser {
    private readonly options;
    constructor(options?: VectorTileRasteriserOptions);
    install(host: MapStyleHost, styleJson: string, _affects: StyleAffects): VectorStyleRasterisation;
}

/**
 * The `attribution` of every source in a style object, without duplicates.
 * A URL string cannot be read here; the map credits those sources itself.
 */
declare function styleAttributions(style: string | object): AttributionRule[];
/**
 * The style as text, fetched when it is a URL.
 *
 * Only `rules` needs this: without them the document is handed to the
 * renderer untouched and it does its own fetching. The rule for telling a
 * URL from a document is the renderer's, so both agree.
 */
declare function styleText(style: string | object): Promise<string>;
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
declare const HANDOVER_MS = 900;
/**
 * How long a served archive outlives the layer that showed it: longer than
 * the grace period `VectorStyleSupport.clearStyle` waits before restoring
 * the map's own design.
 */
declare const PMTILES_RELEASE_MS = 1000;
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
declare function servePMTiles(style: string | object, headers: Record<string, string> | undefined, tileServer: LocalTileServer, releases: (() => void)[]): Promise<object>;
/** Device pixels per CSS pixel, clamped to something sane. */
declare function devicePixelRatioClamped(): number;

/** What a style names a GeoPackage's feature tables with. */
declare const GEOPACKAGE_SCHEME = "geopackage://";
/** Whether `style` may name a GeoPackage; cheap, and may say yes wrongly. */
declare function styleMayNameGeoPackage(style: string | object): boolean;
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
declare function serveGeoPackages(style: string | object, headers: Record<string, string> | undefined, tileServer: LocalTileServer, releases: (() => void)[], report?: (messages: string[]) => void): Promise<string | object>;
/**
 * A feature of a vector tile layer that a click hit: the source layer (for a
 * GeoPackage, the feature table) it is in, its id and its attributes.
 *
 * android-vectortile's and ios-vectortile's `VectorTileFeature` are the same.
 */
interface VectorTileFeature {
    readonly sourceLayer: string;
    readonly id: number | string | null;
    readonly properties: Readonly<Record<string, unknown>>;
}
/** How near, in screen pixels, a click has to be to a line or a point to hit it. */
declare const VECTOR_TILE_CLICK_TOLERANCE_PX = 8;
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
declare function geoPackageFeatureAt(style: string | object, headers: Record<string, string> | undefined, longitude: number, latitude: number, zoom: number, tolerancePx?: number, signal?: AbortSignal): Promise<VectorTileFeature | null>;

export { GEOPACKAGE_SCHEME, HANDOVER_MS, PMTILES_RELEASE_MS, VECTOR_TILE_CLICK_TOLERANCE_PX, VectorTileRasteriser, devicePixelRatioClamped, geoPackageFeatureAt, serveGeoPackages, servePMTiles, styleAttributions, styleMayNameGeoPackage, styleText };
export type { VectorTileFeature, VectorTileRasteriserOptions };
