/** Browser protocol failures must reject the driver without leaving pending work. */
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { AppHand } from '../scripts/app-hand';

class Socket extends EventTarget {
  failure: Error | undefined;
  result: Record<string, unknown> = {};
  send(message: string) {
    if (this.failure) throw this.failure;
    const request = JSON.parse(message);
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ id: request.id, result: this.result }),
    })));
  }
}

test('browser page exceptions reject evaluation while normal values are returned', async () => {
  const socket = new Socket();
  const hand: AppHand = Reflect.construct(AppHand, [{}, socket, 'unused']);
  socket.result = { exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: page failed' } } };
  await assert.rejects(hand.evaluate('throw new Error("page failed")'), /page failed/);
  socket.result = { result: { value: 42 } };
  assert.equal(await hand.evaluate('42'), 42);
});

test('a synchronous socket failure rejects immediately and leaves no pending request', async () => {
  const socket = new Socket();
  const hand: AppHand = Reflect.construct(AppHand, [{}, socket, 'unused']);
  socket.failure = new Error('Socket unavailable');
  await assert.rejects(hand.snapshot(), /Socket unavailable/);
  assert.equal(Reflect.get(hand, 'pending').size, 0);
  socket.failure = undefined;
  socket.result = { result: { value: true } };
  assert.equal(await hand.evaluate('true'), true);
});

for (const failure of ['spawn', 'page request']) {
  test(`browser startup cleans up its process and profile after a ${failure} failure`, async () => {
    const browser = new childProcess.ChildProcess();
    const profile = 'C:/temp/kendama-hand-test';
    let killed = 0;
    const removed: unknown[] = [];
    mock.method(browser, 'kill', () => { killed++; return true; });
    mock.method(fs, 'existsSync', () => true);
    mock.method(fs, 'mkdtempSync', () => profile);
    mock.method(fs, 'readFileSync', () => '12345\n');
    mock.method(fs, 'rmSync', path => { removed.push(path); });
    mock.method(childProcess, 'spawn', () => {
      if (failure === 'spawn') queueMicrotask(() => browser.emit('error', new Error('Spawn failed')));
      return browser;
    });
    mock.method(globalThis, 'fetch', async () => { throw new Error('Page request failed'); });
    syncBuiltinESMExports();
    try {
      await assert.rejects(AppHand.open('http://127.0.0.1:5173'), /failed/i);
      assert.equal(killed, 1);
      assert.deepEqual(removed, [profile]);
    } finally {
      mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}
