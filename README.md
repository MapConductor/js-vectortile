# @mapconductor/js-vectortile

The framework-independent half of MapConductor's vector tile support:

- `VectorTileRasteriser` — rasterises a MapLibre vector style for `VectorStyle` on maps that
  cannot draw one themselves.
- The Rust renderer (`VectorTileProvider`, `PMTilesSources`) in `vendor/vectortile`, fetched from a
  pinned MapConductor/vectortile release by `scripts/fetch-vector-assets.mjs` (`prebuild` /
  `predev` run it; the SHA-256 is checked). It is shipped next to `dist/` unbundled, because it
  finds its worker and wasm relative to its own files. `@mapconductor/js-vectortile/worker` is
  that worker.
- What a `VectorTileLayer` needs besides the UI: `servePMTiles`, `serveGeoPackages`,
  `styleAttributions`, `styleText`, `devicePixelRatioClamped`, `HANDOVER_MS`, `PMTILES_RELEASE_MS`.
  `serveGeoPackages` turns a `geopackage://` source into tiles on the local tile server, cut from
  the file's feature tables by `GeoPackageVectorTiles` (`@mapconductor/js-sdk-core`).

UI bindings add only the `VectorTileLayer` component: `@mapconductor/vue-vectortile`, and
`react-vectortile` later. Moved out of react-vectortile without behaviour changes
(`VectorTileRasteriser.ts`, `scripts/` and `tsup.config.ts` are byte-identical; the helpers in
`VectorTileLayerSupport.ts` were module-private in its `VectorTileLayer.tsx`).

Apps do not install this directly; it comes with the binding package. An app bundler has to emit
module workers (`worker: { format: 'es' }` in Vite).

```shell
npm run build   # fetches vendor/ if missing or stale, then tsup
```
