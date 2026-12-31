# Installs into the disposable CI user's profile. Never run against a real Windows profile.
param([string]$SetupPath)

$ErrorActionPreference = 'Stop'
if ($env:CI -ne 'true') { throw 'Installer tests run only in CI.' }

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -LiteralPath (Join-Path $repoRoot 'package.json') -Raw | ConvertFrom-Json).version
$release = Join-Path $repoRoot "tests\output\release-$version"
if (!$SetupPath) { $SetupPath = Join-Path $release 'Meletiq-PDF-Setup.exe' }
$SetupPath = (Resolve-Path -LiteralPath $SetupPath).Path
$installRoot = Join-Path $env:LOCALAPPDATA 'MeletiqPDF'
$current = Join-Path $installRoot 'current'
$exe = Join-Path $current 'Meletiq PDF.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Meletiq PDF.lnk'
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MeletiqPDF'
$document = 'HKCU:\Software\Classes\PDFy.Document'
$application = 'HKCU:\Software\Classes\Applications\Meletiq PDF.exe'
$progids = 'HKCU:\Software\Classes\.pdf\OpenWithProgids'
$capabilities = 'HKCU:\Software\PDFy\Capabilities'
$registered = 'HKCU:\Software\RegisteredApplications'
$appPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\Meletiq PDF.exe'
$openWith = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.pdf\OpenWithList'
$work = Join-Path $repoRoot ('tests\output\installer-test-' + [guid]::NewGuid().ToString('N'))

function Check($condition, [string]$name) {
    if (!$condition) { throw $name }
    Write-Host "ok $name"
}
function Read-Value([string]$path, [string]$name = '') {
    if (Test-Path -LiteralPath $path) { (Get-Item -LiteralPath $path).GetValue($name) }
}
function Pdf-Default {
    $choice = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.pdf\UserChoice'
    $values = [ordered]@{}
    if (Test-Path -LiteralPath $choice) {
        $key = Get-Item -LiteralPath $choice
        foreach ($name in $key.GetValueNames() | Sort-Object) { $values[$name] = $key.GetValue($name) }
    }
    [ordered]@{
        user = Read-Value 'HKCU:\Software\Classes\.pdf'
        machine = Read-Value 'HKLM:\Software\Classes\.pdf'
        choice = $values
    } | ConvertTo-Json -Depth 4 -Compress
}
function Run-Checked([string]$file, [string[]]$arguments, [int]$timeoutSeconds = 600) {
    $process = Start-Process -FilePath $file -ArgumentList $arguments -PassThru -WindowStyle Hidden
    try {
        if (!$process.WaitForExit($timeoutSeconds * 1000)) { $process.Kill($true); throw "Timed out: $file" }
        if ($process.ExitCode -ne 0) { throw "$file exited with $($process.ExitCode)" }
    } finally { $process.Dispose() }
}
function Check-Registration([string]$owner) {
    $command = '"' + $owner + '" "%1"'
    $icon = '"' + $owner + '",0'
    Check ((Read-Value "$document\shell\open\command") -ceq $command) 'PDF document command points to the installed exe'
    Check ((Read-Value "$application\shell\open\command") -ceq $command) 'Open with application points to the installed exe'
    Check ((Read-Value "$document\DefaultIcon") -ceq $icon) 'PDF document icon is registered'
    Check ((Read-Value "$application\DefaultIcon") -ceq $icon) 'Open with application icon is registered'
    Check ((Read-Value "$application\SupportedTypes" '.pdf') -ceq '') 'Open with supports PDF files'
    Check ((Read-Value $progids 'PDFy.Document') -ceq '') 'PDF OpenWithProgids includes Meletiq PDF'
    Check ((Read-Value $capabilities 'ApplicationIcon') -ceq $icon) 'Capabilities point to the installed exe'
    Check ((Read-Value "$capabilities\FileAssociations" '.pdf') -ceq 'PDFy.Document') 'Capabilities advertise PDF files'
    Check ((Read-Value $registered 'Meletiq PDF') -ceq 'Software\PDFy\Capabilities') 'Meletiq PDF is a registered application'
    Check ((Read-Value $appPath) -ceq $owner) 'App Paths points to the installed exe'
    $list = Get-Item -LiteralPath $openWith
    Check (@($list.GetValueNames() | Where-Object { $_ -cmatch '^[a-z]$' -and $list.GetValue($_) -ieq 'Meletiq PDF.exe' }).Count -eq 1) 'Explorer Open with includes the application once'
}

