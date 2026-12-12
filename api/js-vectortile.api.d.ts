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

export { HANDOVER_MS, PMTILES_RELEASE_MS, VectorTileRasteriser, devicePixelRatioClamped, servePMTiles, styleAttributions, styleText };
export type { VectorTileRasteriserOptions };
