# Kendama Simulator

Browser-based kendama simulator built with TypeScript, Vite, Three.js, and Rapier.

## Development

Requires Node.js 22.12+.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite.

## Commands

| Command | Purpose |
| --- | --- |
| `npm test` | Run regression tests |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve `dist/` after building |
| `npm run benchmark` | Measure physics performance |
| `npm run drive -- hang` | Run browser checks (requires Chrome or Edge) |

Start with `src/main.ts`. Physics lives in `src/physics.ts`, rendering in `src/scene.ts`, and regression tests in `tests/`.

Models: [Kendama (authentic) by JH / Hollinger](https://www.printables.com/model/150764-kendama-authentic), CC0. Source details and hashes are in [manifest.json](public/models/authentic/manifest.json).
