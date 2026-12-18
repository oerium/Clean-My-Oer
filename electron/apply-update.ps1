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
function Find-InstalledApp($paths) {
  foreach ($candidate in $paths) {
    if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
      $info = (Get-Item -LiteralPath $candidate).VersionInfo
      if ($info.ProductVersion -eq $env:OER_VERSION -or $info.FileVersion -eq "$($env:OER_VERSION).0") {
        return $candidate
      }
    }
  }
  throw 'Installed version not found'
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
      $paths += Join-Path $env:LOCALAPPDATA "Programs\$folder\$($env:OER_BINARY)"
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
