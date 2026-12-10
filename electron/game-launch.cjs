// Helpers for spotting a game that never really started.
//
// Windows reports loader failures as NTSTATUS values in the exit code, for
// example 0xC0000135 (STATUS_DLL_NOT_FOUND) when a game is missing a file.
// Chromium suppresses the system's own "missing DLL" dialog for child
// processes, so Metro has to detect the exit and explain it itself.

const EARLY_EXIT_WINDOW_MS = 15000

const KNOWN_EXIT_CODES = new Map([
  [
    0xc0000135,
    {
      reason: 'Windows could not load a file the game needs (usually a DLL).',
      hint: 'Verify or reinstall the game files. If the files are intact, install the latest Microsoft Visual C++ Redistributable and DirectX runtime, then try again.',
    },
  ],
  [
    0xc000007b,
    {
      reason: 'The game executable or one of its DLLs is corrupt or built for the wrong architecture.',
      hint: 'Reinstall the game so its 32-bit and 64-bit files match. A partially copied or modified game folder causes this too.',
    },
  ],
  [
    0xc0000139,
    {
      reason: 'A DLL the game loaded does not match its expected version (missing entry point).',
      hint: 'Verify the game files and remove or update mismatched DLLs left behind by mods or third-party tools.',
    },
  ],
  [
    0xc0000142,
    {
      reason: 'A required DLL could not finish initializing.',
      hint: 'Install the latest Microsoft Visual C++ Redistributable, then reboot and try again.',
    },
  ],
  [
    0xc0000022,
    {
      reason: 'Windows denied access to the game or one of its files.',
      hint: 'Check that antivirus or ransomware protection did not quarantine files. Running Metro as administrator can also help.',
    },
  ],
  [
    0xc0000005,
    {
      reason: 'The game crashed while starting (access violation).',
      hint: 'Verify the game files. If it only crashes through Metro, check the game folder for missing dependencies or an incompatible mod.',
    },
  ],
  [
    0xc000001d,
    {
      reason: 'The game used a processor instruction this PC cannot run.',
      hint: 'Make sure the game build matches your processor, and disable any CPU affinity or overclocking tools while launching.',
    },
  ],
  [
    0xc0000409,
    {
      reason: 'The game stopped itself after a security check failed.',
      hint: 'Verify the game files and check antivirus logs. Modified or unpacked executables often exit this way.',
    },
  ],
  [
    0xe0434352,
    {
      reason: 'The game threw a .NET error while starting.',
      hint: 'Install the .NET Desktop Runtime version the game needs, then try again.',
    },
  ],
])

function unsignedExitCode(code) {
  if (code === null || code === undefined) return null
  const value = Number(code)
  if (!Number.isFinite(value)) return null
  return value >>> 0
}

function formatExitCode(code) {
  const unsigned = unsignedExitCode(code)
  if (unsigned === null) return ''
  return `0x${unsigned.toString(16).toUpperCase()}`
}

function describeGameExit(code, signal) {
  if (code === null || code === undefined) {
    return {
      code: null,
      codeHex: '',
      reason: signal
        ? `Windows terminated the game before its window appeared (${signal}).`
        : 'The game closed before its window appeared.',
      hint: 'Try launching it again. If it keeps closing, verify the game files.',
      known: false,
    }
  }

  const unsigned = unsignedExitCode(code)
  const known = KNOWN_EXIT_CODES.get(unsigned)
  if (known) {
    return {
      code: unsigned,
      codeHex: formatExitCode(unsigned),
      reason: known.reason,
      hint: known.hint,
      known: true,
    }
  }

  return {
    code: unsigned,
    codeHex: formatExitCode(unsigned),
    reason: 'The game closed with an error before its window appeared.',
    hint: 'Verify the game files with its installer or store client, then try again. If it keeps failing, check the game folder for a crash log.',
    known: false,
  }
}

function isEarlyLaunchFailure({
  code,
  signal,
  error,
  stopRequested = false,
  elapsedMs = 0,
  earlyWindowMs = EARLY_EXIT_WINDOW_MS,
}) {
  if (stopRequested) return false
  // A spawn error (file locked, access denied, invalid executable) is always a
  // launch failure, even if it takes a moment to surface.
  if (error) return true
  if (code === null || code === undefined) return false

  // A launcher that hands off to another process and exits cleanly is normal.
  // Only a non-zero exit inside the early window is treated as a failure.
  if (unsignedExitCode(code) === 0) return false
  return elapsedMs < earlyWindowMs
}

module.exports = {
  EARLY_EXIT_WINDOW_MS,
  describeGameExit,
  isEarlyLaunchFailure,
  formatExitCode,
  unsignedExitCode,
}
