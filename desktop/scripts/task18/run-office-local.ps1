#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$EvidenceRoot,[Parameter(Mandatory)][switch]$ConfirmLicensedExcel2016)
$ErrorActionPreference='Stop'
if(!$ConfirmLicensedExcel2016){throw 'Verify licensed Office 2016 in About Excel first'}
if(!$IsWindows -and $env:OS -ne 'Windows_NT'){throw 'Windows required'}
if(Test-Path -LiteralPath $EvidenceRoot){throw 'New evidence directory required'}
$root=[IO.Path]::GetFullPath($EvidenceRoot)
if($root.StartsWith('\\')){throw 'Local scratch only'}
New-Item -ItemType Directory -Path $root|Out-Null
$desktop=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Push-Location $desktop
try{
 if(!(Test-Path node_modules/exceljs)){throw 'Install locked dependencies with npm ci --no-audit --no-fund first'}
 node scripts/task18/generate.cjs (Join-Path $root 'fixtures')
 if($LASTEXITCODE){throw 'Synthetic fixture generation failed'}
 & powershell.exe -NoProfile -File (Join-Path $PSScriptRoot 'verify-office2016.ps1') -FixtureRoot (Join-Path $root 'fixtures') -EvidenceRoot (Join-Path $root 'office') -ConfirmLicensedExcel2016
 $code=$LASTEXITCODE
 if($code -eq 1){throw 'Office harness failed'}
 if($code -ne 2){throw 'Unexpected harness exit'}
 Write-Host 'Automated COM completed with open manual gates; NOT full PASS.'
}finally{
 Pop-Location
 Get-ChildItem -LiteralPath $root -Recurse -File|Where-Object Name -ne 'checksums.sha256'|ForEach-Object { "$( (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash )  $($_.FullName.Substring($root.Length+1))" }|Set-Content -LiteralPath (Join-Path $root 'checksums.sha256')
}
exit 2
