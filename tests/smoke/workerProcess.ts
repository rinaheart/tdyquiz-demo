import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface WranglerSpawnSpec {
  command: string;
  args: string[];
  options: SpawnOptions;
  strategy: 'posix-direct' | 'win32-cmd-exe' | 'win32-direct-exe' | 'win32-node-js';
  wranglerBin: string;
}

export interface ProcessCleanupResult {
  stopped: boolean;
  verified: boolean;
  strategy: 'none' | 'not-spawned' | 'posix-process-group' | 'win32-taskkill';
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  taskkillExitCode?: number | null;
  error?: string;
}

const WINDOWS_DISALLOWED_ARG_CHARS = /[\0\r\n"%!]/;
const WINDOWS_NEEDS_QUOTES = /[\s&|<>()^;,]/;

export function quoteWindowsCmdArg(arg: string): string {
  if (WINDOWS_DISALLOWED_ARG_CHARS.test(arg)) {
    throw new Error(
      `Refusing unsafe Windows command argument containing disallowed control/expansion characters: ${JSON.stringify(arg)}`,
    );
  }

  if (arg.length === 0 || WINDOWS_NEEDS_QUOTES.test(arg)) {
    return `"${arg}"`;
  }

  return arg;
}

export function buildWindowsCmdLine(executablePath: string, args: readonly string[]): string {
  if (WINDOWS_DISALLOWED_ARG_CHARS.test(executablePath)) {
    throw new Error(
      `Refusing unsafe Windows executable path containing disallowed characters: ${JSON.stringify(executablePath)}`,
    );
  }

  const quotedExecutable = `"${executablePath}"`;
  const quotedArgs = args.map((arg) => quoteWindowsCmdArg(arg));
  const innerCommand = [quotedExecutable, ...quotedArgs].join(' ');
  // With `cmd.exe /d /s /c`, `/s` strips strictly the outermost first and last `"`,
  // preserving inner quotes around executable paths with spaces.
  return `"${innerCommand}"`;
}

export function resolveLocalWranglerBin(
  cwd = process.cwd(),
  platform: NodeJS.Platform = process.platform,
  existsSync: (targetPath: string) => boolean = fs.existsSync,
): { binPath: string; kind: 'posix-bin' | 'win32-cmd' | 'win32-exe' | 'win32-js' } {
  if (platform === 'win32') {
    const cmdBin = path.win32.resolve(cwd, 'node_modules', '.bin', 'wrangler.cmd');
    if (existsSync(cmdBin)) {
      return { binPath: cmdBin, kind: 'win32-cmd' };
    }

    const exeBin = path.win32.resolve(cwd, 'node_modules', '.bin', 'wrangler.exe');
    if (existsSync(exeBin)) {
      return { binPath: exeBin, kind: 'win32-exe' };
    }

    const jsEntry = path.win32.resolve(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    if (existsSync(jsEntry)) {
      return { binPath: jsEntry, kind: 'win32-js' };
    }

    throw new Error(
      `Local Wrangler binary not found on Windows (checked ${cmdBin}, ${exeBin}, ${jsEntry}). Run \`bun install --frozen-lockfile\` first (smoke test never downloads Wrangler from network).`,
    );
  }

  const posixBin = path.posix.resolve(cwd, 'node_modules', '.bin', 'wrangler');
  if (!existsSync(posixBin)) {
    throw new Error(
      `Local Wrangler binary not found at ${posixBin}. Run \`bun install --frozen-lockfile\` first (smoke test never downloads Wrangler from network).`,
    );
  }

  return { binPath: posixBin, kind: 'posix-bin' };
}

export function buildWranglerSpawnSpec(params: {
  port: number;
  cwd?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  nodeExecPath?: string;
  existsSync?: (targetPath: string) => boolean;
}): WranglerSpawnSpec {
  const {
    port,
    cwd = process.cwd(),
    platform = process.platform,
    env = process.env,
    nodeExecPath = process.execPath,
    existsSync = fs.existsSync,
  } = params;

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid port number for Wrangler smoke test: ${String(port)}`);
  }

  const resolved = resolveLocalWranglerBin(cwd, platform, existsSync);
  const wranglerArgs = [
    'dev',
    '--local',
    '--ip',
    '127.0.0.1',
    '--port',
    String(port),
    '--show-interactive-dev-session=false',
  ];

  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    CI: '1',
  };

  if (platform === 'win32') {
    if (resolved.kind === 'win32-cmd') {
      const comspec = env.ComSpec?.trim() || env.COMSPEC?.trim() || 'cmd.exe';
      const wrappedCmdLine = buildWindowsCmdLine(resolved.binPath, wranglerArgs);
      return {
        command: comspec,
        args: ['/d', '/s', '/c', wrappedCmdLine],
        strategy: 'win32-cmd-exe',
        wranglerBin: resolved.binPath,
        options: {
          cwd,
          detached: false,
          shell: false,
          windowsHide: true,
          windowsVerbatimArguments: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: childEnv,
        },
      };
    }

    if (resolved.kind === 'win32-exe') {
      return {
        command: resolved.binPath,
        args: wranglerArgs,
        strategy: 'win32-direct-exe',
        wranglerBin: resolved.binPath,
        options: {
          cwd,
          detached: false,
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: childEnv,
        },
      };
    }

    return {
      command: nodeExecPath,
      args: [resolved.binPath, ...wranglerArgs],
      strategy: 'win32-node-js',
      wranglerBin: resolved.binPath,
      options: {
        cwd,
        detached: false,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: childEnv,
      },
    };
  }

  return {
    command: resolved.binPath,
    args: wranglerArgs,
    strategy: 'posix-direct',
    wranglerBin: resolved.binPath,
    options: {
      cwd,
      detached: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv,
    },
  };
}

export function isProcessOrGroupAlive(
  targetPid: number,
  killFn: (pid: number, signal?: NodeJS.Signals | number) => boolean = (pid, signal) =>
    process.kill(pid, signal),
): boolean {
  try {
    killFn(targetPid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ESRCH') {
      return false;
    }
    // EPERM or unexpected error: process/group still exists or state cannot be ruled dead.
    return true;
  }
}

export function killProcessTree(
  proc: ChildProcess,
  signal: NodeJS.Signals,
  platform: NodeJS.Platform = process.platform,
): void {
  if (proc.pid && platform !== 'win32') {
    try {
      process.kill(-proc.pid, signal);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'ESRCH') {
        return;
      }
      // Fall back to direct child signal if process group signal is unavailable.
    }
  }
  proc.kill(signal);
}

function waitForProcExit(proc: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return Promise.resolve(true);
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (exited: boolean) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        proc.removeListener('exit', onExit);
        resolve(exited);
      }
    };

    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(proc.exitCode !== null || proc.signalCode !== null), timeoutMs);
    proc.once('exit', onExit);
  });
}

async function runWindowsTaskkill(
  pid: number,
  timeoutMs = 5000,
): Promise<{ exitCode: number | null; error?: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let stderrText = '';

    const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          killer.kill('SIGKILL');
        } catch {
          // Ignore already exited taskkill
        }
        resolve({ exitCode: null, error: `taskkill timed out after ${timeoutMs}ms` });
      }
    }, timeoutMs);

    killer.stderr?.on('data', (chunk) => {
      stderrText += String(chunk);
    });

    killer.once('error', (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ exitCode: null, error: error.message });
      }
    });

    killer.once('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode: code,
          error: stderrText.trim() || undefined,
        });
      }
    });
  });
}

export async function stopProcessTree(
  proc: ChildProcess | null,
  options?: {
    platform?: NodeJS.Platform;
    graceTimeoutMs?: number;
    hardTimeoutMs?: number;
    taskkillFn?: (pid: number) => Promise<{ exitCode: number | null; error?: string }>;
  },
): Promise<ProcessCleanupResult> {
  if (!proc) {
    return {
      stopped: true,
      verified: true,
      strategy: 'none',
      exitCode: null,
      signalCode: null,
    };
  }

  const platform = options?.platform ?? process.platform;
  const graceTimeoutMs = options?.graceTimeoutMs ?? 2500;
  const hardTimeoutMs = options?.hardTimeoutMs ?? 4500;

  if (!proc.pid) {
    const exited = proc.exitCode !== null || proc.signalCode !== null;
    return {
      stopped: exited || true,
      verified: true,
      strategy: 'not-spawned',
      exitCode: proc.exitCode,
      signalCode: proc.signalCode,
    };
  }

  const pid = proc.pid;

  if (platform === 'win32') {
    const runTaskkill = options?.taskkillFn ?? ((targetPid: number) => runWindowsTaskkill(targetPid));
    const taskkillResult = await runTaskkill(pid);

    if (taskkillResult.exitCode !== 0 && taskkillResult.exitCode !== 128) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore already-dead process
      }
    }

    const parentExited = await waitForProcExit(proc, hardTimeoutMs);
    const parentStillAlive = isProcessOrGroupAlive(pid);
    // taskkill exit code 0 = tree terminated, 128 = process already absent.
    const treeKilled = taskkillResult.exitCode === 0 || taskkillResult.exitCode === 128;
    const verifiedStopped = parentExited && !parentStillAlive && treeKilled;

    return {
      stopped: verifiedStopped,
      verified: verifiedStopped,
      strategy: 'win32-taskkill',
      exitCode: proc.exitCode,
      signalCode: proc.signalCode,
      taskkillExitCode: taskkillResult.exitCode,
      error: verifiedStopped
        ? undefined
        : taskkillResult.error ||
          `Windows cleanup unverified (parentExited=${String(parentExited)}, parentStillAlive=${String(parentStillAlive)}, taskkillExitCode=${String(taskkillResult.exitCode)})`,
    };
  }

  // POSIX process-group cleanup: check whether either the child OR any descendant in -pid is alive.
  if (proc.exitCode === null && proc.signalCode === null) {
    killProcessTree(proc, 'SIGTERM', platform);
    const gracefulExited = await waitForProcExit(proc, graceTimeoutMs);
    if (!gracefulExited) {
      killProcessTree(proc, 'SIGKILL', platform);
      await waitForProcExit(proc, Math.max(500, hardTimeoutMs - graceTimeoutMs));
    }
  } else if (isProcessOrGroupAlive(-pid)) {
    // Parent already exited, ensure any lingering descendant in process group is terminated.
    killProcessTree(proc, 'SIGKILL', platform);
  }

  // Poll briefly for kernel process-group teardown after SIGTERM/SIGKILL.
  const pollDeadline = Date.now() + 1500;
  while (isProcessOrGroupAlive(-pid) && Date.now() < pollDeadline) {
    killProcessTree(proc, 'SIGKILL', platform);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  const parentExited = proc.exitCode !== null || proc.signalCode !== null;
  const groupGone = !isProcessOrGroupAlive(-pid);
  const parentGone = !isProcessOrGroupAlive(pid);
  const verifiedStopped = parentExited && groupGone && parentGone;

  return {
    stopped: verifiedStopped,
    verified: verifiedStopped,
    strategy: 'posix-process-group',
    exitCode: proc.exitCode,
    signalCode: proc.signalCode,
    error: verifiedStopped
      ? undefined
      : `POSIX cleanup unverified (parentExited=${String(parentExited)}, groupGone=${String(groupGone)}, parentGone=${String(parentGone)})`,
  };
}
