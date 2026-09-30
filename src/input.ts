import { Vector3 } from 'three';
import type { KendamaPhysics } from './physics';
import { GripMotion } from './grip-motion';

const ROTATION_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
export const PRESET_ROTATION_SPEED_MULTIPLIER = 3;
const isFormControl = (target: EventTarget | null) => typeof HTMLElement !== 'undefined'
  && target instanceof HTMLElement && ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);

/** Mouse and keyboard prescribe one smoothed physical grip. */
export class GripInput {
  private pointer: number | null = null;
  private readonly dragOrigin = new Vector3();
  private readonly pointerHorizontal = new Vector3();
  private readonly pointerVertical = new Vector3();
  private startX = 0;
  private startY = 0;
  private startAngle = 0;
  private startPitch = 0;
  private startYaw = 0;
  private draggingRotation = false;
  private tilting = false;
  private readonly motion = new GripMotion();
  private readonly assistOffset = new Vector3();
  private assistApplied = false;
  private moving = false;
  private lastX = 0;
  private lastY = 0;
  private keys = new Set<string>();
  private shifted = false;
  private previousAxes = { roll: 0, pitch: 0, yaw: 0 };
  private endPointer: () => void;
  private enabled = true;
  private presetTransition = false;

  constructor(element: HTMLElement, private readonly physics: KendamaPhysics,
    private readonly project: (x: number, y: number, depth?: number) => Vector3, onReset: () => void,
    private readonly onIntent: () => void = () => {}) {
    this.sync();
    this.endPointer = () => {
      const pointer = this.pointer;
      this.pointer = null;
      element.classList.remove('dragging');
      if (pointer !== null && element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer);
    };
    element.addEventListener('contextmenu', event => event.preventDefault());
    element.addEventListener('pointerdown', event => {
      if (!this.enabled || this.pointer !== null || (event.button !== 0 && event.button !== 2)) return;
      this.onIntent();
      this.sync();
      this.pointer = event.pointerId;
      this.lastX = this.startX = event.clientX;
      this.lastY = this.startY = event.clientY;
      this.capturePointerFrame();
      this.startAngle = physics.targetAngle;
      this.startPitch = physics.targetPitch ?? 0;
      this.startYaw = physics.targetYaw ?? 0;
      this.tilting = event.shiftKey;
      this.draggingRotation = event.button === 2;
      element.setPointerCapture(event.pointerId);
      element.classList.add('dragging');
    });
    element.addEventListener('pointermove', event => {
      if (event.pointerId !== this.pointer) return;
      this.moving = true;
      this.lastX = event.clientX;
      this.lastY = event.clientY;
      if (this.draggingRotation && physics.spatial) {
        this.motion.targetPitch = this.startPitch + (event.clientY - this.startY) * 0.008;
        this.motion.targetYaw = this.startYaw + (event.clientX - this.startX) * 0.008;
      } else if (this.tilting || this.draggingRotation) {
        this.motion.targetAngle = this.startAngle - (event.clientX - this.startX) * 0.008;
      } else {
        this.motion.target.copy(this.dragOrigin)
          .addScaledVector(this.pointerHorizontal, event.clientX - this.startX)
          .addScaledVector(this.pointerVertical, event.clientY - this.startY);
        this.constrainTarget();
      }
    });
    element.addEventListener('pointerup', this.endPointer);
    element.addEventListener('pointercancel', this.endPointer);
    element.addEventListener('lostpointercapture', this.endPointer);
    window.addEventListener('blur', () => this.stop());
    element.addEventListener('wheel', event => {
      event.preventDefault();
      if (!this.enabled) return;
      this.presetTransition = false;
      this.onIntent();
      if (!this.moving) this.sync();
      this.moving = true;
      this.motion.targetAngle -= Math.max(-100, Math.min(100, event.deltaY)) * 0.003;
    }, { passive: false });
    window.addEventListener('keydown', event => {
      if (!this.enabled || event.ctrlKey || event.metaKey || event.altKey || isFormControl(event.target)) return;
      this.shifted = event.shiftKey;
      if (ROTATION_KEYS.has(event.code)) {
        event.preventDefault();
        // A reset/demo clears held keys; auto-repeat must not revive them.
        if (event.repeat && !this.keys.has(event.code)) return;
        this.presetTransition = false;
        this.onIntent();
        this.keys.add(event.code);
      }
      if (event.code === 'KeyR' && !event.repeat) { this.stop(); physics.reset(); this.sync(); onReset(); }
    });
    window.addEventListener('keyup', event => {
      this.keys.delete(event.code);
      this.shifted = event.shiftKey;
    });
  }

  private constrainTarget() {
    // The camera follows the grip, so horizontal travel, lift, and depth need
    // no world-space play box. Keep the existing lower reach and practice plane.
    this.motion.target.y = Math.max(0.12, this.motion.target.y);
    if (!this.physics.spatial) this.motion.target.z = 0;
  }

