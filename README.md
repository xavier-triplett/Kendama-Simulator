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
| `npm run calibrate` | Measure the default free swing or fit damping to a recorded swing |
| `npm run drive -- hang` | Run browser checks (requires Chrome or Edge) |

Start with `src/main.ts`. Physics lives in `src/physics.ts`, rendering in `src/scene.ts`, and regression tests in `tests/`.

Models: [Kendama (authentic) by JH / Hollinger](https://www.printables.com/model/150764-kendama-authentic), CC0. Source details and hashes are in [manifest.json](public/models/authentic/manifest.json).

## Physical references and swing calibration

The model uses a 70 g ball, a 60.08 mm mesh diameter and a 40 cm string. A comparable [Tribute Kendama Gloss](https://marketing.icare-distribution.com/CATALOGUE_ICARE/Catalogue_collection-2024-WEB.pdf#page=29) lists 70 g, 60 mm and 40 cm. The slack string uses [1.5 mm polyester micro cord](https://www.paracord.eu/micro-1-5mm-anthracite) as a mass estimate. At 0.75 g/m the moving 40 cm length weighs about 0.30 g, excluding hardware.

The 70 g assembled mass includes an estimated 15 mg stopper knot. The model places 20 mm of tied cord 24 mm from the ball center, just inside the narrow end of the bore. This shifts the center of mass by about 5 �m and changes the moment of inertia for tumbling. It assumes a fixed knot and omits separate bead or bearing hardware.

The loaded string follows the constrained path around the wood and ball. Loose links move under gravity and drag at 480 Hz. Nonadjacent links resist crossing and sliding. The strand friction estimate of 0.14 falls within [Samson�s generic polyester range](https://www.samsonrope.com/docs/default-source/default-document-library/warning-insert.pdf#page=3). Loose strands transfer linear and angular impulses to the ball at the end of each 120 Hz tick. Rolling resistance on the ken and sliding friction on the ball are estimates. The solver does not guarantee knot topology through very fast crossings or when a loose loop pulls tight.

The camera frames the full reach of the string around the grip. A small circular hand motion stays inside a fixed region. Larger hand movements pan the view. The ball and cord never drive the camera.

Run `npm run calibrate` for a simulated 20° release and five complete cycles. To compare a physical kendama with the same dimensions, hold the ken stationary with the base cup up and the string clear of the wood. Film square to the swing plane. Release the ball without spin, with its string hole facing the pivot. Measure the angle from downward vertical to the line from the pivot to the ball center. Count peaks on the release side only, starting at zero on release.

```sh
npm run calibrate -- <release-degrees> <whole-cycles> <final-degrees>
```

Use 5–45° and 1–12 cycles. The command fits the loaded swing loss rate by replaying the full simulation. It rejects decay outside the supported range of 0–0.25 per second. Compare the simulated elapsed time with the recording to check the effective length. A damping fit cannot correct a mismatched period. Append the printed `?swingDamping=...` to the app URL to try it. Removing the parameter restores the default. The fit does not calibrate bounce, grip motion or spin.
