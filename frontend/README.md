# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

## Vegetation explorer

The Earth Explorer vegetation layer loads its historical annual country series from `public/data/vegetation/deforestation-agriculture-plantations.json`. Replace that file with the same row shape (`Entity`, `Code`, `Year`, `total_deforestation`) to update the archive; the year controls are derived from the file. The supplied values are hectares of commodity-driven deforestation associated with agriculture and forest plantations (2001–2023), processed by Our World in Data from Singh et al. They describe modeled forest conversion, not total canopy loss or NDVI.

Country outlines use `public/data/countries.geojson` (Natural Earth ISO-3 codes and label coordinates). The map ranks countries for the selected year, colors the country polygons, and adds selectable marks without a satellite imagery dependency. `vegetationData.ts` also has representative locator coordinates for small-island entities without a polygon at this map resolution; those points locate the country but do not add or alter measured values.
