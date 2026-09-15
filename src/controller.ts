export type GripAxes = { x: number; y: number; z: number; roll: number; pitch: number; yaw: number };
export const idleAxes = (): GripAxes => ({ x: 0, y: 0, z: 0, roll: 0, pitch: 0, yaw: 0 });
export type PadSnapshot = Pick<Gamepad, 'axes' | 'buttons' | 'mapping'>;

// Radial dead zones retain tiny intentional movements without idle stick drift.
function stick(x = 0, y = 0): [number, number] {
  const magnitude = Math.hypot(x, y);
  if (magnitude <= 0.14) return [0, 0];
  const scale = Math.min(1, (magnitude - 0.14) / 0.86) ** 1.5 / magnitude;
  return [x * scale, y * scale];
}

export function readPad(pad: PadSnapshot | null, spatial: boolean): GripAxes {
  if (!pad || pad.mapping !== 'standard') return idleAxes();
  const [x, z] = stick(pad.axes[0], pad.axes[1]);
  const [roll, pitch] = stick(pad.axes[2], pad.axes[3]);
  const button = (index: number) => pad.buttons[index]?.value ?? 0;
  const trigger = (index: number) => Math.max(0, (button(index) - 0.04) / 0.96);
  return {
    x, y: trigger(7) - trigger(6) + (spatial ? 0 : -z), z: spatial ? z : 0,
    roll: -roll, pitch: spatial ? pitch : 0,
    yaw: spatial ? button(4) - button(5) : 0,
  };
}

export class PadButtons {
  private previous = new Set<number>();
  private identity: string | null = null;
  poll(pad: Gamepad | null): number[] {
    const identity = pad ? `${pad.index}:${pad.id}` : null;
    if (identity !== this.identity) this.previous.clear();
    this.identity = identity;
    const held = new Set<number>();
    if (pad?.mapping === 'standard') pad.buttons.forEach((button, index) => {
      if (button.pressed) held.add(index);
    });
    const pressed = [...held].filter(index => !this.previous.has(index));
    this.previous = held;
    return pressed;
  }
}
