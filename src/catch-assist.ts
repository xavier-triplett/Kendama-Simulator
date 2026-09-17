/** Optional input assistance aligns the held ken while leaving the ball fully dynamic. */
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import { cupFeature, type CupKind } from './cup-contact';
import type { KendamaPhysics } from './physics';
import { stallRim, type StallKind } from './stall-contact';

export type AssistLevel = 'off' | 'low' | 'high';
export type CatchReceiver = CupKind | 'spike' | 'big-bird' | 'small-bird' | 'handle-stall';

export class CatchAssist {
  private readonly correction = new Vector3();
  private readonly desired = new Vector3();
  private receiver: CatchReceiver | null = null;
  private level: AssistLevel = 'off';

  setLevel(level: AssistLevel) {
    this.level = level;
    if (level === 'off') this.reset();
  }

  setReceiver(receiver: CatchReceiver | null) {
    this.receiver = receiver;
    this.reset();
  }

  reset() { this.correction.set(0, 0, 0); }

  step(physics: KendamaPhysics, dt: number): Vector3 {
    this.desired.set(0, 0, 0);
    if (this.level !== 'off' && this.receiver) this.findCorrection(physics);
    const response = this.desired.lengthSq() > 0 ? 0.12 : 0.08;
    this.correction.lerp(this.desired, 1 - Math.exp(-dt / response));
    if (this.correction.lengthSq() < 1e-10) this.correction.set(0, 0, 0);
    return this.correction;
  }

  private findCorrection(physics: KendamaPhysics) {
    const receiver = this.receiver;
    if (!receiver) return;
    const ballVelocity = new Vector3().copy(physics.ball.linvel());
    if (ballVelocity.y > 0.25) return;

    const receiverPoint = new Vector3();
    const targetPoint = new Vector3().copy(physics.ball.translation());
    let approachHeight = 0;

    if (receiver === 'big' || receiver === 'small' || receiver === 'base') {
      const feature = cupFeature(physics, receiver);
      if (feature.normal.y < 0.8) return;
      receiverPoint.copy(feature.rim);
      approachHeight = targetPoint.clone().sub(receiverPoint).dot(feature.normal);
    } else {
      const localReceiver = receiver === 'spike'
        ? new Vector3(0, DIM.spikeTipY, 0)
        : stallRim(this.stallKind(receiver));
      receiverPoint.copy(localReceiver).applyQuaternion(physics.ken.rotation()).add(physics.ken.translation());
      targetPoint.set(0, DIM.ballHoleLipY + 0.005, 0)
        .applyQuaternion(new Quaternion().copy(physics.ball.rotation())).add(physics.ball.translation());
      approachHeight = targetPoint.y - receiverPoint.y;
    }

    const range = this.level === 'high' ? 0.11 : 0.08;
    if (approachHeight < -0.01 || approachHeight > range) return;
    const miss = targetPoint.sub(receiverPoint);
    miss.y = 0;
    const captureRadius = this.level === 'high' ? 0.06 : 0.04;
    if (miss.length() > captureRadius) return;
    const maximumCorrection = this.level === 'high' ? 0.035 : 0.02;
    if (miss.length() > maximumCorrection) miss.setLength(maximumCorrection);
    this.desired.copy(miss);
    const cushion = Math.min(this.level === 'high' ? 0.02 : 0.012,
      Math.max(0, -ballVelocity.y - 0.55) * 0.012);
    this.desired.y = -cushion;
  }

  private stallKind(receiver: Exclude<CatchReceiver, CupKind | 'spike'>): StallKind {
    if (receiver === 'big-bird') return 'big';
    if (receiver === 'small-bird') return 'small';
    return 'handle';
  }
}

export const NO_ASSIST = new Vector3();
