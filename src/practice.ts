/** Individual drills track attempts and recognize stable physical catches. */
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import { cupSupported, type CupKind } from './cup-contact';
import type { KendamaPhysics } from './physics';
import { stallSupported } from './stall-contact';

export type CatchReceiver = CupKind | 'spike' | 'big-bird' | 'small-bird' | 'handle-stall';
export type PracticeDrillId = 'free' | 'around-the-world' | CatchReceiver;

export type PracticeDrill = {
  id: PracticeDrillId;
  label: string;
  receiver: CatchReceiver | null;
  orientationKey: string;
  angle: number;
};

export type PracticeBests = Partial<Record<PracticeDrillId, number>>;
type SavePracticeBests = (bests: PracticeBests) => void;
const ATTEMPT_HEIGHT_MARGIN = 0.01;
const WORLD_RECEIVERS = ['big', 'small', 'base', 'spike'] as const;
const WORLD_LABELS = ['Big cup', 'Small cup', 'Base cup', 'Spike'] as const;

export function spikeSupported(physics: KendamaPhysics): boolean {
  if (!physics.touchingKen() || new Vector3().copy(physics.ball.linvel()).length() >= 0.08) return false;
  const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(physics.ken.rotation())
    .add(physics.ken.translation()).sub(physics.ball.translation())
    .applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
  return tip.y > DIM.ballHoleLipY + 0.004 && tip.y < DIM.ballRadius - 0.002
    && Math.hypot(tip.x, tip.z) < 0.008;
}

export const PRACTICE_DRILLS: PracticeDrill[] = [
  { id: 'free', label: 'Free play', receiver: null, orientationKey: '', angle: 0 },
  { id: 'big', label: 'Big cup', receiver: 'big', orientationKey: 'A', angle: -Math.PI / 2 },
  { id: 'small', label: 'Small cup', receiver: 'small', orientationKey: 'D', angle: Math.PI / 2 },
  { id: 'base', label: 'Base cup', receiver: 'base', orientationKey: 'S', angle: Math.PI },
  { id: 'spike', label: 'Spike', receiver: 'spike', orientationKey: 'W', angle: 0 },
  { id: 'big-bird', label: 'Big bird', receiver: 'big-bird', orientationKey: '', angle: -0.3 },
  { id: 'small-bird', label: 'Small bird', receiver: 'small-bird', orientationKey: '', angle: 0.3 },
  { id: 'handle-stall', label: 'Handle stall', receiver: 'handle-stall', orientationKey: '', angle: Math.PI / 2 },
  { id: 'around-the-world', label: 'Around the world', receiver: null, orientationKey: '', angle: 0 },
];

export class PracticeSession {
  private drill = PRACTICE_DRILLS[0];
  private stableTicks = 0;
  private stage = 0;
  private caught = false;
  private ballWasAbove = false;
  private attemptAdvancedSinceReset = false;
  private readonly attemptCounts: Partial<Record<PracticeDrillId, number>> = {};
  private readonly bests: PracticeBests;
  attempts = 0;

  constructor(initialBests: PracticeBests = {}, private readonly saveBests: SavePracticeBests = () => undefined) {
    this.bests = { ...initialBests };
  }

  get current() { return this.drill; }
  get active() { return this.drill.id !== 'free'; }
  get personalBest() { return this.bests[this.drill.id] ?? null; }
  get receiver(): CatchReceiver | null {
    if (this.drill.id === 'around-the-world') return WORLD_RECEIVERS[Math.min(this.stage, 3)];
    return this.drill.receiver;
  }

  select(id: PracticeDrillId) {
    if (this.active) this.attemptCounts[this.drill.id] = this.caught ? 1 : this.attempts;
    this.drill = PRACTICE_DRILLS.find(drill => drill.id === id) ?? PRACTICE_DRILLS[0];
    this.attempts = this.active ? this.attemptCounts[this.drill.id] ?? 1 : 0;
    if (this.active) this.attemptCounts[this.drill.id] = this.attempts;
    this.stableTicks = 0;
    this.stage = 0;
    this.caught = false;
    this.ballWasAbove = false;
    this.attemptAdvancedSinceReset = false;
  }

  retry() {
    if (!this.active) return;
    if (this.caught) this.attempts = 1;
    else if (!this.attemptAdvancedSinceReset) this.attempts++;
    this.attemptCounts[this.drill.id] = this.attempts;
    this.stableTicks = 0;
    this.stage = 0;
    this.caught = false;
    this.ballWasAbove = false;
    this.attemptAdvancedSinceReset = false;
  }

  ignoreMotion() {
    if (this.caught) {
      this.attempts = 1;
      this.attemptCounts[this.drill.id] = 1;
      this.attemptAdvancedSinceReset = false;
    }
    this.caught = false;
    this.ballWasAbove = false;
    this.stableTicks = 0;
    this.stage = 0;
  }

  observe(physics: KendamaPhysics): boolean {
    if (!this.active || this.caught) {
      this.stableTicks = 0;
      return false;
    }
    this.observeAttempt(physics);
    if (!this.supported(physics)) {
      this.stableTicks = 0;
      return false;
    }
    this.stableTicks++;
    if (this.stableTicks < 24) return false;
    if (this.drill.id === 'around-the-world') {
      this.stage++;
      this.stableTicks = 0;
      if (this.stage < 4) return false;
    }
    this.caught = true;
    if (this.personalBest === null || this.attempts < this.personalBest) {
      this.bests[this.drill.id] = this.attempts;
      this.saveBests({ ...this.bests });
    }
    return true;
  }

  status(): string {
    if (!this.active) return '';
    const best = this.personalBest ?? '—';
    if (this.caught) {
      return `${this.drill.label} caught · ${this.attempts} ${this.attempts === 1 ? 'attempt' : 'attempts'} · PB ${best}`;
    }
    const progress = this.drill.id === 'around-the-world' ? ` · ${this.stage}/4 · Next: ${WORLD_LABELS[this.stage]}` : '';
    return `${this.drill.label}${progress} · attempt ${this.attempts} · PB ${best} · Press R or B to reset`;
  }

  private supported(physics: KendamaPhysics): boolean {
    const receiver = this.receiver;
    if (receiver === 'big' || receiver === 'small' || receiver === 'base') {
      return cupSupported(physics, receiver, 0.08);
    }
    if (this.drill.id === 'big-bird') return this.still(physics) && stallSupported(physics, 'big');
    if (this.drill.id === 'small-bird') return this.still(physics) && stallSupported(physics, 'small');
    if (this.drill.id === 'handle-stall') return this.still(physics) && stallSupported(physics, 'handle');
    return receiver === 'spike' && spikeSupported(physics);
  }

  private still(physics: KendamaPhysics) {
    return new Vector3().copy(physics.ball.linvel()).length() < 0.08;
  }

  private observeAttempt(physics: KendamaPhysics) {
    const relativeHeight = physics.ball.translation().y - physics.ken.translation().y;
    if (relativeHeight > ATTEMPT_HEIGHT_MARGIN) {
      this.ballWasAbove = true;
      return;
    }
    if (!this.ballWasAbove || relativeHeight >= -ATTEMPT_HEIGHT_MARGIN) return;
    this.attempts++;
    this.stage = 0;
    this.stableTicks = 0;
    this.attemptCounts[this.drill.id] = this.attempts;
    this.ballWasAbove = false;
    this.attemptAdvancedSinceReset = true;
  }
}
