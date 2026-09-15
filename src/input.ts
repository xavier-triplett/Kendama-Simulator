import { Vector3 } from 'three';
import type { KendamaPhysics } from './physics';
import { GripMotion } from './grip-motion';
import { idleAxes, PadButtons, readPad } from './controller';

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

/** Mouse, keys and controller prescribe the same smoothed physical grip. */
export class GripInput {
  private pointer: number | null = null;
  private offset = new Vector3();
  private startX = 0;
  private startY = 0;
  private startAngle = 0;
  private startPitch = 0;
  private startYaw = 0;
  private draggingRotation = false;
  private tilting = false;
  private readonly motion = new GripMotion();
  private moving = false;
  private lastPointer = new Vector3();
  private lastX = 0;
  private lastY = 0;
  private keys = new Set<string>();
  private shifted = false;
  private padAxes = idleAxes();
  private readonly padButtons = new PadButtons();
  private focused = true;
  private previousAxes = idleAxes();
  controllerConnected = false;
  private endPointer: () => void;

  constructor(element: HTMLElement, private readonly physics: KendamaPhysics,
    project: (x: number, y: number, depth?: number) => Vector3, onReset: () => void,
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
      if (this.pointer !== null || (event.button !== 0 && event.button !== 2)) return;
      this.onIntent();
      this.sync();
      this.pointer = event.pointerId;
      this.lastX = this.startX = event.clientX;
      this.lastY = this.startY = event.clientY;
      this.lastPointer.copy(project(event.clientX, event.clientY, physics.target.z));
      this.offset.copy(physics.target).sub(this.lastPointer);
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
      this.lastPointer.copy(project(event.clientX, event.clientY, physics.target.z));
      if (this.draggingRotation && physics.spatial) {
        this.motion.targetPitch = this.startPitch + (event.clientY - this.startY) * 0.008;
        this.motion.targetYaw = this.startYaw + (event.clientX - this.startX) * 0.008;
      } else if (this.tilting || this.draggingRotation) {
        this.motion.targetAngle = this.startAngle - (event.clientX - this.startX) * 0.008;
      } else {
        this.motion.target.copy(this.lastPointer).add(this.offset);
        this.constrainTarget();
      }
    });
    element.addEventListener('pointerup', this.endPointer);
    element.addEventListener('pointercancel', this.endPointer);
    element.addEventListener('lostpointercapture', this.endPointer);
    window.addEventListener('blur', () => { this.focused = false; this.stop(); });
    window.addEventListener('focus', () => { this.focused = true; });
    element.addEventListener('wheel', event => {
      event.preventDefault();
      this.onIntent();
      if (!this.moving) this.sync();
      this.moving = true;
      this.motion.targetAngle -= Math.max(-100, Math.min(100, event.deltaY)) * 0.003;
    }, { passive: false });
    window.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      this.shifted = event.shiftKey;
      if (MOVE_KEYS.has(event.code)) {
        event.preventDefault();
        // A reset/demo clears held keys; auto-repeat must not revive them.
        if (event.repeat && !this.keys.has(event.code)) return;
        this.onIntent();
        this.keys.add(event.code);
      }
      if ((event.code === 'KeyT' || event.code === 'KeyF' || event.code === 'KeyG') && !event.repeat) this.stop();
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

  /** Forget queued movement after reset/demo, preserving the current grip. */
  sync() {
    this.motion.reset(this.physics.target, this.physics.targetAngle,
      this.physics.targetPitch ?? 0, this.physics.targetYaw ?? 0);
    this.moving = false;
    this.previousAxes = idleAxes();
    if (this.pointer !== null) {
      this.offset.copy(this.physics.target).sub(this.lastPointer);
      this.startX = this.lastX;
      this.startY = this.lastY;
      this.startAngle = this.physics.targetAngle;
      this.startPitch = this.physics.targetPitch ?? 0;
      this.startYaw = this.physics.targetYaw ?? 0;
    }
  }

  stop() { this.endPointer?.(); this.keys.clear(); this.shifted = false; this.padAxes = idleAxes(); this.sync(); }

  pollGamepad(): number[] {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = this.focused ? Array.from(pads).find(p => p?.connected && p.mapping === 'standard') ?? null : null;
    this.controllerConnected = !!pad;
    this.padAxes = readPad(pad, this.physics.spatial);
    const pressed = this.padButtons.poll(pad);
    if (Object.values(this.padAxes).some(value => value !== 0)) this.onIntent();
    return pressed;
  }

  step(dt: number) {
    const key = (positive: string, negative: string) => Number(this.keys.has(positive)) - Number(this.keys.has(negative));
    const axes = {
      x: this.padAxes.x + key('KeyD', 'KeyA'),
      y: this.padAxes.y + (this.shifted ? 0 : key('KeyW', 'KeyS')),
      z: this.physics.spatial ? this.padAxes.z + (this.shifted ? key('KeyS', 'KeyW') : 0) : 0,
      roll: this.padAxes.roll + (this.shifted ? 0 : key('ArrowLeft', 'ArrowRight')),
      pitch: this.physics.spatial ? this.padAxes.pitch + key('ArrowDown', 'ArrowUp') : 0,
      yaw: this.physics.spatial ? this.padAxes.yaw + (this.shifted ? key('ArrowRight', 'ArrowLeft') : 0) : 0,
    };
    const active = Object.values(axes).some(value => value !== 0);
    if (active) {
      if (!this.moving) this.sync();
      this.moving = true;
    }
    // Drive only the axes being pressed. Mouse orientation can be combined with
    // keyboard depth, and releasing a key cancels only that axis's queued path.
    const translation = new Vector3(axes.x * 0.8, axes.y * 2.0, axes.z * 0.8).clampLength(0, 2.4);
    for (const axis of ['x', 'y', 'z'] as const) {
      if (axes[axis]) this.motion.target[axis] = this.motion.position[axis] + translation[axis] * (dt + 0.04);
      else if (this.previousAxes[axis]) this.motion.stopTranslation(axis);
    }
    for (const [axis, value, target] of [
      ['roll', 'angle', 'targetAngle'], ['pitch', 'pitch', 'targetPitch'], ['yaw', 'yaw', 'targetYaw'],
    ] as const) {
      if (axes[axis]) this.motion[target] = this.motion[value] + axes[axis] * 3.2 * (dt + 0.04);
      else if (this.previousAxes[axis]) this.motion.stopRotation(axis);
    }
    if (active) this.constrainTarget();
    this.previousAxes = axes;
    if (!this.moving) return;
    this.motion.advance(dt);
    this.physics.target.copy(this.motion.position);
    this.physics.targetAngle = this.motion.angle;
    this.physics.targetPitch = this.motion.pitch;
    this.physics.targetYaw = this.motion.yaw;
  }
}
