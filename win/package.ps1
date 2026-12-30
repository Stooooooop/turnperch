# Run after win\build.cmd --smoke, in PowerShell 7 with the Windows x64 Node distribution.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$version = & $node -p 'process.version'
if ((& $node -p 'process.arch') -ne 'x64' -or $version -notmatch '^v\d+\.\d+\.\d+$') {
    throw 'Use a Windows x64 release of Node.js.'
}
$license = Join-Path (Split-Path -Parent $node) 'LICENSE'
$output = Join-Path $root 'dist'
$zip = Join-Path $output 'TurnPerch-windows-x64.zip'
$scratch = Join-Path ([IO.Path]::GetTempPath()) ("TurnPerch build " + [guid]::NewGuid())
$app = Join-Path $scratch 'TurnPerch'
$check = Join-Path $scratch 'clean extraction'
$oldPath = $env:PATH
try {
    New-Item -ItemType Directory -Force -Path $output, "$app/src" | Out-Null
    Copy-Item "$root/TurnPerch.exe", "$root/LICENSE", "$PSScriptRoot/README.md", "$PSScriptRoot/Try-demo.cmd" $app
    Copy-Item "$root/src/*.cjs" "$app/src"
    Copy-Item $node "$app/node.exe"
    if (Test-Path $license -PathType Leaf) {
        Copy-Item $license "$app/Node-LICENSE.txt"
    } else {
        # Some runner tool caches contain only the runtime. Match its exact release.
        Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -OutFile "$app/Node-LICENSE.txt"
    }
    if (!(Select-String -Path "$app/Node-LICENSE.txt" -Pattern 'Node\.js' -Quiet)) {
        throw "Missing Node.js license for $version"
    }
    Compress-Archive -Path $app -DestinationPath $zip -Force
    Expand-Archive -Path $zip -DestinationPath $check
    $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
    $exe = Join-Path $check 'TurnPerch/TurnPerch.exe'
    $smoke = Start-Process -FilePath $exe -ArgumentList '--smoke' -Wait -PassThru
    if ($smoke.ExitCode -ne 0) { throw "Extracted demo check failed with code $($smoke.ExitCode)" }
    Write-Host "Verified portable build with Node.js $version."
    Get-FileHash -Algorithm SHA256 -Path $zip | Format-List
} finally {
    $env:PATH = $oldPath
    if (Test-Path $scratch) { Remove-Item $scratch -Recurse -Force }
}
