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

`npm run benchmark` measures idle, demo, slow lift, shaking, settling, spike support, continuous reversing drags, and rapid shaking/turning after a spike landing with the same physics used by play. Each case reports CPU time, the 95th/99th-percentile tick duration, the worst tick, and ticks with ken contact; these measurements are separate from correctness tests. Starting from the completed demo exercises the expensive bore contacts that a hanging-ball shake misses. The continuous-drag case keeps the ball supported throughout, so ejection cannot conceal a sustained-contact slowdown. Add `?profile` to the game URL for an optional frame-time readout showing browser FPS, physics time, rendering CPU time, and physics intervals per second.

## Play

The game opens in **Free 3D**. **V** switches between full depth/rotation and **Plane Practice**, resetting the toy. Plane Practice keeps both bodies in the same XY plane for learning alignment. The ken follows your hand; the ball remains free under gravity, contact, and string tension.

| Action | Mouse / keyboard | Standard controller |
| --- | --- | --- |
| Move / lift | WASD (W up, S down, A left, D right); drag | Left stick moves across/depth; LT lowers, RT lifts |
| Roll | ← / →; scroll; Shift + drag | Right stick horizontally |
| Pitch / yaw | ↑ / ↓ for pitch, Shift + ← / → for yaw; right drag | Right stick vertically; LB / RB |
| Depth | Shift + W away / S toward you | Left stick vertically |
| Reset ball only | B | A / bottom face button |
| Reset all | R | B / right face button |
| Spike demo | T | X / left face button |
| Cup sequence: Big → Small → Base → Spike | F | — |
| Stall sequence: Big bird → Small bird → Handle stall → Spike | G | — |
| Ball color | C | Y / top face button |
| Change mode | V | View / Select |
| Practice speed | 1: 50%, 2: 75%, 3: real time | Menu / Start cycles speed |
| Sound / help | M / H | Keyboard shortcuts |

Controller labels use the standard Xbox layout; equivalent face-button positions work with other standard-mapped pads. Press a controller button with the browser focused to expose it to the browser. Plane Practice maps the left stick vertically to lift and ignores depth, pitch, and yaw.

Keep your left hand on WASD and your right hand on the arrows. Hold Shift to change W / S from lift to depth and ← / → from roll to yaw; A / D and ↑ / ↓ keep their usual axes. Release Shift to return immediately. Depth, pitch, and yaw are available in Free 3D.

Horizontal movement, lift, and depth have no fixed travel limit. The camera follows the ken between drags, with the grid and shadows following the view across the 100 m floor. The lower grip reach remains 12 cm; Plane Practice keeps depth fixed.

**B** stops the ball below the current ken without changing its pose. **R** restores the stationary hanging start. **T** replays a physical toss and spike landing in the current mode, using only prescribed grip targets. The 3D path moves the ken through a fixed clearance arc and beneath the ball at its hanging depth; all ball movement and orientation come from physics.

**F** starts **Big cup → Small cup → Base cup → Spike** in either mode. The eight-second sequence resets once at the start, then uses uninterrupted physical tosses with a pause at each catch. It aims the receiving ken beneath the airborne ball through the normal hand smoother and holds the hand still after contact. It never places or steers the ball directly.

**G** starts **Big bird → Small bird → Handle stall → Spike** in either mode. This ten-second sequence lands the ball's opening on the upper big-cup rim, then the small-cup rim, then the rim of the horizontal base cup, before finishing on the spike. Each balance uses the model's measured bevel and bore geometry. The demo resets once, commands only the hand, and holds the ken steady after contact. Move to take over any demonstration. Slow practice changes elapsed simulation time, preserving the same gravity and collision parameters.

Balance and cushion the ball using the cup's contact surface. Tilt or withdraw the support and it falls freely. There is no attachment, snapping, release control, or catch state. The white band around the hole helps read its orientation. The help panel is display-only; every action uses a quick key or controller input.

## Gameplay reference

