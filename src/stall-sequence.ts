import { Quaternion, Vector3 } from 'three';
import { CatchCushion } from './catch-cushion';
import { STEP, type KendamaPhysics } from './physics';
import { GripMotion } from './grip-motion';
import { commandBirdLaunch } from './bird-launch';
import { stallSupported, type StallKind } from './stall-contact';
import { SmallBirdTransfer } from './small-bird-transfer';
import { HandleStallTransfer } from './handle-stall-transfer';
import { HandleSpikeTransfer } from './handle-spike-transfer';

export const STALL_SEQUENCE_LABELS = ['Big bird', 'Small bird', 'Handle stall', 'Spike'] as const;
const STAGE_TICKS = 300;
const STALL_KINDS: StallKind[] = ['big', 'small', 'handle'];

/** Four physical balances in one run from the ordinary hanging reset.
 * Only the ken receives commands, through the player's hand-motion limits.
 */
export class StallSequence {
  private readonly grip = new GripMotion();
  private readonly cushion = new CatchCushion();
  private stage = 0;
  private tick = 0;
  private transfer: SmallBirdTransfer | HandleStallTransfer | HandleSpikeTransfer | null = null;
  readonly completedStages: string[] = [];
  finished = false;
  failed = false;

  constructor(private readonly physics: KendamaPhysics, private readonly finalStage = 3,
    startStage = 0) {
    this.stage = startStage;
    this.grip.reset(physics.target, physics.targetAngle, physics.targetPitch, physics.targetYaw);
    if (startStage === 2) this.transfer = new HandleStallTransfer(this.physics, this.grip, true);
  }

  get label() { return STALL_SEQUENCE_LABELS[this.stage]; }

  advance(): void {
    if (this.finished || this.failed) return;
    if (this.tick === STAGE_TICKS) {
      this.transfer?.advance();
      let supported: boolean | undefined;
      if (this.stage < 3) supported = stallSupported(this.physics, STALL_KINDS[this.stage]);
      else supported = this.transfer?.ready;
      const still = new Vector3().copy(this.physics.ball.linvel()).length() < 0.05;
      if (!supported || !still || (this.stage > 0 && !this.transfer?.ready)) {
        this.failed = true;
        return;
      }
      this.completedStages.push(this.label);
      if (this.stage === this.finalStage) { this.finished = true; return; }
      this.stage++;
      this.tick = 0;
      if (this.stage === 1) this.transfer = new SmallBirdTransfer(this.physics, this.grip);
      else if (this.stage === 2) this.transfer = new HandleStallTransfer(this.physics, this.grip);
      else this.transfer = new HandleSpikeTransfer(this.physics, this.grip);
    }
    if (this.stage === 0) {
      commandBirdLaunch(this.tick, this.physics, this.grip);
      const offset = new Vector3(-0.035, 0.061, 0).applyQuaternion(
        new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), this.grip.targetAngle));
      this.cushion.command(this.physics, this.grip, offset, this.tick >= 70,
        this.tick >= 70 && stallSupported(this.physics, 'big'));
    }
    else this.transfer!.advance();
    if (!this.physics.spatial) this.grip.target.z = 0;
    this.grip.advance(STEP);
    this.physics.target.copy(this.grip.position);
    this.physics.targetAngle = this.grip.angle;
    this.physics.targetPitch = this.grip.pitch;
    this.physics.targetYaw = this.grip.yaw;
    this.tick++;
  }
}
