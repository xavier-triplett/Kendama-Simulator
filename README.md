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

The game opens in **Free 3D**. **V** switches between full depth/rotation and **Plane Practice**, resetting the toy. Plane Practice keeps both bodies in the same XY plane for learning alignment. The ken follows your hand; the ball remains free under gravity, contact, and string tension.

| Action | Mouse / keyboard | Standard controller |
| --- | --- | --- |
| Move / lift | Drag; arrow keys | Left stick moves across/depth; LT lowers, RT lifts |
| Roll | Scroll, Shift + drag, Q / E | Right stick horizontally |
| Pitch / yaw | Right drag; I / K and J / L | Right stick vertically; LB / RB |
| Depth | W / S | Left stick vertically |
| Reset ball only | B | A / bottom face button |
| Reset all | R | B / right face button |
| Spike demo | D | X / left face button |
| Ball color | C | Y / top face button |
| Change mode | V | View / Select |
| Practice speed | 1: 50%, 2: 75%, 3: real time | Menu / Start cycles speed |
| Sound / help | M / H | Keyboard shortcuts |

Controller labels use the standard Xbox layout; equivalent face-button positions work with other standard-mapped pads. Press a controller button with the browser focused to expose it to the browser. Plane Practice maps the left stick vertically to lift and ignores depth, pitch, and yaw.

**B** stops the ball below the current ken without changing its pose. **R** restores the stationary hanging start. **D** replays a physical toss and spike landing in the current mode, using only prescribed grip targets. The 3D path moves the ken through a fixed clearance arc and beneath the ball at its hanging depth; all ball movement and orientation come from physics. Move to take over. Slow practice changes elapsed simulation time, preserving the same gravity and collision parameters.

Balance and cushion the ball using the cup's contact surface. Tilt or withdraw the support and it falls freely. There is no attachment, snapping, release control, or catch state. The white band around the hole helps read its orientation. The help panel is display-only; every action uses a quick key or controller input.

## Gameplay reference

