# Builds the exact archive consumed by the app's GitHub Releases updater.
param([switch]$Publish)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $repoRoot
try {
    $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
    $hostVersion = ([xml](Get-Content host/PDFy.Host.csproj -Raw)).Project.PropertyGroup.Version
    if ($version -ne $hostVersion) { throw 'App and host versions must match.' }
    $out = Join-Path $repoRoot "tests\output\release-$version"
    $payload = Join-Path $out 'payload'
    $native = Join-Path $out 'native'
    $velopack = Join-Path $out 'velopack'
    foreach ($target in @($payload, $native, $velopack)) {
        $resolved = [IO.Path]::GetFullPath($target)
        if (!$resolved.StartsWith($repoRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Output outside workspace' }
        if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force }
    }
    New-Item -ItemType Directory -Path $payload -Force | Out-Null
    & (Join-Path $PSScriptRoot 'get-voice-engine.ps1')
    npm run build
    if ($LASTEXITCODE) { throw 'Web build failed' }
    dotnet publish host/PDFy.Host.csproj -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -p:DebugType=none -o $native
    if ($LASTEXITCODE) { throw 'Windows build failed' }
    $appExe = 'Meletiq PDF.exe'
    foreach ($name in @($appExe,'Meletiq.ico','WebView2Loader.dll','runtimes')) {
        Copy-Item -LiteralPath (Join-Path $native $name) -Destination $payload -Recurse
    }
    Copy-Item -LiteralPath (Join-Path $repoRoot 'dist') -Destination (Join-Path $payload 'web') -Recurse
    $manifest = Join-Path $payload 'release.json'
    function Write-Manifest {
        Remove-Item -LiteralPath $manifest -ErrorAction SilentlyContinue
        $files = [ordered]@{}
        foreach ($file in Get-ChildItem -LiteralPath $payload -File -Recurse | Sort-Object FullName) {
            $relative = $file.FullName.Substring($payload.Length + 1).Replace('\','/')
            $files[$relative] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        }
        @{ version = $version; files = $files } | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $manifest -Encoding utf8
        $files
    }
    # The update zip carries the program as PDFy.exe: installed versions 0.3.0 to 0.5.0 refuse any
    # other name. The app restores its current name itself (UpdatePackage.KeepName).
    Rename-Item -LiteralPath (Join-Path $payload $appExe) -NewName 'PDFy.exe'
    $files = Write-Manifest
    $zip = Join-Path $out 'Meletiq-PDF-win-x64.zip'
    Compress-Archive -Path (Join-Path $payload '*') -DestinationPath $zip -Force
    $size = (Get-Item -LiteralPath $zip).Length
    # The limits built into those versions. Crossing one would cut their users off from every update.
    $expanded = (Get-ChildItem -LiteralPath $payload -File -Recurse | Measure-Object Length -Sum).Sum
    $strange = @(Get-ChildItem -LiteralPath $payload | Where-Object { $_.Name -notin @('PDFy.exe','Meletiq.ico','WebView2Loader.dll','runtimes','web','release.json') })
    if ($strange) { throw "Installed versions would refuse this update: $($strange.Name -join ', ')" }
    if ($size -gt 64MB -or $expanded -gt 128MB -or $files.Count -ge 2000) {
        throw "Installed versions would refuse this update: $([math]::Round($size/1MB,1)) of 64 MB, $([math]::Round($expanded/1MB,1)) of 128 MB unpacked, $($files.Count) of 2000 files"
    }
    Write-Host "Unpacked update: $([math]::Round($expanded/1MB,1)) of 128 MB"
    Write-Host "Release v${version}: $([math]::Round($size/1MB,1)) MB, $($files.Count) verified app files"
    # Setup installs the same files, with the program under its current name.
    Rename-Item -LiteralPath (Join-Path $payload 'PDFy.exe') -NewName $appExe
    Write-Manifest | Out-Null
    vpk pack --packId MeletiqPDF --packVersion $version --packDir $payload `
        --packTitle 'Meletiq PDF' --packAuthors 'Abdallah Tarek' --mainExe $appExe `
        --icon (Join-Path $repoRoot 'host/pdfy.ico') --runtime win-x64 `
        --framework 'net10.0-x64-desktop,webview2' --shortcuts StartMenuRoot --aumid Meletiq.PDF `
        --skipVeloAppCheck --noPortable --noDefaultExclude --exclude '^$' --delta None `
        --outputDir $velopack --skip-updates
    if ($LASTEXITCODE) { throw 'Windows installer packaging failed' }
    $setups = @(Get-ChildItem -LiteralPath $velopack -Filter '*Setup.exe' -File)
    if ($setups.Count -ne 1) { throw 'Expected exactly one Velopack Setup.exe' }
    $setup = Join-Path $out 'Meletiq-PDF-Setup.exe'
    Copy-Item -LiteralPath $setups[0].FullName -Destination $setup -Force
    Write-Host "Installer: $setup"
    if ($Publish) {
        $commit = (git rev-parse HEAD).Trim()
        if ($LASTEXITCODE) { throw 'Could not read the release commit' }
        gh release create "v$version" $zip $setup --repo Abdallah-Tarek-prog/Meletiq-PDF --target $commit --title "Meletiq PDF $version" --generate-notes --latest
        if ($LASTEXITCODE) { throw 'Release publication failed' }
    }
} finally { Pop-Location }
