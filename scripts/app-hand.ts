/**
 * A hand on the running app: real mouse and keyboard input into a headless
 * browser that runs the app's own frame loop, with the app's state and HUD
 * read back. Nothing is injected into the physics; the ken goes only where
 * the pointer events take it.
 *
 *   AppHand.open(url)        start a browser on the app
 *   grab() / reach() / letGo  drag the ken in world meters
 *   tap(code)                press a key
 *   snapshot() / hud()       what the app reports
 *   screenshot(file)         what the app shows
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

type Point = { x: number; y: number; z: number };
export type Snapshot = {
  // `ticks` counts physics steps, so simulated time can be told apart from the clock on the wall.
  frames: number; ticks: number; spatial: boolean; timeScale: number;
  ken: Point; ball: Point; ballVelocity: Point; ballRotation: Point & { w: number }; ballSpin: Point;
  target: [number, number, number];
  angle: number; touchingKen: boolean; ropeDistance: number; stringLength: number; stringBends: number;
  stringLeavesKen: [number, number, number];
};
export type Hud = { status: string; mode: string; pace: string; attempts: string };
type Reply = { id?: number; result?: Record<string, unknown>; error?: { message: string } };

const BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
// A mouse reports about this often; the app smooths what arrives.
const MOUSE_INTERVAL = 1000 / 120;
// A page that has not answered in this long has hung or gone.
const REPLY_TIMEOUT = 30000;
const KEY_NAMES: Record<string, [string, number]> = {
  ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
  Escape: ['Escape', 27],
};

export const sleep = (milliseconds: number) => new Promise<void>(done => { setTimeout(done, milliseconds); });

async function releaseBrowser(browser: ChildProcess | undefined, socket: WebSocket | undefined, profile: string): Promise<void> {
  socket?.close();
  browser?.kill();
  await sleep(300);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Chromium can still be releasing files after its process exits.
    console.warn(`Left the browser's temporary profile behind: ${profile}`);
  }
}

/** The browser key name and Windows key code for a physical key such as `KeyA`. */
function keyFor(code: string): [string, number] {
  const named = KEY_NAMES[code];
  if (named) return named;
  const character = code.replace(/^Key|^Digit/, '');
  if (character.length !== 1) throw new Error(`No key mapping for ${code}`);
  return [character.toLowerCase(), character.charCodeAt(0)];
}

export class AppHand {
  private nextId = 0;
  private readonly pending = new Map<number, (reply: Reply) => void>();
  private gone = false;
  private mouseX = 0;
  private mouseY = 0;
  private held = false;
  // Where the current drag began, on screen and in the world, and the world
  // meters one pixel of mouse travel moves the ken's target.
  private grabX = 0;
  private grabY = 0;
  private perPixel = { xx: 0, xy: 0, yx: 0, yy: 0 };

  private constructor(private readonly browser: ChildProcess, private readonly socket: WebSocket,
    private readonly profile: string) {
    socket.addEventListener('message', event => {
      const reply = JSON.parse(String(event.data)) as Reply;
      if (reply.id === undefined) return;
      const settle = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      settle?.(reply);
    });
    // A browser that dies must fail whatever was waiting on it, not leave it waiting.
    socket.addEventListener('close', () => {
      this.gone = true;
      for (const settle of this.pending.values()) settle({ error: { message: 'the browser closed the connection' } });
      this.pending.clear();
    });
  }