Inspired by [Kendama Game by Philcrifo](https://philcrifo.itch.io/kendama-game), including its separated move/lift/orient controls, perspective grid and shadows, and visible ball orientation. The supplied Unreal build was launched and its presentation inspected; its exact cooked physics settings were not extracted. This is an independent browser implementation, not a port of its code or assets. Controller mapping is covered by synthetic input tests; physical gamepad feel still needs hands-on comparison.

## Model reference

The renderer imports the **original STL geometry** from [Kendama (authentic) by JH / Hollinger](https://www.printables.com/model/150764-kendama-authentic), listed as CC0 / Public Domain. Seven original files are bundled under `public/models/authentic/`. Their source URLs, byte counts, and SHA-256 hashes are recorded in `manifest.json`.

The ken's two printed halves, three cup pieces, and spike are assembled at their original common scale. The split tama is assembled from its original two mesh components. `src/assembly.ts` documents the measured assembly transforms and dimensions. Every source triangle is retained; only transforms and shading normals change. No procedural replacement or silent fallback is used when a mesh fails to load.

The older hand-modeled approximation has been removed.

## Physics design

- Rapier was selected over Cannon-es for its native maximum-distance rope joint, CCD, and compound convex colliders. The compat package embeds WASM and works directly with Vite. [Rapier joint API](https://rapier.rs/javascript3d/classes/JointData.html#rope).
- The simulation runs at **120 Hz** with 12 solver iterations, four internal velocity-solver passes per iteration, and CCD on the dynamic ball. The position-controlled ken has CCD disabled: clamping it short of a commanded pose accumulated grip error and caused artificial catch-up velocities on later frames. The extra velocity passes keep the compound ball/cup contacts stable without adding damping or a catch constraint. Rendering interpolates completed steps; frame stalls are capped at 100 ms, and hidden tabs discard their time backlog.
- Collision geometry runs internally at **100 engine units per meter** so millimeter details stay above the narrow phase's absolute numeric tolerances. An explicit SI boundary converts positions, gravity, rope length, linear impulses, density, and inertia consistently; rendering and controls still use meters. Speculative contacts extend only 0.2 mm, below the real bore clearance, so they cannot friction-lock the spike across an air gap. This prevents cup rims crossing the tama shell and becoming trapped on internal convex faces without changing friction or adding a release rule.
- Mouse and wheel input are smoothed at the 120 Hz physics rate before moving the ken. This prevents pixel-sized input steps from becoming repeated acceleration spikes during slow movement. The short response settles precisely at the requested pose and does not react to ball forces. Grip translation is bounded to 3.5 m/s and orientation to 8 rad/s, including combined 3D turns; cursor jumps cannot command arbitrarily fast hands. Ball velocity is not clamped. Controller sticks have radial dead zones and fine movement response; released controls discard queued motion. The demo already supplies continuous, per-step grip commands.
- The ken is a position-controlled kinematic body: the player prescribes its translation and rotation. Rapier computes its movement velocity for collisions and string tension. The ball cannot push or pull it away from that pose; the ball stays dynamic and receives all contact and string responses.
- A **0.4 m unilateral rope** joins off-center local anchors and allows slack. After each solver step, a correction to the ball position removes numerical overextension. Interpolated render poses enforce the same maximum without shifting the held ken. No spring stretches the string. The visible string uses a persistent 24-segment chain with gravity, inertia, damping, and a floor constraint. Its anchors stay attached and its displayed length stays within 40 cm; finite solver iterations can shorten it by about 2.3 mm in the stress test. This visual chain does not apply forces to the ball or wrap around the ball and ken.
- Cups are hollow assemblies of convex wedge colliders; the handle uses convex rings measured from the source meshes. The ken uses 199 colliders, including a small analytic sphere contained inside the rounded spike tip for reliable contacts at millimeter scale. The largest angular chord approximation is about 0.82 mm; bowl axial slices introduce up to about 0.55 mm deviation. Rendered geometry retains the original source triangles. A single convex hull would incorrectly fill the cups.
- Air resistance uses the [quadratic drag equation](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/drag-equation/) with the ball's cross-sectional area, air density 1.225 kg/m3, and an approximate sphere drag coefficient of 0.47. The integrated drag impulse always removes kinetic energy and cannot reverse velocity. Small linear and angular damping remain for residual losses; these values are approximations, not measurements of this particular toy.
- The ball remains a dynamic rigid body at all times. Cup, shaft, and spike contacts use normal collision response, friction, and restitution. Contact never changes its pose or velocity through a catch rule, disables collisions, or creates an attachment joint. The rope is the only joint between the two bodies.
- The tama uses 60 convex pieces around the original model's measured tapered bore, so the spike can enter the hole and support the ball through solid contact. The hole rotates with the ball: a misaligned spike collides with the rim or outer surface. The body retains the established centered 65 g mass and sphere inertia approximation; decomposition does not multiply its mass.

## Code

- `src/physics.ts`: rigid bodies, colliders, grip, and rope.
- `src/physics-units.ts`: SI conversion at the Rapier boundary.
- `src/input.ts`, `src/controller.ts`, and `src/grip-motion.ts`: pointer, keyboard, gamepad, and bounded grip movement.
- `src/scene.ts`: perspective camera, grid, shadows, and rendering.
- `src/impact-audio.ts`: optional synthesized wood impacts from changing contact velocity.
- `src/rope-visual.ts`: persistent visual string simulation.
- `tests/energy.test.ts` and `tests/rope-visual.test.ts`: energy decay, pendulum timing, string continuity, length, and settling.
- `src/authentic-model.ts` and `src/assembly.ts`: original STL loading and measured assembly.
- `tests/playability.test.ts`: fixed rope length, plane constraints, solid shaft collision, and a retained cup-landing regression.
- `tests/spike.test.ts`: spike-demo insertion, repeated playback, solid-side impacts, and free separation when support is withdrawn.
- `tests/physics-units.test.ts`: SI mass, inertia, gravity, force, torque, impulse, and contact checks.
- `tests/jam.test.ts`: off-center cup catches and inversions, checking the measured solid geometry, contact penetration, and gravity-driven separation.
- `src/main.ts`: fixed-step loop, speed/mode controls, demo, and feedback.
- `tests/impact.test.ts`, `tests/spatial.test.ts`, and `tests/spatial-demo.test.ts`: moving-ken impact energy, exact grip poses, free 3D motion, physical catches, release, and rope bounds.
- `tests/controller.test.ts`, `tests/grip-limits.test.ts`, and `tests/input.test.ts`: dead zones, physical grip speed, subtle movement, input release, focus, and demo takeover.
- `src/spike-demo.ts`: reproducible grip-only toss and spike sequence.
- `tests/physics.test.ts`: slack/tension, momentum, repeated flicks, replay determinism, natural cup support and separation, and reset.

Free 3D permits translation and rotation on every axis. Plane Practice constrains both bodies to XY translation and Z rotation, so beginners can align catches without hidden depth drift. Touch shares the drag path; full orientation and depth controls are designed for desktop and controllers. No automatic ball aiming is applied. The optional demonstration is a fixed sequence of grip targets using the normal physical simulation. Reset restores the toy after a missed catch.