# Refuse to overwrite any pre-existing Meletiq installation or developer registration even in CI.
foreach ($path in @($installRoot, $shortcut, $uninstallKey, $document, $application, $capabilities, $appPath)) {
    if (Test-Path -LiteralPath $path) { throw "A clean CI profile is required: $path already exists" }
}
if ($null -ne (Read-Value $registered 'Meletiq PDF') -or $null -ne (Read-Value $progids 'PDFy.Document')) {
    throw 'A clean CI profile is required: Meletiq PDF is already registered'
}
$defaultBefore = Pdf-Default
$otherProgid = 'MeletiqInstallerTest.' + [guid]::NewGuid().ToString('N')
New-Item -ItemType Directory -Path $work | Out-Null
$savedEnvironment = @{}
foreach ($name in @('PDFY_DEV', 'PDFY_TEST_DATA_DIR', 'PDFY_DEBUG_PORT', 'VELOPACK_FIRSTRUN', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')) {
    $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name)
}
try {
    $env:PDFY_DEV = '1'
    $env:PDFY_TEST_DATA_DIR = Join-Path $work 'profile'
    $env:PDFY_DEBUG_PORT = '9351'
    $env:VELOPACK_FIRSTRUN = 'true'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--disk-cache-size=10485760 --media-cache-size=1048576 --disable-component-update --disable-background-networking'
    if (!(Test-Path -LiteralPath $progids)) { New-Item -Path $progids -Force | Out-Null }
    New-ItemProperty -LiteralPath $progids -Name $otherProgid -Value '' -PropertyType String | Out-Null

    Run-Checked $SetupPath @('--silent')
    Check (Test-Path -LiteralPath $exe -PathType Leaf) 'silent Setup installs the executable per user'
    Check (Test-Path -LiteralPath $shortcut -PathType Leaf) 'Start menu shortcut exists'
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($shortcut)
    try { Check ($link.TargetPath -ieq $exe) 'Start menu shortcut targets the installed executable' }
    finally { [Runtime.InteropServices.Marshal]::FinalReleaseComObject($link) | Out-Null; [Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) | Out-Null }
    $quiet = '"' + (Join-Path $installRoot 'Update.exe') + '" --uninstall --silent'
    Check ((Read-Value $uninstallKey 'QuietUninstallString') -ceq $quiet -and (Read-Value $uninstallKey 'DisplayName') -ceq 'Meletiq PDF') 'per-user silent uninstall entry exists'
    Check-Registration $exe
    Check ((Pdf-Default) -ceq $defaultBefore) 'installation preserves the PDF default application'
    Check ($null -ne (Read-Value $progids $otherProgid)) 'installation preserves other Open with entries'

    & node (Join-Path $PSScriptRoot 'test-installer-page.mjs') $exe (Join-Path $repoRoot 'tests/fixtures/normal.pdf')
    if ($LASTEXITCODE) { throw 'Installed page or MCP test failed' }

    # Exercise the actual updater against current, including Velopack metadata and old backups.
    $updateTest = Join-Path $work 'updater'
    New-Item -ItemType Directory -Path $updateTest | Out-Null
    $source = [Security.SecurityElement]::Escape((Join-Path $repoRoot 'host/UpdatePackage.cs'))
    @"
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup>
  <ItemGroup><Compile Include="$source" Link="UpdatePackage.cs" /></ItemGroup>
</Project>
"@ | Set-Content -LiteralPath (Join-Path $updateTest 'Updater.csproj') -Encoding utf8
    @'
using PDFy;
using System.Security.Cryptography;
var payload = args[0];
var current = args[1];
var zip = args[2];
var metadata = Path.Combine(current, "sq.version");
var before = File.ReadAllBytes(metadata);
var manifest = UpdatePackage.Validate(payload);
void VerifyInstalled() {
    foreach (var (relative, hash) in manifest.Files) {
        using var file = File.OpenRead(Path.Combine(current, relative));
        if (!Convert.ToHexString(SHA256.HashData(file)).Equals(hash, StringComparison.OrdinalIgnoreCase))
            throw new Exception("Installed file changed: " + relative);
    }
    if (!File.ReadAllBytes(Path.Combine(payload, "release.json")).SequenceEqual(File.ReadAllBytes(Path.Combine(current, "release.json"))))
        throw new Exception("release.json changed");
}
VerifyInstalled();
Console.WriteLine("ok Setup installs exactly the release files and release.json");
// The update people really download, unpacked the way the app does it.
payload = Path.Combine(AppContext.BaseDirectory, "update");
UpdatePackage.Extract(zip, payload, UpdatePackage.ParseVersion(manifest.Version));
manifest = UpdatePackage.Validate(payload);
UpdatePackage.Install(payload, current);
if (!before.SequenceEqual(File.ReadAllBytes(metadata))) throw new Exception("sq.version changed");
if (!Directory.Exists(Path.Combine(current, ".previous-release"))) throw new Exception("Backup missing");
UpdatePackage.Validate(Path.Combine(current, ".previous-release"));
UpdatePackage.Install(payload, current);
if (!File.ReadAllBytes(Path.Combine(current, "Meletiq PDF.exe")).SequenceEqual(File.ReadAllBytes(Path.Combine(current, "PDFy.exe"))))
    throw new Exception("The program lost its current name");
Console.WriteLine("ok the update zip leaves the program under its current name");
// A locked older backup can leave this sibling behind; uninstall must remove it as well.
var older = Path.Combine(current, ".previous-release-ci");
Directory.CreateDirectory(older);
File.WriteAllText(Path.Combine(older, "old.txt"), "old release");
VerifyInstalled();
Console.WriteLine("ok own updater preserves sq.version and exact release files inside current");
Console.WriteLine("ok previous release remains valid after repeated own updates");
'@ | Set-Content -LiteralPath (Join-Path $updateTest 'Program.cs') -Encoding utf8
    $zip = Join-Path $release 'Meletiq-PDF-win-x64.zip'
    & dotnet run --project (Join-Path $updateTest 'Updater.csproj') -c Release -- (Join-Path $release 'payload') $current $zip
    if ($LASTEXITCODE) { throw 'Updater compatibility test failed' }

    # People on 0.5.0 update with 0.5.0's own code, so this zip has to pass that code too.
    $oldTest = Join-Path $work 'updater-0.5.0'
    $oldInstall = Join-Path $work 'installed-0.5.0'
    New-Item -ItemType Directory -Path $oldTest, $oldInstall | Out-Null
    & git -C $repoRoot fetch --quiet --depth 1 origin 'refs/tags/v0.5.0:refs/tags/v0.5.0'
    $oldSource = & git -C $repoRoot show 'v0.5.0:host/UpdatePackage.cs'
    if ($LASTEXITCODE) { throw 'The 0.5.0 updater could not be read' }
    $oldSource | Set-Content -LiteralPath (Join-Path $oldTest 'UpdatePackage.cs') -Encoding utf8
    (Get-Content -LiteralPath (Join-Path $updateTest 'Updater.csproj') -Raw) -replace '<ItemGroup>.*?</ItemGroup>', '' |
        Set-Content -LiteralPath (Join-Path $oldTest 'Updater.csproj') -Encoding utf8
    @'
using PDFy;
var stage = Path.Combine(AppContext.BaseDirectory, "update");
UpdatePackage.Extract(args[0], stage, UpdatePackage.ParseVersion(args[2]));
File.WriteAllText(Path.Combine(args[1], "PDFy.exe"), "version 0.5.0");
UpdatePackage.Install(stage, args[1]);
Console.WriteLine("ok version 0.5.0 accepts and installs this update");
'@ | Set-Content -LiteralPath (Join-Path $oldTest 'Program.cs') -Encoding utf8
    & dotnet run --project (Join-Path $oldTest 'Updater.csproj') -c Release -- $zip $oldInstall $version
    if ($LASTEXITCODE) { throw 'Version 0.5.0 would refuse this update' }
    Start-Sleep -Seconds 3
    & node (Join-Path $PSScriptRoot 'test-installer-page.mjs') (Join-Path $oldInstall 'PDFy.exe') (Join-Path $repoRoot 'tests/fixtures/normal.pdf')
    if ($LASTEXITCODE) { throw 'The app updated from 0.5.0 does not work' }
    Check ((Get-FileHash -LiteralPath (Join-Path $oldInstall 'Meletiq PDF.exe')).Hash -ceq (Get-FileHash -LiteralPath (Join-Path $oldInstall 'PDFy.exe')).Hash) 'the app updated from 0.5.0 takes its current name'

    # A second copy may own the shared names by the time this copy is uninstalled.
    $developerExe = Join-Path $work 'developer\Meletiq PDF.exe'
    $developerCommand = '"' + $developerExe + '" "%1"'
    Set-ItemProperty -LiteralPath "$document\shell\open\command" -Name '(default)' -Value $developerCommand
    Set-ItemProperty -LiteralPath "$application\shell\open\command" -Name '(default)' -Value $developerCommand
    Set-ItemProperty -LiteralPath $capabilities -Name ApplicationIcon -Value ('"' + $developerExe + '",0')
    Set-ItemProperty -LiteralPath $appPath -Name '(default)' -Value $developerExe
    Run-Checked $exe @('--veloapp-uninstall', $version) 10
    Check ((Read-Value "$document\shell\open\command") -ceq $developerCommand -and (Read-Value "$application\shell\open\command") -ceq $developerCommand) 'uninstall hook preserves another copy document and application registrations'
    Check ((Read-Value $appPath) -ceq $developerExe -and (Read-Value $capabilities 'ApplicationIcon') -ceq ('"' + $developerExe + '",0')) 'uninstall hook preserves another copy App Paths and Capabilities'
    Check ((Read-Value $registered 'Meletiq PDF') -ceq 'Software\PDFy\Capabilities' -and $null -ne (Read-Value $progids 'PDFy.Document')) 'uninstall hook preserves another copy shared references'
    Run-Checked $exe @('--veloapp-obsolete', $version) 10
    Check ((Read-Value $appPath) -ceq $developerExe) 'obsolete hook exits without changing registration'
    Run-Checked $exe @('--veloapp-updated', $version) 10
    Check-Registration $exe

    $data = Join-Path $env:LOCALAPPDATA 'PDFy'
    New-Item -ItemType Directory -Path $data -Force | Out-Null
    $marker = Join-Path $data ('installer-marker-' + [guid]::NewGuid().ToString('N') + '.txt')
    Set-Content -LiteralPath $marker -Value 'keep this user data' -NoNewline
    Run-Checked (Join-Path $installRoot 'Update.exe') @('--uninstall', '--silent')
    Check (!(Test-Path -LiteralPath $exe)) 'silent uninstall removes the executable'
    Check (!(Test-Path -LiteralPath $shortcut)) 'silent uninstall removes the Start menu shortcut'
    Check (!(Test-Path -LiteralPath $uninstallKey)) 'silent uninstall removes its uninstall entry'
    foreach ($path in @($document, $application, $capabilities, $appPath)) {
        Check (!(Test-Path -LiteralPath $path)) "silent uninstall removes $path"
    }
    Check ($null -eq (Read-Value $progids 'PDFy.Document') -and $null -eq (Read-Value $registered 'Meletiq PDF')) 'silent uninstall removes shared registration references'
    $list = Get-Item -LiteralPath $openWith
    Check (@($list.GetValueNames() | Where-Object { $_ -cmatch '^[a-z]$' -and $list.GetValue($_) -ieq 'Meletiq PDF.exe' }).Count -eq 0) 'silent uninstall removes Explorer Open with entry'
    Check (!(Test-Path -LiteralPath (Join-Path $current '.previous-release')) -and !(Test-Path -LiteralPath (Join-Path $current '.previous-release-ci'))) 'silent uninstall removes own updater backups'
    Check ((Get-Content -LiteralPath $marker -Raw) -ceq 'keep this user data') 'silent uninstall preserves the user data folder and marker'
    Check ((Pdf-Default) -ceq $defaultBefore) 'uninstall preserves the PDF default application'
    Check ($null -ne (Read-Value $progids $otherProgid)) 'uninstall preserves other Open with entries'
} finally {
    foreach ($name in $savedEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name]) }
    if (Test-Path -LiteralPath $progids) { Remove-ItemProperty -LiteralPath $progids -Name $otherProgid -ErrorAction SilentlyContinue }
    $resolved = [IO.Path]::GetFullPath($work)
    $output = [IO.Path]::GetFullPath((Join-Path $repoRoot 'tests/output')) + '\'
    if (!$resolved.StartsWith($output, [StringComparison]::OrdinalIgnoreCase)) { throw 'Test cleanup outside tests/output' }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
