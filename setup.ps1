$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$null = New-Item -ItemType Directory -Force -Path .local
$hash = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
if (!(Test-Path -LiteralPath .local/node.exe)) {
    Write-Host 'Downloading portable Node.js 24.24.0 (Windows x64) to .local ...'
    curl.exe --fail --silent --show-error --location --retry 2 https://nodejs.org/dist/v24.24.0/win-x64/node.exe -o .local/node.download
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash .local/node.download).Hash -ne $hash) {
        throw 'Node.js download or checksum failed.'
    }
    Move-Item -LiteralPath .local/node.download -Destination .local/node.exe
}
if ((Get-FileHash .local/node.exe).Hash -ne $hash) { throw 'Unexpected local Node.js checksum.' }
