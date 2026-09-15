/** Quiet synthesized wood impacts; no samples or third-party sound assets. */
export class ImpactAudio {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private muted = false;
  private previous: { x: number; y: number; z: number } | null = null;
  private elapsedSinceImpact = 1;

  /** Call from a pointer, keyboard, or gamepad gesture. */
  unlock(): void {
    if (typeof globalThis.AudioContext !== 'function') return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = this.muted ? 0 : 0.28;
        this.output.connect(this.context.destination);
        this.noise = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 0.035), this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state !== 'running' && this.context.state !== 'closed') {
        void this.context.resume().catch(() => {});
      }
    } catch {
      // Audio is optional when a browser or device cannot create an output.
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.context && this.output) {
      this.output.gain.setTargetAtTime(muted ? 0 : 0.28, this.context.currentTime, 0.005);
    }
  }

  observe(velocity: { x: number; y: number; z: number }, touchingKen: boolean, dt: number): void {
    if (![velocity.x, velocity.y, velocity.z, dt].every(Number.isFinite)) {
      this.previous = null;
      return;
    }
    const previous = this.previous;
    this.previous = { ...velocity };
    this.elapsedSinceImpact += Math.max(0, dt);
    if (!previous || !touchingKen || dt <= 0 || dt > 0.1) return;
    const change = Math.hypot(velocity.x - previous.x, velocity.y - previous.y, velocity.z - previous.z);
    // Resting contact carries weight but does not make repeated impact sounds.
    if (change < 0.24 || this.elapsedSinceImpact < 0.10 || this.muted || this.context?.state !== 'running') return;
    this.elapsedSinceImpact = 0;
    this.clack(Math.min(1, (change - 0.18) / 2.5));
  }

  private clack(strength: number): void {
    const context = this.context;
    if (!context || !this.output || !this.noise) return;
    const now = context.currentTime;
    const volume = 0.035 + strength * 0.10;
    const body = context.createOscillator();
    const bodyGain = context.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(620 + strength * 220, now);
    body.frequency.exponentialRampToValueAtTime(350, now + 0.06);
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(volume, now + 0.001);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    body.connect(bodyGain).connect(this.output);

    const tap = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const tapGain = context.createGain();
    tap.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = 1900;
    filter.Q.value = 0.8;
    tapGain.gain.setValueAtTime(volume * 0.6, now);
    tapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
    tap.connect(filter).connect(tapGain).connect(this.output);
    body.onended = () => {
      body.disconnect(); bodyGain.disconnect();
      tap.disconnect(); filter.disconnect(); tapGain.disconnect();
    };
    body.start(now); body.stop(now + 0.09);
    tap.start(now); tap.stop(now + 0.035);
  }

  dispose(): void {
    if (this.context) void this.context.close().catch(() => {});
    this.context = null;
    this.output = null;
    this.noise = null;
  }
}
