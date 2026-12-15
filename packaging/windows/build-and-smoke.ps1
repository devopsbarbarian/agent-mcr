<#
.SYNOPSIS
Builds the per-user NSIS installer of Agent MCR, names it, writes SHA256SUMS
and smoke-tests that very file (MCR-278).

.DESCRIPTION
The one place the Windows installer is built and checked: the release
workflow (.github/workflows/release.yml, job build-windows) runs it on the
tag, and .github/workflows/windows-installer.yml runs it on pull requests,
so a release runs exactly what a pull request tested.

  1. Builds with `tauri build --bundles nsis --target x86_64-pc-windows-msvc`
     (bundle.windows.nsis.installMode currentUser in tauri.conf.json).
  2. Copies the one installer to <OutDir>/Agent-MCR_<version>_x64-setup.exe
     and writes <OutDir>/SHA256SUMS: one line, two spaces, LF, no BOM, the
     format sha256sum and shasum write.
  3. Installs that file silently (/S), checks that
     %LOCALAPPDATA%\Agent MCR\agent-mcr.exe exists with ProductVersion
     <version>, that the HKCU uninstall entry says <version> and no HKLM one
     exists, and that the app is not running (the installer starts it only
     when given /R); then uninstalls it silently and waits for the files and
     the entry to go. The app's window is never opened.

It is meant for a clean CI runner: it refuses to run where Agent MCR is
already installed for this user, because its uninstall would remove that.

Run it from anywhere after `npm ci` in the repository; <OutDir> is relative
to the repository root.

.PARAMETER Version
The version the build must carry: the release passes the tag's. Without it,
the public version in VERSION. tauri.conf.json carries its canonical SemVer.

.PARAMETER OutDir
Where the installer and SHA256SUMS go, relative to the repository root.
#>
[CmdletBinding()]
param(
  [string] $Version = '',
  [string] $OutDir = 'out'
)

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'

function Fail([string] $Message) {
  Write-Output "::error::$Message"
  exit 1
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location -LiteralPath $root

$public = (Get-Content -Raw -LiteralPath 'VERSION').Trim()
if ($Version -eq '') { $Version = $public }
if ($Version -cne $public) { Fail "VERSION says '$public', expected '$Version'" }
if ($public -cnotmatch '^([0-9]{4})(0[1-9]|1[0-2])\.(0[1-9]|[12][0-9]|3[01])\.([1-9][0-9]?)$') {
  Fail "VERSION must be YYYYMM.DD.N with a release sequence from 1 through 99"
}
$year = $Matches[1]
$month = $Matches[2]
$day = [int]$Matches[3]
$sequence = [int]$Matches[4]
$canonical = "${year}${month}.$day.$sequence"
$fixed = "$year.$([int]$month).$day.$sequence"
$configured = (Get-Content -Raw -LiteralPath 'src-tauri\tauri.conf.json' | ConvertFrom-Json).version
if ($configured -cne $canonical) { Fail "tauri.conf.json says '$configured', expected '$canonical' for $public" }

function Test-ReleaseVersion([string] $File) {
  $info = (Get-Item -LiteralPath $File).VersionInfo
  if ($info.ProductVersion -cne $public -or $info.FileVersion -cne $public) {
    Fail "$File must display '$public' (product '$($info.ProductVersion)', file '$($info.FileVersion)')"
  }
  $productParts = "$($info.ProductMajorPart).$($info.ProductMinorPart).$($info.ProductBuildPart).$($info.ProductPrivatePart)"
  $fileParts = "$($info.FileMajorPart).$($info.FileMinorPart).$($info.FileBuildPart).$($info.FilePrivatePart)"
  if ($productParts -cne $fixed -or $fileParts -cne $fixed) {
    Fail "$File must carry '$fixed' in its fixed fields (product '$productParts', file '$fileParts')"
  }
}

$dir = Join-Path $env:LOCALAPPDATA 'Agent MCR'
$exe = Join-Path $dir 'agent-mcr.exe'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Agent MCR'
$machineKey = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Agent MCR'
if ((Test-Path -LiteralPath $dir) -or (Test-Path -LiteralPath $key)) {
  Fail "Agent MCR is already installed for this user ($dir): this script would uninstall it"
}

# 1. Build. An installer left by an earlier build must not be the one picked.
$target = 'x86_64-pc-windows-msvc'
$bundle = Join-Path $root "src-tauri\target\$target\release\bundle\nsis"
if (Test-Path -LiteralPath $bundle) { Remove-Item -Recurse -Force -LiteralPath $bundle }
# tauri.cmd itself, not `npm run tauri -- ...`: PowerShell drops the `--` it
# passes to npm.ps1
& (Join-Path $root 'node_modules\.bin\tauri.cmd') build --bundles nsis --target $target
if ($LASTEXITCODE -ne 0) { Fail "The installer build exited with $LASTEXITCODE" }

# 2. Name it, write SHA256SUMS.
$found = @(Get-ChildItem -File -Filter '*-setup.exe' -LiteralPath $bundle)
if ($found.Count -ne 1) { Fail "Expected one NSIS installer in $bundle, found $($found.Count)" }
$name = "Agent-MCR_${Version}_x64-setup.exe"
$out = Join-Path $root $OutDir
New-Item -ItemType Directory -Force -Path $out | Out-Null
$setup = Join-Path $out $name
Copy-Item -LiteralPath $found[0].FullName -Destination $setup
Test-ReleaseVersion $setup
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $setup).Hash.ToLowerInvariant()
[IO.File]::WriteAllText((Join-Path $out 'SHA256SUMS'), "$hash  $name`n")
Write-Output "$hash  $name"

# 3. Install, check, uninstall.
$install = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
if ($install.ExitCode -ne 0) { Fail "The silent install exited with $($install.ExitCode)" }
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fail "The install left no $exe" }
Test-ReleaseVersion $exe
if (-not (Test-Path -LiteralPath $key)) { Fail "The install wrote no per-user uninstall entry ($key)" }
$display = Get-ItemPropertyValue -LiteralPath $key -Name DisplayVersion
if ($display -ne $Version) { Fail "The per-user uninstall entry says version '$display', not $Version" }
if (Test-Path -LiteralPath $machineKey) {
  Fail 'The installer wrote a machine-wide uninstall entry: it is meant to install for the current user only'
}
if (Get-Process -Name 'agent-mcr' -ErrorAction SilentlyContinue) { Fail 'The silent install started the app' }
Write-Output "Installed $exe, version $public ($fixed)"

$uninstall = Start-Process -FilePath (Join-Path $dir 'uninstall.exe') -ArgumentList '/S' -Wait -PassThru
if ($uninstall.ExitCode -ne 0) { Fail "The silent uninstall exited with $($uninstall.ExitCode)" }
# NSIS's uninstaller may go on in a copy of itself under %TEMP%
$deadline = (Get-Date).AddMinutes(2)
while ((Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $key)) {
  if ((Get-Date) -gt $deadline) { Fail "The silent uninstall left $exe or its uninstall entry" }
  Start-Sleep -Seconds 2
}
Write-Output 'Uninstalled'

exit 0
