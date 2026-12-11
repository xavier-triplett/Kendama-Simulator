import { BALL_RADIUS, ROPE_LENGTH } from '../src/physics';
import { TAMA_MASS } from '../src/materials';
import { fitSwing, measureSwing } from './swing';

const args = process.argv.slice(2).map(Number);
if (args.length !== 0 && args.length !== 3) {
  throw new Error('Usage: npm run calibrate -- <release degrees> <whole cycles> <final degrees>');
}
const [release = 20, cycles = 5, final] = args;
const result = args.length ? await fitSwing(release, cycles, final) : await measureSwing(release, cycles);
console.log(`Ball ${(BALL_RADIUS * 2000).toFixed(2)} mm, ${TAMA_MASS * 1000} g. String ${ROPE_LENGTH * 100} cm.`);
console.log(`Simulated ${cycles} cycles in ${result.seconds.toFixed(3)} s, ${release}° to ${result.degrees.toFixed(3)}°.`);
console.log(`${args.length ? 'Fitted' : 'Default'} damping ${result.damping.toFixed(5)} /s.`);
if (args.length) console.log(`Append ?swingDamping=${result.damping.toFixed(5)} to the app URL to try this fit.`);
