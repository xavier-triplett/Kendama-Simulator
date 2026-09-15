/** Optional local diagnostics: open ?profile to measure real browser frames. */
export class FrameProfile {
  private readonly output = document.createElement('output');
  private elapsed = 0;
  private frames = 0;
  private physics = 0;
  private rendering = 0;
  private worst = 0;
  private intervals = 0;
  private readonly history: string[] = [];

  constructor() {
    this.output.id = 'frame-profile';
    this.output.style.cssText = 'position:fixed;right:16px;top:70px;z-index:20;padding:8px;background:#111d;color:white;font:12px monospace;pointer-events:none;white-space:pre';
    this.output.textContent = 'Measuring frames…';
    document.body.appendChild(this.output);
  }

  record(elapsed: number, physics: number, rendering: number, intervals: number) {
    this.elapsed += elapsed;
    this.frames++;
    this.physics += physics;
    this.rendering += rendering;
    this.worst = Math.max(this.worst, physics + rendering);
    this.intervals += intervals;
    if (this.elapsed < 2) return;
    this.history.unshift(`${(this.frames / this.elapsed).toFixed(1)} fps\n`
      + `Physics ${(this.physics / this.frames).toFixed(2)} ms/frame\n`
      + `Render CPU ${(this.rendering / this.frames).toFixed(2)} ms/frame\n`
      + `Peak CPU ${this.worst.toFixed(2)} ms\n`
      + `${(this.intervals / this.elapsed).toFixed(0)} physics intervals/s`);
    this.history.length = Math.min(this.history.length, 3);
    this.output.textContent = this.history.join('\n\n');
    this.elapsed = this.frames = this.physics = this.rendering = this.worst = this.intervals = 0;
  }
}
