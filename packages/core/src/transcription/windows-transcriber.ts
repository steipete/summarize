import { join } from "node:path";
import { spawnTracked, type SpawnTrackedOptions } from "../processes.js";

// Keep Node's executable search, shell selection and argv quoting inside the
// job. The program is fixed. Only the environment carries the user's command.
const launch = `
  const { command, args, shell } = JSON.parse(process.env.SUMMARIZE_JOB_COMMAND);
  delete process.env.SUMMARIZE_JOB_COMMAND;
  const child = require('node:child_process').spawn(command, args, {shell, stdio: ['ignore','pipe','pipe']});
  child.stdout.pipe(process.stdout);
  child.stderr.pipe(process.stderr);
  child.on('exit', code => {
    process.exitCode = code ?? 1;
    if (code !== 0) { child.stdout.destroy(); child.stderr.destroy(); }
  });
`
  .trim()
  .replaceAll("\n", " ");

// taskkill /T loses workers when their launcher exits. Join a kill-on-close
// Job Object before starting the command so even those workers stay owned.
// The supervisor is the only holder of the non-inheritable job handle.
const supervisor = String.raw`
$ErrorActionPreference = 'Stop'
$waitForGroup = $env:SUMMARIZE_JOB_WAIT
$env:SUMMARIZE_JOB_WAIT = $null
try {
  if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { throw 'Restricted PowerShell' }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TranscriptionJob {
  [DllImport("kernel32.dll")] public static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] public static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] info, int size);
  [DllImport("kernel32.dll")] public static extern bool QueryInformationJobObject(IntPtr job, int kind, [Out] byte[] info, int size, IntPtr returned);

  public static IntPtr Start(IntPtr process) {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION starts with two LARGE_INTEGERs and LimitFlags.
    byte[] limits = new byte[IntPtr.Size == 8 ? 144 : 112];
    BitConverter.GetBytes(0x2000).CopyTo(limits, 16); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, limits, limits.Length)
        || !AssignProcessToJobObject(job, process)) {
      throw new InvalidOperationException("Could not create transcription job");
    }
    return job;
  }

  public static bool HasWorkers(IntPtr job) {
    byte[] accounting = new byte[48]; // JOBOBJECT_BASIC_ACCOUNTING_INFORMATION
    if (!QueryInformationJobObject(job, 1, accounting, accounting.Length, IntPtr.Zero))
      throw new InvalidOperationException("Could not query transcription job");
    return BitConverter.ToUInt32(accounting, 40) > 1; // exclude this supervisor
  }
}
'@
  $job = [TranscriptionJob]::Start([Diagnostics.Process]::GetCurrentProcess().Handle)
} catch {
  # Restricted PowerShell or a parent job can prevent job setup. No command has started yet.
  if ($env:SUMMARIZE_JOB_IDLE) { throw 'Local transcription idle limits require Windows job control' }
  $file = $env:SUMMARIZE_JOB_FILE
  $arguments = $env:SUMMARIZE_JOB_ARGS
  $env:SUMMARIZE_JOB_FILE = $null
  $env:SUMMARIZE_JOB_ARGS = $null
  if (!$waitForGroup) {
    # Start-Process -Wait would also wait for helpers with closed pipes.
    & $file --eval $arguments
    exit $LASTEXITCODE
  }
  $child = Start-Process -FilePath $file -ArgumentList ('--eval "' + $arguments + '"') -NoNewWindow -Wait -PassThru
  exit $child.ExitCode
}
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.UseShellExecute = $false
$start.FileName = $env:SUMMARIZE_JOB_FILE
$start.Arguments = '--eval "' + $env:SUMMARIZE_JOB_ARGS + '"'
$env:SUMMARIZE_JOB_FILE = $null
$env:SUMMARIZE_JOB_ARGS = $null
$env:SUMMARIZE_JOB_IDLE = $null
$child = [Diagnostics.Process]::Start($start)
$child.WaitForExit()
if ($waitForGroup -and $child.ExitCode -eq 0) {
  while ([TranscriptionJob]::HasWorkers($job)) { Start-Sleep -Milliseconds 100 }
}
exit $child.ExitCode
`;

export function spawnWindowsTranscriber(
  command: string,
  args: string[],
  options: SpawnTrackedOptions,
  idleMs?: number,
) {
  const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  try {
    const supervised = spawnTracked(
      join(system32, "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-Command", supervisor],
      {
        ...options,
        shell: false,
        windowsHide: true,
        env: {
          ...(options.env ?? process.env),
          SUMMARIZE_JOB_WAIT: options.waitForGroup ? "1" : undefined,
          SUMMARIZE_JOB_IDLE: idleMs ? "1" : undefined,
          SUMMARIZE_JOB_FILE: process.execPath,
          SUMMARIZE_JOB_ARGS: launch,
          SUMMARIZE_JOB_COMMAND: JSON.stringify({ command, args, shell: options.shell ?? false }),
        },
      },
    );
    // An unavailable supervisor can fail synchronously or emit a spawn error
    // with no PID. Never retry a started command or drop a requested timeout.
    if (supervised.proc.pid || idleMs) return supervised;
  } catch (error) {
    if (
      idleMs ||
      !["ENOENT", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")
    )
      throw error;
  }
  return spawnTracked(command, args, options);
}
