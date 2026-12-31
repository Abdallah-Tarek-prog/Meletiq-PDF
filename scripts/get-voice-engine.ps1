# Fetches the engine that runs Read aloud's natural voice: one file, onnxruntime.dll (20 MB), from
# Microsoft's own release. The download is about 97 MB; everything else in it is deleted again.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$version = '1.32.0'
$zipHash = 'aaa1d04fcf86bd31e84b90bc0cbde80e632bd0720dcc5d8ba05c4fe45c09d127'
$dllHash = '348c3d29d6995eee37e3451825eaddb7ea7400be3afda6ca2286b12bc775f042'
$native = Join-Path $PSScriptRoot '..\host\native'
$dll = Join-Path $native 'onnxruntime.dll'
if ((Test-Path -LiteralPath $dll) -and (Get-FileHash -LiteralPath $dll -Algorithm SHA256).Hash -eq $dllHash) { Write-Host 'Voice engine: already here.'; return }
$zip = Join-Path ([IO.Path]::GetTempPath()) ('onnxruntime-' + [guid]::NewGuid().ToString('N') + '.zip')
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/microsoft/onnxruntime/releases/download/v$version/onnxruntime-win-x64-$version.zip" -OutFile $zip
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $zipHash) { throw 'The voice engine download does not match its checksum.' }
    New-Item -ItemType Directory -Force -Path $native | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
        $entry = $archive.Entries | Where-Object { $_.FullName -like '*/lib/onnxruntime.dll' }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dll, $true)
    } finally { $archive.Dispose() }
    if ((Get-FileHash -LiteralPath $dll -Algorithm SHA256).Hash -ne $dllHash) { throw 'The voice engine file does not match its checksum.' }
    Write-Host 'Voice engine: ready.'
} finally { if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip } }
