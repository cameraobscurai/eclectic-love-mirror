# Eclectic Hive video (Remotion)

- Use Bun for packages: run `bun install` in this folder.
- Compositions are registered in `src/Root.tsx`, and every render script bundles from `src/index.ts`. The `index.ts` beside this file is an unused starter.
- Render with the script for that film in `scripts/`, for example `node scripts/render-v12.mjs`. Each script names its composition and output path. Run `node scripts/prep-v11-assets.mjs` first if `public/v11/` is missing files.
