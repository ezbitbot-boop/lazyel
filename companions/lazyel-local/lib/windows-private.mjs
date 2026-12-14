import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// Node's Windows stat has neither an owner SID nor Unix permission bits.
// Inspect the DACL without interpolating filenames into a shell command.
// Only this account and the system's privileged principals may have access.
export function windowsPrivate(...paths) {
  if (!paths.length || paths.some(path => !/^[a-z]:\\/i.test(path) || path.includes('|'))) return false;
  const system = process.env.SystemRoot;
  if (!system || !/^[a-z]:\\/i.test(system)) return false;
  const powershell = join(system, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = `
    $ErrorActionPreference = 'Stop'
    $sid = [Security.Principal.SecurityIdentifier]
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted = @($user, 'S-1-5-18', 'S-1-5-32-544')
    foreach ($path in $env:LAZYEL_ACL_PATHS.Split('|')) {
      $acl = if ([IO.Directory]::Exists($path)) { [IO.Directory]::GetAccessControl($path) } else { [IO.File]::GetAccessControl($path) }
      if ($acl.GetOwner($sid).Value -notin @($user, 'S-1-5-32-544')) { exit 1 }
      $rules = $acl.GetAccessRules($true, $true, $sid)
      if (!$rules.Count) { exit 1 }
      foreach ($rule in $rules) {
        if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $trusted) { exit 1 }
      }
    }
    exit 0`;
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    cwd:system, windowsHide:true, timeout:20000, stdio:'ignore',
    env:{ SystemRoot:system, LAZYEL_ACL_PATHS:paths.join('|') },
  });
  return result.status === 0;
}
