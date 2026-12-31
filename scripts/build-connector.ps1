# Build a source preview without touching the installed app.
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Web build failed.' }
    dotnet build host/PDFy.Host.csproj -c Release --no-restore
    if ($LASTEXITCODE -ne 0) { throw 'Host build failed. Restore the existing host dependencies first if needed.' }
    $connectorWeb = Join-Path $PWD 'host/bin/Release/net10.0-windows/web'
    New-Item -ItemType Directory -Force -Path $connectorWeb | Out-Null
    Copy-Item -Path 'dist/*' -Destination $connectorWeb -Recurse -Force
    Write-Output "Connector preview: $(Join-Path $PWD 'host/bin/Release/net10.0-windows/Meletiq PDF.exe')"
} finally { Pop-Location }
