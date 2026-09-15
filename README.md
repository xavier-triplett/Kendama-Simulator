# Kendama Simulator

A desktop browser physics prototype with a directly manipulated ken, a free rigid-body tama, and a slack 40 cm rope. Built with Vite, TypeScript, Three.js, and Rapier. Everything runs locally in the browser.

## Run

Requires Node.js 22.12+ (tested with 22.16).

```powershell
cd C:\source\Kendama-Simulator
npm install
npm run dev
```

Open the localhost URL printed by Vite. `npm run build` checks TypeScript and builds the static app; `npm test` runs deterministic headless physics checks.

## Play

- **Drag anywhere** to move the ken. Grabbing preserves the pointer offset; the dynamic handle follows through a damped physical spring. Lift and lower it to pull the tama upward, then cushion its landing.
- **Shift + drag horizontally**, or **scroll**, to rotate the ken in the screen plane. The big cup is on the left and opens outward: rotate the handle clockwise by roughly 90 degrees to face that cup upward.
- **Space** releases a successful catch. The ball resumes physics with the handle's velocity.
- **R** resets the toy.

A controlled big-cup catch or aligned spike contact produces a short flash and a catch message. There is no score, menu, or trick list. The small and base cups collide but do not latch in this MVP.

## Model reference

The procedural model is a reconstruction of the traditional form shown in [Kendama (authentic) by JH / Hollinger](https://www.printables.com/model/150764-kendama-authentic): an hourglass crosspiece with outward-facing unequal cups, a turned handle with a hollow flared base, and a short tapering spike. The reference is listed as CC0 / Public Domain. No reference mesh or photograph is bundled. Geometry uses a 160 mm ken and 60 mm tama, with approx. 65 g per body.

## Physics design

- Rapier was selected over Cannon-es for its native maximum-distance rope joint, CCD, and compound convex colliders. The compat package embeds WASM and works directly with Vite. [Rapier joint API](https://rapier.rs/javascript3d/classes/JointData.html#rope).
- The simulation runs at **120 Hz** with 12 solver iterations and CCD on both bodies. Rendering interpolates completed steps; frame stalls are capped at 100 ms, and hidden tabs discard their time backlog.
- The ken is dynamic, driven by a critically damped position spring and a bounded rotational spring. Forces and torques are cleared before each step. Pointer movement never applies an impulse directly to the ball.
- A **0.4 m unilateral rope** joins off-center local anchors and allows slack. The rendered string approximates a hanging curve with the same length; it has no collision or wrapping of its own.
- Cups are hollow assemblies of convex wedge colliders; the handle uses convex rings following its turned silhouette. A single convex hull would incorrectly fill the cups.
- Big-cup recognition checks actual contact, cup-local position, cup orientation, incoming relative speed at the moving cup, and approach direction. Rejected impacts cannot be awarded on the next tick simply because the contact solver slowed the ball; they rearm after leaving the cup area.
- Spike recognition additionally checks the ball's hole direction and the spike-to-hole distance. The hole has visible geometry, but physics uses a sphere: after valid contact the ball is seated on the spike and a fixed joint suppresses pair collisions while caught. This is an intentional MVP approximation.
- Successful catches use a fixed joint and keep following the ken. Release removes that joint and temporarily prevents immediate relatching.

## Code

- `src/physics.ts`: rigid bodies, colliders, grip, rope, and catch rules.
- `src/input.ts`: Pointer Events input, rotation, release, reset.
- `src/scene.ts`: procedural model, lighting, string, camera, rendering.
- `src/main.ts`: fixed-step loop and minimal feedback.
- `tests/physics.test.ts`: slack/tension, momentum, repeated flicks, replay determinism, contact and alignment rules, release/reset.

The MVP uses full 3D rigid-body ball motion with a grip constrained to a fixed screen plane and one rotation axis. Touch shares the Pointer Events path, but tilt controls and the feel are tuned for desktop. No ball stabilization, launch animation, or automatic aiming is applied. Fast swinging may carry the ball beyond the fixed view; reset restores it.
