# Check the three unsigned packages and generate their checksum manifest for the manual GitHub Actions build.
[CmdletBinding()]
param(
    [ValidateSet('x64', 'arm64')]
    [string]$Arch = 'x64',
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../Output'),
    [string]$PluginDirectory = (Join-Path $PSScriptRoot '../plugin-source/ui/dist-utools')
)

$ErrorActionPreference = 'Stop'
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../VERSION') -Raw).Trim()
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid VERSION' }
$prefix = "Tools3000-v$version"
$suffix = if ($Arch -eq 'arm64') { '-arm64' } else { '' }
$installer = Join-Path $OutputDirectory "$prefix-Setup$suffix.exe"
$portable = Join-Path $OutputDirectory "$prefix-win-$Arch-portable.zip"
$plugin = Join-Path $OutputDirectory "$prefix-utools-dev.zip"

function Assert-PackageContents {
    param([string]$Path, [string[]]$Entries)
    $zip = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        foreach ($name in $Entries) {
            $entry = $zip.GetEntry($name)
            if (!$entry -or $entry.Length -eq 0) { throw "Missing or empty $name in $Path" }
        }
    } finally {
        $zip.Dispose()
    }
}

$setup = Get-Item -LiteralPath $installer
if ($setup.Length -lt 1MB -or [BitConverter]::ToUInt16(
    [byte[]](Get-Content -LiteralPath $installer -AsByteStream -TotalCount 2), 0) -ne 0x5A4D) {
    throw "Invalid installer: $installer"
}
Assert-PackageContents $portable @(
    'Tools3000.exe', 'Tools3000Core.dll', 'Tools3000_Service.exe',
    'Tools3000_GpuiHost.exe', 'portable.flag', 'plugins/Plugin_Capture.dll', 'plugins/Plugin_Search.dll'
)

$manifest = Get-Content -LiteralPath (Join-Path $PluginDirectory 'plugin.json') -Raw | ConvertFrom-Json
if (!$manifest.main -or !$manifest.logo -or !$manifest.features) { throw 'Invalid uTools manifest' }
& (Join-Path $PSScriptRoot 'New-FastZipArchive.ps1') -SourceDirectory $PluginDirectory -DestinationPath $plugin
Assert-PackageContents $plugin @(
    'plugin.json', $manifest.main, $manifest.logo, 'codec.js', 'codec.css', 'LICENSE', 'THIRD_PARTY_NOTICES.txt'
)

$hashes = foreach ($file in @($installer, $portable, $plugin)) {
    $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $([IO.Path]::GetFileName($file))"
}
$hashes | Set-Content -LiteralPath (Join-Path $OutputDirectory 'SHA256SUMS.txt') -Encoding ascii
$hashes
