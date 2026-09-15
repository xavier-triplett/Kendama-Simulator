import { Vector3 } from 'three';
import type { KendamaPhysics } from './physics';
import { GripMotion } from './grip-motion';

/** Pointer Events make the same grip path usable by mouse, pen, and touch. */
export class GripInput {
  private pointer: number | null = null;
  private offset = new Vector3();
  private tiltStartX = 0;
  private tiltStartAngle = 0;
  private tilting = false;
  private readonly motion = new GripMotion();
  private moving = false;
  private lastPointer = new Vector3();
  private lastPointerX = 0;

  constructor(element: HTMLElement, private readonly physics: KendamaPhysics,
    project: (x: number, y: number) => Vector3, onReset: () => void) {
    this.sync();
    element.addEventListener('pointerdown', event => {
      if (this.pointer !== null || event.button !== 0) return;
      this.sync();
      this.pointer = event.pointerId;
      this.lastPointerX = event.clientX;
      this.lastPointer.copy(project(event.clientX, event.clientY));
      this.offset.copy(physics.target).sub(this.lastPointer);
      this.tiltStartX = event.clientX;
      this.tiltStartAngle = physics.targetAngle;
      this.tilting = event.shiftKey;
      element.setPointerCapture(event.pointerId);
      element.classList.add('dragging');
    });
    element.addEventListener('pointermove', event => {
      if (event.pointerId !== this.pointer) return;
      this.moving = true;
      this.lastPointerX = event.clientX;
      this.lastPointer.copy(project(event.clientX, event.clientY));
      if (this.tilting) {
        this.motion.targetAngle = this.tiltStartAngle - (event.clientX - this.tiltStartX) * 0.008;
      } else {
        const point = this.lastPointer.clone().add(this.offset);
        this.motion.target.set(Math.max(-0.65, Math.min(0.65, point.x)), Math.max(0.12, Math.min(0.95, point.y)), 0);
      }
    });
    const end = () => {
      const pointer = this.pointer;
      this.pointer = null;
      element.classList.remove('dragging');
      if (pointer !== null && element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer);
    };
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    element.addEventListener('lostpointercapture', end);
    window.addEventListener('blur', end);
    element.addEventListener('wheel', event => {
      event.preventDefault();
      if (!this.moving) this.sync();
      this.moving = true;
      this.motion.targetAngle -= Math.max(-100, Math.min(100, event.deltaY)) * 0.003;
    }, { passive: false });
    window.addEventListener('keydown', event => {
      if (event.code === 'KeyD') { end(); this.sync(); }
      if (event.code === 'KeyR') { end(); physics.reset(); this.sync(); onReset(); }
    });
  }

  /** Forget queued input after reset or a demo, without changing the ken. */
  sync() {
    this.motion.reset(this.physics.target, this.physics.targetAngle);
    this.moving = false;
    if (this.pointer !== null) {
      this.offset.copy(this.physics.target).sub(this.lastPointer);
      this.tiltStartX = this.lastPointerX;
      this.tiltStartAngle = this.physics.targetAngle;
    }
  }

  step(dt: number) {
    if (!this.moving) return;
    this.motion.advance(dt);
    this.physics.target.copy(this.motion.position);
    this.physics.targetAngle = this.motion.angle;
  }
}