  /** Start a headless browser on the app and wait until its physics and model are ready. */
  static async open(url: string, width = 1280, height = 800): Promise<AppHand> {
    const executable = [process.env.KENDAMA_BROWSER, ...BROWSERS].find(path => path !== undefined && existsSync(path));
    if (!executable) throw new Error('No Chrome or Edge found. Set KENDAMA_BROWSER to a Chromium browser.');
    // A throwaway profile keeps this well away from anyone's own browser.
    const profile = mkdtempSync(join(tmpdir(), 'kendama-hand-'));
    let browser: ChildProcess | undefined;
    let socket: WebSocket | undefined;
    let hand: AppHand | undefined;
    try {
      browser = spawn(executable, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
        `--window-size=${width},${height}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', 'about:blank'],
      { stdio: 'ignore', windowsHide: true });
      let startupError: Error | undefined;
      browser.on('error', error => { startupError = error; });
      const portFile = join(profile, 'DevToolsActivePort');
      let port = '';
      for (let attempt = 0; attempt < 150 && port === ''; attempt++) {
        await sleep(100);
        if (startupError) throw startupError;
        if (browser.exitCode !== null || browser.signalCode !== null) throw new Error('The browser exited during startup.');
        // The file appears before the browser has finished writing it, and is locked until then.
        try {
          const portContent = readFileSync(portFile, 'utf8');
          port = portContent.split('\n')[0].trim();
        } catch {
          port = '';
        }
      }
      if (port === '') throw new Error('The browser did not open its control port.');
      const opened = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`,
        { method: 'PUT', signal: AbortSignal.timeout(REPLY_TIMEOUT) });
      if (!opened.ok) throw new Error(`Could not open the browser page (HTTP ${opened.status}).`);
      const page: unknown = await opened.json();
      if (typeof page !== 'object' || page === null || !('webSocketDebuggerUrl' in page)
        || typeof page.webSocketDebuggerUrl !== 'string') throw new Error('The browser did not provide a page connection.');
      const pageSocket = new WebSocket(page.webSocketDebuggerUrl);
      socket = pageSocket;
      await new Promise<void>((ready, failed) => {
        const finish = (error?: Error) => {
          clearTimeout(timeout);
          pageSocket.removeEventListener('open', onOpen);
          pageSocket.removeEventListener('error', onError);
          pageSocket.removeEventListener('close', onError);
          if (error) failed(error);
          else ready();
        };
        const onOpen = () => finish();
        const onError = () => finish(new Error('Could not connect to the browser page.'));
        const timeout = setTimeout(() => finish(new Error('The browser page connection timed out.')), REPLY_TIMEOUT);
        pageSocket.addEventListener('open', onOpen);
        pageSocket.addEventListener('error', onError);
        pageSocket.addEventListener('close', onError);
      });
      hand = new AppHand(browser, pageSocket, profile);
      await hand.send('Page.enable');
      for (let attempt = 0; attempt < 300; attempt++) {
        const ready = await hand.evaluate<boolean>('Boolean(window.__kendama?.snapshot?.().ready)');
        if (ready) return hand;
        await sleep(100);
      }
      throw new Error(`The app at ${url} did not finish loading.`);
    } catch (error) {
      if (hand) await hand.close();
      else await releaseBrowser(browser, socket, profile);
      throw error;
    }
  }

  private send(method: string, parameters: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return new Promise((done, failed) => {
      if (this.gone) {
        failed(new Error(`${method}: the browser closed the connection`));
        return;
      }
      const id = ++this.nextId;
      const overdue = setTimeout(() => {
        this.pending.delete(id);
        failed(new Error(`${method}: the browser did not answer`));
      }, REPLY_TIMEOUT);
      this.pending.set(id, reply => {
        clearTimeout(overdue);
        if (reply.error) failed(new Error(`${method}: ${reply.error.message}`));
        else done(reply.result ?? {});
      });
      try {
        this.socket.send(JSON.stringify({ id, method, params: parameters }));
      } catch (error) {
        clearTimeout(overdue);
        this.pending.delete(id);
        failed(error);
      }
    });
  }

  /** Read a value out of the page. Used for the app's own reports, never to steer the physics. */
  async evaluate<Value>(expression: string): Promise<Value> {
    const reply = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    const details = reply.exceptionDetails;
    if (typeof details === 'object' && details !== null) {
      const exception = Reflect.get(details, 'exception');
      let message = 'Browser page evaluation failed.';
      if (typeof exception === 'object' && exception !== null) {
        const description = Reflect.get(exception, 'description');
        if (typeof description === 'string') message = description;
      }
      throw new Error(message);
    }
    const result = reply.result as { value?: Value } | undefined;
    return result?.value as Value;
  }

  snapshot(): Promise<Snapshot> {
    return this.evaluate<Snapshot>('window.__kendama.snapshot()');
  }

  hud(): Promise<Hud> {
    return this.evaluate<Hud>(`(() => { const text = id => document.querySelector(id)?.textContent ?? '';
      return { status: text('#status'), mode: text('#mode'), pace: text('#pace'), attempts: text('#attempts') }; })()`);
  }

