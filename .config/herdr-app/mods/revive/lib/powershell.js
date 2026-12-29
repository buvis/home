// Engine only: starting PowerShell on Windows, shared by revive.mjs and lib/snapshots.js.

/**
 * The environment to start PowerShell `exe` with: this process's, and `env`
 * over it. Windows PowerShell 5.1 started from a pwsh 7 shell inherits pwsh's
 * PSModulePath and cannot load Microsoft.PowerShell.Security (Get-Acl,
 * Get-ExecutionPolicy), so it gets none. PowerShell 7 keeps its own.
 */
export function powerShellEnv(exe, env = {}) {
  const merged = { ...process.env, ...env };
  const base = String(exe).split(/[\\/]/).pop();
  if (/^powershell(?:\.exe)?$/i.test(base)) {
    for (const key of Object.keys(merged)) if (/^psmodulepath$/i.test(key)) delete merged[key];
  }
  return merged;
}
