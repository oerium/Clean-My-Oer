$ErrorActionPreference = 'Stop'
$exe = $env:OER_APP_EXE
$package = $env:OER_INSTALLER
$backup = $exe + '.previous'
$stage = $exe + '.' + [guid]::NewGuid() + '.staged'
$portable = $env:OER_PORTABLE -eq '1'
$relaunch = $env:OER_RELAUNCH -eq '1'
$swapped = $false
$exited = $false
function Write-UpdateLog($message) {
  try {
    Add-Content -LiteralPath $env:OER_LOG_FILE -Encoding UTF8 -Value "[$(Get-Date -Format o)] $env:OER_VERSION $message"
  } catch {}
}
function Confirm-Package($file) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($file)
  try {
    $actual = ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '')
  } finally {
    $stream.Dispose()
    $sha.Dispose()
  }
  if ($actual -ne $env:OER_SHA) {
    throw "Package checksum mismatch (actual=$actual expected=$($env:OER_SHA))"
  }
}
function Test-TrustedRoot($candidatePath, $trustedRoots) {
  try {
    $full = [System.IO.Path]::GetFullPath($candidatePath)
    foreach ($root in $trustedRoots) {
      if (-not $root) { continue }
      $norm = [System.IO.Path]::GetFullPath($root).TrimEnd('\') + '\'
      if ($full.StartsWith($norm, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
  } catch {}
  return $false
}
function Test-VersionMatch($pv, $fv, $ver) {
  if ($pv) { return ($pv -eq $ver -or $pv -eq "$ver.0") }
  return ($fv -eq $ver -or $fv -eq "$ver.0")
}
function Find-InstalledApp($paths) {
  $ver = [string]$env:OER_VERSION
  $folders = @($env:OER_FOLDERS.Split('|') | Where-Object { $_ })
  $trustedRoots = @()
  if ($env:LOCALAPPDATA) { $trustedRoots += (Join-Path $env:LOCALAPPDATA 'Programs') }
  if ($env:ProgramFiles) { $trustedRoots += $env:ProgramFiles }
  if (${env:ProgramFiles(x86)}) { $trustedRoots += ${env:ProgramFiles(x86)} }
  if ($exe) { try { $trustedRoots += [System.IO.Path]::GetDirectoryName($exe) } catch {} }
  $regKeys = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  for ($try = 0; $try -lt 10; $try++) {
    $all = New-Object System.Collections.Generic.List[string]
    foreach ($p in $paths) {
      if ($p -and (Test-TrustedRoot $p $trustedRoots) -and -not $all.Contains($p)) { $all.Add($p) }
    }
    foreach ($rk in $regKeys) {
      try {
        foreach ($item in (Get-ItemProperty -Path $rk -ErrorAction SilentlyContinue)) {
          $disp = ([string]$item.DisplayName).Trim()
          $loc = ([string]$item.InstallLocation).Trim().Trim('"')
          if (-not $loc -or -not $disp) { continue }
          $matched = $false
          foreach ($f in $folders) {
            if ($disp -ieq $f -or $disp.IndexOf($f, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $matched = $true; break }
          }
          if (-not $matched) { continue }
          $cand = Join-Path $loc $env:OER_BINARY
          if ((Test-TrustedRoot $cand $trustedRoots) -and -not $all.Contains($cand)) { $all.Add($cand) }
        }
      } catch {}
    }
    $seen = @()
    foreach ($candidate in $all) {
      if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        $info = (Get-Item -LiteralPath $candidate).VersionInfo
        $pv = ([string]$info.ProductVersion).Trim()
        $fv = ([string]$info.FileVersion).Trim()
        $seen += "$candidate (pv=$pv fv=$fv)"
        if (Test-VersionMatch $pv $fv $ver) {
          return $candidate
        }
      }
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Installed version $ver not found; seen=[$($seen -join '; ')]"
}
try {
  Confirm-Package $package
  $parent = Get-Process -Id ([int]$env:OER_WAIT_PID) -ErrorAction Stop
  Set-Content -LiteralPath "$PSCommandPath.ready" -Value 'ready'
  if (!$parent.WaitForExit(45000)) { throw 'App still running' }
  if (!(Test-Path -LiteralPath "$PSCommandPath.go")) { throw "Cancelled" }
  $exited = $true
  Start-Sleep -Milliseconds 1500
  Confirm-Package $package
  $target = $exe
  if ($portable) {
    Copy-Item -LiteralPath $package -Destination $stage
    Confirm-Package $stage
    for ($attempt = 1; $attempt -le 25; $attempt++) {
      try {
        [IO.File]::Replace($stage, $exe, $backup)
        $swapped = $true
        break
      } catch {
        if ($attempt -eq 25) { throw }
        Start-Sleep -Milliseconds 500
      }
    }
    Confirm-Package $exe
  } else {
    $installer = Start-Process -FilePath $package -ArgumentList '/S' -Wait -PassThru
    Write-UpdateLog "NSIS exitCode=$($installer.ExitCode)"
    if ($installer.ExitCode -ne 0) { throw 'Installer failed' }
    $paths = @($exe)
    foreach ($folder in $env:OER_FOLDERS.Split('|')) {
      if ($env:LOCALAPPDATA) { $paths += Join-Path $env:LOCALAPPDATA "Programs\$folder\$($env:OER_BINARY)" }
      if ($env:ProgramFiles) { $paths += Join-Path $env:ProgramFiles "$folder\$($env:OER_BINARY)" }
      if (${env:ProgramFiles(x86)}) { $paths += Join-Path ${env:ProgramFiles(x86)} "$folder\$($env:OER_BINARY)" }
    }
    $target = Find-InstalledApp $paths
  }
  Write-UpdateLog "Verified $target"
  if ($relaunch) {
    $env:OER_HEALTH_ID = [IO.Path]::GetFileNameWithoutExtension($PSCommandPath)
    $newApp = Start-Process -FilePath $target -ArgumentList $env:OER_ARGUMENT -PassThru
    for ($i = 0; $i -lt 90; $i++) {
      if (Test-Path -LiteralPath "$PSCommandPath.healthy") { break }
      Start-Sleep -Milliseconds 500
    }
    if (!(Test-Path -LiteralPath "$PSCommandPath.healthy")) { throw 'Startup unconfirmed' }
    Write-UpdateLog 'Startup confirmed'
  }
} catch {
  $errMsg = $_.Exception.Message
  Write-UpdateLog "Failed: $errMsg"
  try { [Console]::Error.WriteLine("UPDATER_ERROR: $errMsg") } catch {}
  if ($swapped) {
    try { [IO.File]::Replace($backup, $exe, $stage) }
    catch { Write-UpdateLog "Recovery required: $backup"; exit 1 }
  }
  if ($exited -and $relaunch -and (!$newApp -or $newApp.HasExited) -and (Test-Path -LiteralPath $exe)) {
    Start-Process -FilePath $exe
  }
  exit 1
} finally {
  Remove-Item -LiteralPath $stage, "$PSCommandPath.go", "$PSCommandPath.ready", "$PSCommandPath.healthy", $PSCommandPath -Force -ErrorAction SilentlyContinue
  try { [IO.Directory]::Delete($PSScriptRoot) } catch {}
}