  private capturePointerFrame() {
    const depth = this.physics.target.z;
    const origin = this.project(this.startX, this.startY, depth);
    this.dragOrigin.copy(this.physics.target);
    this.pointerHorizontal.copy(this.project(this.startX + 1, this.startY, depth)).sub(origin);
    this.pointerVertical.copy(this.project(this.startX, this.startY + 1, depth)).sub(origin);
  }

  /** Re-measure pixel scale mid-drag. The grip keeps its motion so the
   * hand acceleration limit also holds across a viewport change. */
  resize(): void {
    if (this.pointer === null || this.tilting || this.draggingRotation) return;
    this.startX = this.lastX;
    this.startY = this.lastY;
    this.capturePointerFrame();
    this.dragOrigin.copy(this.motion.target);
  }

  /** Forget queued movement after reset/demo, preserving the current grip. */
  sync() {
    const hadAssist = this.assistApplied;
    const manualPosition = this.physics.target.clone();
    if (hadAssist) manualPosition.sub(this.assistOffset);
    this.motion.reset(manualPosition, this.physics.targetAngle,
      this.physics.targetPitch ?? 0, this.physics.targetYaw ?? 0);
    if (hadAssist) this.physics.target.copy(manualPosition);
    this.assistOffset.set(0, 0, 0);
    this.assistApplied = false;
    this.moving = false;
    this.presetTransition = false;
    this.previousAxes = { roll: 0, pitch: 0, yaw: 0 };
    if (this.pointer !== null) {
      this.startX = this.lastX;
      this.startY = this.lastY;
      this.capturePointerFrame();
      this.startAngle = this.physics.targetAngle;
      this.startPitch = this.physics.targetPitch ?? 0;
      this.startYaw = this.physics.targetYaw ?? 0;
    }
  }

  stop() { this.endPointer?.(); this.keys.clear(); this.shifted = false; this.sync(); }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) this.sync();
    else this.stop();
  }

  /** Smoothly present one receiving surface without moving the ball. */
  orientTo(angle: number) {
    if (!this.enabled) return;
    this.onIntent();
    if (!this.moving) this.sync();
    this.moving = true;
    this.presetTransition = true;
    const difference = angle - this.motion.angle;
    this.motion.targetAngle = this.motion.angle + Math.atan2(Math.sin(difference), Math.cos(difference));
    this.motion.targetPitch = 0;
    this.motion.targetYaw = 0;
  }

  setAssistOffset(offset: Vector3) { this.assistOffset.copy(offset); }

  clearAssistOffset() {
    this.assistOffset.set(0, 0, 0);
    this.assistApplied = false;
  }

  step(dt: number) {
    if (!this.enabled) return;
    const key = (positive: string, negative: string) => Number(this.keys.has(positive)) - Number(this.keys.has(negative));
    const axes = {
      roll: this.shifted ? 0 : key('ArrowLeft', 'ArrowRight'),
      pitch: this.physics.spatial ? key('ArrowDown', 'ArrowUp') : 0,
      yaw: this.physics.spatial && this.shifted ? key('ArrowRight', 'ArrowLeft') : 0,
    };
    const active = Object.values(axes).some(value => value !== 0);
    if (active) {
      if (!this.moving) this.sync();
      this.moving = true;
      this.presetTransition = false;
    }
    // Releasing a key cancels only that rotation axis's queued path.
    for (const [axis, value, target] of [
      ['roll', 'angle', 'targetAngle'], ['pitch', 'pitch', 'targetPitch'], ['yaw', 'yaw', 'targetYaw'],
    ] as const) {
      if (axes[axis]) this.motion[target] = this.motion[value] + axes[axis] * 3.2 * (dt + 0.04);
      else if (this.previousAxes[axis]) this.motion.stopRotation(axis);
    }
    this.previousAxes = axes;
    const hasAssist = this.assistOffset.lengthSq() > 1e-12;
    if (!this.moving && !hasAssist && !this.assistApplied) return;
    if (this.moving) {
      const speedScale = this.presetTransition ? PRESET_ROTATION_SPEED_MULTIPLIER : 1;
      this.motion.advance(dt, speedScale);
      if (this.presetTransition && this.motion.angle === this.motion.targetAngle
        && this.motion.pitch === this.motion.targetPitch && this.motion.yaw === this.motion.targetYaw) {
        this.presetTransition = false;
      }
    }
    this.physics.target.copy(this.motion.position).add(this.assistOffset);
    this.physics.targetAngle = this.motion.angle;
    this.physics.targetPitch = this.motion.pitch;
    this.physics.targetYaw = this.motion.yaw;
    this.assistApplied = hasAssist;
  }
}
