# Changelog

## [Unreleased]

### Fixed

- Stop queued pointer movement when a drag ends and keep other pointers from cancelling the active drag.
- Clear stale contact reports after resetting the ball.
- Keep the string outside the ball when its attachment faces directly away along the depth axis.
- Clear completed practice state when restoring a hanging start for a demo or mode change.
- Preserve model-loading errors and release partially loaded model resources after a failure.
- Clean up browser-driver resources on startup failure, report page exceptions, and return a failing exit status when checks fail.
- Correct the documented rotation speed of receiver presets.
