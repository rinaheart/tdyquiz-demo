import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import {
  buildWindowsCmdLine,
  buildWranglerSpawnSpec,
  isProcessOrGroupAlive,
  quoteWindowsCmdArg,
  resolveLocalWranglerBin,
  stopProcessTree,
} from '../smoke/workerProcess';

test('resolveLocalWranglerBin prioritizes wrangler.cmd on win32 and wrangler on posix without network fallback', () => {
  const winCmd = resolveLocalWranglerBin(
    'C:\\Users\\Demo User\\tdyquiz demo',
    'win32',
    (p) => p.endsWith('wrangler.cmd'),
  );
  assert.equal(winCmd.kind, 'win32-cmd');
  assert.equal(
    winCmd.binPath,
    'C:\\Users\\Demo User\\tdyquiz demo\\node_modules\\.bin\\wrangler.cmd',
  );

  const winExe = resolveLocalWranglerBin(
    'C:\\Users\\Demo User\\tdyquiz demo',
    'win32',
    (p) => p.endsWith('wrangler.exe'),
  );
  assert.equal(winExe.kind, 'win32-exe');

  const posixBin = resolveLocalWranglerBin(
    '/tmp/repo with spaces/tdyquiz',
    'linux',
    (p) => p === '/tmp/repo with spaces/tdyquiz/node_modules/.bin/wrangler',
  );
  assert.equal(posixBin.kind, 'posix-bin');

  assert.throws(
    () => resolveLocalWranglerBin('C:\\repo', 'win32', () => false),
    /Local Wrangler binary not found on Windows/,
  );
});

test('Windows cmd.exe quoting and spawn spec handle paths with spaces safely without shell=true', () => {
  assert.equal(quoteWindowsCmdArg('dev'), 'dev');
  assert.equal(quoteWindowsCmdArg('C:\\My Repo\\wrangler.cmd'), '"C:\\My Repo\\wrangler.cmd"');
  assert.throws(() => quoteWindowsCmdArg('bad&whoami\r\n'), /disallowed/);
  assert.throws(() => quoteWindowsCmdArg('bad%PATH%'), /disallowed/);
  assert.throws(() => quoteWindowsCmdArg('bad"quote'), /disallowed/);

  const repoWithSpaces = 'C:\\Users\\Giang Vien\\TdyQuiz Workspace (MVP)\\repo';
  const spec = buildWranglerSpawnSpec({
    port: 48787,
    cwd: repoWithSpaces,
    platform: 'win32',
    env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    existsSync: (p) => p.endsWith('wrangler.cmd'),
  });

  assert.equal(spec.strategy, 'win32-cmd-exe');
  assert.equal(spec.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(spec.options.shell, false);
  assert.equal(spec.options.detached, false);
  assert.equal(spec.options.windowsHide, true);
  assert.equal(spec.options.windowsVerbatimArguments, true);
  assert.deepEqual(spec.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(
    spec.args[3],
    buildWindowsCmdLine(
      'C:\\Users\\Giang Vien\\TdyQuiz Workspace (MVP)\\repo\\node_modules\\.bin\\wrangler.cmd',
      ['dev', '--local', '--ip', '127.0.0.1', '--port', '48787', '--show-interactive-dev-session=false'],
    ),
  );
  assert.match(
    spec.args[3],
    /^""C:\\Users\\Giang Vien\\TdyQuiz Workspace \(MVP\)\\repo\\node_modules\\\.bin\\wrangler\.cmd" dev --local --ip 127\.0\.0\.1 --port 48787 --show-interactive-dev-session=false"$/,
  );

  assert.throws(
    () =>
      buildWranglerSpawnSpec({
        port: 0,
        cwd: repoWithSpaces,
        platform: 'win32',
        existsSync: () => true,
      }),
    /Invalid port number/,
  );
});

test('POSIX spawn spec keeps direct binary execution with detached process group', () => {
  const spec = buildWranglerSpawnSpec({
    port: 49000,
    cwd: '/tmp/tdyquiz repo',
    platform: 'linux',
    env: {},
    existsSync: () => true,
  });

  assert.equal(spec.strategy, 'posix-direct');
  assert.equal(spec.command, '/tmp/tdyquiz repo/node_modules/.bin/wrangler');
  assert.equal(spec.options.shell, false);
  assert.equal(spec.options.detached, true);
});

test('stopProcessTree terminates parent and grandchild in POSIX process group and verifies group exit', async () => {
  if (process.platform === 'win32') {
    return;
  }

  let childPid: number | null = null;
  const parent = spawn(
    process.execPath,
    [
      '-e',
      [
        "const { spawn } = require('node:child_process');",
        "const grand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
        "console.log(String(grand.pid));",
        'setInterval(() => {}, 1000);',
      ].join(' '),
    ],
    {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );

  const stdoutLine = await new Promise<string>((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Timed out waiting for grandchild PID')), 5000);
    parent.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    parent.stdout?.on('data', (chunk) => {
      buf += String(chunk);
      const line = buf.trim();
      if (/^\d+$/.test(line)) {
        clearTimeout(timer);
        resolve(line);
      }
    });
  });

  childPid = Number(stdoutLine);
  assert.ok(parent.pid && Number.isInteger(childPid));
  assert.equal(isProcessOrGroupAlive(childPid), true);

  const cleanup = await stopProcessTree(parent, { platform: 'linux' });
  assert.equal(cleanup.stopped, true);
  assert.equal(cleanup.verified, true);
  assert.equal(cleanup.strategy, 'posix-process-group');
  assert.equal(isProcessOrGroupAlive(childPid), false);
  assert.equal(isProcessOrGroupAlive(-parent.pid!), false);
});

test('stopProcessTree returns stopped=false when Windows taskkill verification fails', async () => {
  const fakeProc = {
    pid: 999999,
    exitCode: null,
    signalCode: null,
    once: () => fakeProc,
    removeListener: () => fakeProc,
    kill: () => true,
  } as unknown as import('node:child_process').ChildProcess;

  const result = await stopProcessTree(fakeProc, {
    platform: 'win32',
    hardTimeoutMs: 50,
    taskkillFn: async () => ({ exitCode: 1, error: 'Access is denied' }),
  });

  assert.equal(result.stopped, false);
  assert.equal(result.verified, false);
  assert.equal(result.strategy, 'win32-taskkill');
  assert.equal(result.taskkillExitCode, 1);
});