  /** Pick a practice drill as the dropdown would. */
  async chooseDrill(id: string): Promise<void> {
    await this.evaluate(`(() => { const drill = document.querySelector('#drill'); drill.value = ${JSON.stringify(id)};
      drill.dispatchEvent(new Event('change')); })()`);
  }

  private mouse(type: string): Promise<Record<string, unknown>> {
    let button = 'none';
    if (this.held || type !== 'mouseMoved') button = 'left';
    let buttons = 0;
    if (this.held) buttons = 1;
    return this.send('Input.dispatchMouseEvent', { type, x: this.mouseX, y: this.mouseY, button, buttons,
      clickCount: 1, pointerType: 'mouse' });
  }

  async moveTo(x: number, y: number): Promise<void> {
    this.mouseX = x;
    this.mouseY = y;
    await this.mouse('mouseMoved');
  }

  /**
   * Press the mouse on the scene to take hold of the ken. The app fixes its
   * pixel-to-world scale for the whole drag at this moment, so read the same
   * scale here: `reach` can then ask for a hand movement in meters.
   */
  async grab(x = 640, y = 560): Promise<void> {
    await this.moveTo(x, y);
    const [origin, right, down] = await this.evaluate<[number, number, number][]>(
      `[[${x}, ${y}], [${x + 1}, ${y}], [${x}, ${y + 1}]].map(([px, py]) => window.__kendama.project(px, py))`);
    this.perPixel = { xx: right[0] - origin[0], xy: right[1] - origin[1], yx: down[0] - origin[0], yy: down[1] - origin[1] };
    this.grabX = x;
    this.grabY = y;
    this.held = true;
    await this.mouse('mousePressed');
  }

  /** Move the held ken to a place `dx`, `dy` meters from where it was grabbed. */
  async reach(dx: number, dy: number): Promise<void> {
    const { xx, xy, yx, yy } = this.perPixel;
    const determinant = xx * yy - yx * xy;
    const pixelsRight = (dx * yy - dy * yx) / determinant;
    const pixelsDown = (dy * xx - dx * xy) / determinant;
    await this.moveTo(this.grabX + pixelsRight, this.grabY + pixelsDown);
  }

  async letGo(): Promise<void> {
    this.held = false;
    await this.mouse('mouseReleased');
  }

  /** Press and release one key, named by its physical code such as `KeyA` or `ArrowLeft`. */
  async tap(code: string, holdMilliseconds = 40): Promise<void> {
    const [key, windowsVirtualKeyCode] = keyFor(code);
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode });
    await sleep(holdMilliseconds);
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode });
  }

  /**
   * Move the hand for `seconds`, asking `where` for its place in meters from
   * the grab at each mouse report. `where` is given the time and the app's
   * latest state, as eyes on the screen would have it. The hand keeps its own
   * steady pace: it never waits for the screen before moving again.
   */
  async follow(seconds: number, where: (time: number, seen: Snapshot) => [number, number] | undefined,
    watch?: (time: number, seen: Snapshot) => void): Promise<void> {
    let seen = await this.snapshot();
    let looking = false;
    let failure: unknown;
    const failed = (error: unknown) => { failure ??= error; };
    const start = performance.now();
    for (let report = 0; failure === undefined; report++) {
      const time = (performance.now() - start) / 1000;
      if (time >= seconds) break;
      if (!looking) {
        looking = true;
        this.snapshot().then(latest => { seen = latest; }, failed).finally(() => { looking = false; });
      }
      const place = where(time, seen);
      if (place) this.reach(place[0], place[1]).catch(failed);
      watch?.(time, seen);
      const due = start + (report + 1) * MOUSE_INTERVAL;
      await sleep(Math.max(0, due - performance.now()));
    }
    // Let the last look and the last mouse report arrive before anything else is asked of the app.
    await this.snapshot().catch(failed);
    if (failure !== undefined) throw failure;
  }

  /** Watch the app for `seconds` without touching it. */
  async watch(seconds: number, see: (time: number, seen: Snapshot) => void): Promise<void> {
    await this.follow(seconds, () => undefined, see);
  }

  async screenshot(file: string): Promise<void> {
    const shot = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(file, Buffer.from(String(shot.data), 'base64'));
  }

  async close(): Promise<void> {
    await this.send('Browser.close').catch(() => undefined);
    await releaseBrowser(this.browser, this.socket, this.profile);
  }
}
