import { Vector3 } from 'three';
import type { KendamaPhysics } from './physics';

/** Pointer Events make the same grip path usable by mouse, pen, and touch. */
export class GripInput {
  private pointer: number | null = null;
  private offset = new Vector3();
  private tiltStartX = 0;
  private tiltStartAngle = 0;
  private tilting = false;

  constructor(element: HTMLElement, physics: KendamaPhysics,
    project: (x: number, y: number) => Vector3, onReset: () => void) {
    element.addEventListener('pointerdown', event => {
      if (this.pointer !== null || event.button !== 0) return;
      this.pointer = event.pointerId;
      this.offset.copy(physics.target).sub(project(event.clientX, event.clientY));
      this.tiltStartX = event.clientX;
      this.tiltStartAngle = physics.targetAngle;
      this.tilting = event.shiftKey;
      element.setPointerCapture(event.pointerId);
      element.classList.add('dragging');
    });
    element.addEventListener('pointermove', event => {
      if (event.pointerId !== this.pointer) return;
      if (this.tilting) {
        physics.targetAngle = this.tiltStartAngle - (event.clientX - this.tiltStartX) * 0.008;
      } else {
        const point = project(event.clientX, event.clientY).add(this.offset);
        physics.target.set(Math.max(-0.65, Math.min(0.65, point.x)), Math.max(0.12, Math.min(0.95, point.y)), 0);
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
      physics.targetAngle -= Math.max(-100, Math.min(100, event.deltaY)) * 0.003;
    }, { passive: false });
    window.addEventListener('keydown', event => {
      if (event.code === 'KeyD') end();
      if (event.code === 'KeyR') { end(); physics.reset(); onReset(); }
    });
  }
}