Inspired by [Kendama Game by Philcrifo](https://philcrifo.itch.io/kendama-game), including its separated move/lift/orient controls, perspective grid and shadows, and visible ball orientation. Read-only inspection of the supplied Unreal build recovered its cooked Blueprint logic, physics configuration, mesh body settings, and material assignment. Both ken and tama use a material with **zero restitution**; rigid-body substepping is enabled with a **16-step cap**. The Blueprint smooths horizontal movement with interpolation speed 3 and lift/orientation with speed 10. Its hit handler drives sound; it does not inject a collision kick.

These findings guide the browser implementation: dissipative wood impacts, continuous hand commands, and finer integration during fast motion. The reference's native maximum substep interval is 1/60 s, so its 16-step cap does not mean a constant 960 Hz simulation. Its inherited linear/angular damping is 0.01/0, and its material friction is 0.7. Browser damping, drag, and hand acceleration remain independently tuned approximations. The reference also has a scripted 5 m/s launch action; this game continues to toss using grip motion and string tension. No reference code or assets are bundled. Controller mapping is covered by synthetic input tests; physical gamepad feel still needs hands-on comparison.

## Model reference

The renderer imports the **original STL geometry** from [Kendama (authentic) by JH / Hollinger](https://www.printables.com/model/150764-kendama-authentic), listed as CC0 / Public Domain. Seven original files are bundled under `public/models/authentic/`. Their source URLs, byte counts, and SHA-256 hashes are recorded in `manifest.json`.

The ken's two printed halves, three cup pieces, and spike are assembled at their original common scale. The split tama is assembled from its original two mesh components. `src/assembly.ts` documents the measured assembly transforms and dimensions. Every source triangle is retained; only transforms and shading normals change. No procedural replacement or silent fallback is used when a mesh fails to load.

The older hand-modeled approximation has been removed.

## Physics design

- Rapier was selected over Cannon-es for its native maximum-distance rope joint, CCD, and compound convex colliders. The compat package embeds WASM and works directly with Vite. [Rapier joint API](https://rapier.rs/javascript3d/classes/JointData.html#rope).
- The simulation has a **120 Hz public tick**, subdivided into up to **16 intervals** when a reachable contact surface or taut string attachment would move more than approximately 2 mm. Swept bounds identify possible contact with the ken or floor; relative attachment motion determines string precision. Guaranteed slack flight and spin around the string attachment use one interval. Ken targets are interpolated across the intervals; drag and rope correction use the actual substep duration. Each interval uses 12 solver iterations, four internal velocity-solver passes, and CCD on the dynamic ball. The position-controlled ken has CCD disabled: clamping it short of a commanded pose accumulated grip error and caused artificial catch-up velocities. Rendering interpolates complete public ticks; frame stalls are capped at 100 ms, and hidden tabs discard their time backlog. Contact-force events preserve short impacts for sound even when they finish between ticks.
- Collision geometry runs internally at **100 engine units per meter** so millimeter details stay above the narrow phase's absolute numeric tolerances. An explicit SI boundary converts positions, gravity, rope length, linear impulses, density, and inertia consistently; rendering and controls still use meters. Speculative contacts extend only 0.2 mm, below the real bore clearance, so they cannot friction-lock the spike across an air gap. This prevents cup rims crossing the tama shell and becoming trapped on internal convex faces without changing friction or adding a release rule.
- Mouse and wheel input are smoothed at the 120 Hz physics rate before moving the ken. This prevents pixel-sized input steps from becoming repeated acceleration spikes during slow movement. The short response settles precisely at the requested pose and does not react to ball forces. Grip translation is bounded to 3.5 m/s, changes in translation velocity to 60 m/s², and orientation to 8 rad/s, including combined 3D turns. The acceleration limit is an input design choice that prevents abrupt cursor reversals from prescribing roughly 50 g of hand acceleration. Ball velocity is not clamped. Controller sticks have radial dead zones and fine movement response; released controls discard queued motion. Demo poses are generated through the same grip smoother and motion limits.
- The ken is a position-controlled kinematic body: the player prescribes its translation and rotation. Rapier computes its movement velocity for collisions and string tension. The ball cannot push or pull it away from that pose; the ball stays dynamic and receives all contact and string responses.
- Near the ken, when the fixed floor is safely out of reach, each native step uses a translating reference frame moving with the grip. The ball and ken return to world coordinates immediately afterward, including collider poses and center-of-mass velocities; velocity restoration accounts for Rapier's damping order. Shared translation then needs no extra collision intervals: the same 2 mm limit applies to relative translation and both angular sweeps. Floor contact retains the ordinary world step. This avoids repeatedly sweeping the detailed hole through the spike while both travel together, with CCD and contact solving still active.
- A **0.4 m unilateral rope** joins off-center local anchors and allows slack. After each solver step, a correction to the ball position removes numerical overextension. Interpolated render poses enforce the same maximum without shifting the held ken. No spring stretches the string. The visible string uses a persistent 24-segment chain with gravity, inertia, damping, and a floor constraint. Its anchors stay attached and its displayed length stays within 40 cm; finite solver iterations can shorten it by about 2.3 mm in the stress test. This visual chain does not apply forces to the ball or wrap around the ball and ken.
- Cups are hollow assemblies of convex wedge colliders; the handle uses convex rings measured from the source meshes. The ken uses 199 colliders, including a small analytic sphere contained inside the rounded spike tip for reliable contacts at millimeter scale. The largest angular chord approximation is about 0.82 mm; bowl axial slices introduce up to about 0.55 mm deviation. Rendered geometry retains the original source triangles. A single convex hull would incorrectly fill the cups.
- Air resistance uses the [quadratic drag equation](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/drag-equation/) with the ball's cross-sectional area, air density 1.225 kg/m3, and an approximate sphere drag coefficient of 0.47. The integrated drag impulse always removes kinetic energy and cannot reverse velocity. Small linear and angular damping remain for residual losses; these values are approximations, not measurements of this particular toy.
- The ball remains a dynamic rigid body at all times. Cup, shaft, and spike contacts use normal collision response and friction. Ken and tama restitution is zero, following the verified reference material; the floor has its own small restitution. Contact never changes a body's pose or velocity through a catch rule or creates an attachment joint. The rope is the only joint between the two bodies.
- The tama has an analytic spherical exterior plus 60 convex pieces around the original model's measured tapered bore. Before each substep, geometric queries choose the exterior or bore representation for each opposing surface using native collision groups, including CCD. The spike always uses the hollow representation. This avoids facet-induced sideways kicks, spin, and rolling stiction while preserving the cut lip and real hole. Selection depends on geometry, with no catch state. Cached bounds restrict detailed queries to nearby surfaces. The centered mass remains 65 g with a sphere inertia approximation; the zero-density exterior proxy adds no mass.
- Exact collider geometry and material settings are cached. Unreachable ken parts and individual bore pieces are removed from Rapier's active collider set, then reconstructed before the next swept motion can reach them. Ball pieces are tested against complete surface bounds transformed into the ball's frame and expanded for relative translation, both angular sweeps, and gravity. Native collision masks further restrict each surface to reachable angular sectors of the detailed ball, including during CCD. Simply disabling hundreds of colliders did not eliminate the engine's update cost. The ball's mass and the ken's complete center of mass and inertia are kept independent of active collider membership. The original shapes, contact accuracy, solver settings, and continuous collision detection are retained.

## Code

- `src/physics.ts`: rigid bodies, colliders, grip, and rope.
- `src/tama-contact.ts`: smooth exterior and hollow-bore contact selection.
- `scripts/benchmark-physics.ts`, `src/frame-profile.ts`: reproducible physics benchmarks and optional browser diagnostics.
- `src/physics-units.ts`: SI conversion at the Rapier boundary.
- `src/translation-frame.ts`: translating contact frame with conservative floor bounds and world-motion restoration.
- `src/input.ts`, `src/controller.ts`, and `src/grip-motion.ts`: pointer, keyboard, gamepad, and bounded grip movement.
- `src/scene.ts`: perspective camera, grid, shadows, and rendering.
- `src/impact-audio.ts`: optional synthesized wood impacts from changing contact velocity.
- `src/rope-visual.ts`: persistent visual string simulation.
- `tests/energy.test.ts` and `tests/rope-visual.test.ts`: energy decay, pendulum timing, string continuity, length, and settling.
- `tests/smooth-contact.test.ts`: orientation-independent drops, rolling, cut-lip support, hole transitions, and analytical sliding-to-rolling friction.
- `tests/adaptive-step.test.ts`: very slow vertical motion, analytical off-center tension impulses, fast-tension convergence, and substep grip interpolation.
- `tests/contact-activation.test.ts`: collider restoration before impacts, removal of unreachable shapes, and invariant body mass, center of mass, and inertia.
- `tests/detail-activation.test.ts`, `tests/spike-shake.test.ts`: pruning unreachable ball sectors, restoring the upper shell before fast impacts, and taking over a spike landing with rapid motion before resetting and spiking again.
- `tests/translation-frame.test.ts`, `tests/translation-frame-plane.test.ts`: common-motion spike support, gravity/damping/force equivalence, floor fallback, center-of-mass velocity, collider poses, and plane locks.
- `src/authentic-model.ts` and `src/assembly.ts`: original STL loading and measured assembly.
- `tests/playability.test.ts`: fixed rope length, plane constraints, solid shaft collision, and a retained cup-landing regression.
- `tests/spike.test.ts`: spike-demo insertion, repeated playback, solid-side impacts, and free separation when support is withdrawn.
- `tests/physics-units.test.ts`: SI mass, inertia, gravity, force, torque, impulse, and contact checks.
- `tests/jam.test.ts`: off-center cup catches and inversions, checking the measured solid geometry, contact penetration, and gravity-driven separation.
- `src/main.ts`: fixed-step loop, speed/mode controls, demo, and feedback.
- `tests/impact.test.ts`, `tests/spatial.test.ts`, and `tests/spatial-demo.test.ts`: moving-ken impact energy, exact grip poses, free 3D motion, physical catches, release, and rope bounds.
- `tests/controller.test.ts`, `tests/grip-limits.test.ts`, and `tests/input.test.ts`: dead zones, physical grip speed, subtle movement, input release, focus, and demo takeover.
- `src/spike-demo.ts`: reproducible grip-only toss and spike sequence.
- `src/cup-sequence.ts`, `src/cup-transfer.ts`, `src/base-spike-transfer.ts`: F-key sequence, cup-to-cup tosses, and the final spike transfer using normal grip commands.
- `tests/cup-sequence.test.ts`: all four named catches, airborne transfers, player motion limits, repeated playback, and free separation in both modes.
- `tests/physics.test.ts`: slack/tension, momentum, repeated flicks, replay determinism, natural cup support and separation, and reset.

Free 3D permits translation and rotation on every axis. Plane Practice constrains both bodies to XY translation and Z rotation, so beginners can align catches without hidden depth drift. Touch shares the drag path; full orientation and depth controls are designed for desktop and controllers. No automatic ball aiming is applied. The optional demonstrations move the ken using the normal physical simulation. Reset restores the toy after a missed catch.
