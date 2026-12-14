$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
$compiler = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Force -Path dist | Out-Null
& $compiler /nologo /codepage:65001 /platform:x64 /target:winexe /out:dist\CodexReplyMeter.exe /resource:src\model.cjs,model.cjs /resource:src\main.cjs,main.cjs /resource:src\usage.cjs,usage.cjs /resource:src\pipe.cjs,pipe.cjs /resource:src\renderer.js,renderer.js src\Launcher.cs
if ($LASTEXITCODE -ne 0) { throw "Build failed" }
Set-Content -LiteralPath dist\Disable.cmd -Encoding Ascii -Value '@"%~dp0CodexReplyMeter.exe" off'
(Get-Content -LiteralPath README.md -Raw -Encoding UTF8).Replace('](docs/','](https://raw.githubusercontent.com/UnrealCherry/CodexReplyMeter/main/docs/') | Set-Content -LiteralPath dist\README.md -Encoding UTF8
Compress-Archive -LiteralPath dist\CodexReplyMeter.exe,dist\Disable.cmd,dist\README.md -DestinationPath dist\CodexReplyMeter-win-x64.zip -Force
