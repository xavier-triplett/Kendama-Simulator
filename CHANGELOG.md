# Changelog

## [Unreleased]

### Added

- Fit swing damping to a measured release and return angle with `npm run calibrate`.

### Fixed

- Account for drag across loose strands, contact between string nodes and momentum transferred to the ball.
- Reduce repeated collision solving while the ball and spike turn together, retaining continuous collision detection.
- Recover one missed physics tick after a slow frame without accumulating a long input delay.
- Account for string winding around the spinning ball and bearing on the crosspiece near the string hole.
- Advance loose string motion on the physics clock and follow fast turns and impacts between ticks.
- Keep the camera steady during fast orbits and pan only when the grip leaves the central region.
- Model the stopper knot's effect on ball balance, strand crossings, rubbing on the ball and rolling resistance on the ken.
- Initialize the ball rotation correctly when measuring or fitting swing damping.
- Stop queued pointer movement when a drag ends and keep other pointers from cancelling the active drag.
- Clear stale contact reports after resetting the ball.
- Keep the string outside the ball when its attachment faces directly away along the depth axis.
- Clear completed practice state when restoring a hanging start for a demo or mode change.
- Preserve model-loading errors and release partially loaded model resources after a failure.
- Clean up browser-driver resources on startup failure, report page exceptions, and return a failing exit status when checks fail.
- Correct the documented rotation speed of receiver presets.
