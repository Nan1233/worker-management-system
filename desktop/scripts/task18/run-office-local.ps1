#requires -Version 5.1
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$EvidenceRoot,
 [Parameter(Mandatory)][string]$ArtifactRoot,
 [Parameter(Mandatory)][switch]$ConfirmLicensedExcel2016
)
$ErrorActionPreference='Stop'
if(!$ConfirmLicensedExcel2016){throw 'Verify licensed Office 2016 in About Excel first'}
if($env:OS -ne 'Windows_NT'){throw 'Windows required'}
if(Test-Path -LiteralPath $EvidenceRoot){throw 'New evidence directory required'}
$root=[IO.Path]::GetFullPath($EvidenceRoot)
if($root.StartsWith('\\')){throw 'Local scratch only'}
$artifact=(Resolve-Path -LiteralPath $ArtifactRoot).Path
$desktop=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$manifest=Join-Path $desktop '../docs/evidence/task18/delivery-run-49537429300-manifest.json'
New-Item -ItemType Directory -Path $root|Out-Null
Push-Location $desktop
try{
 & python scripts/task18/verify-delivery.py $artifact $manifest > (Join-Path $root 'delivery-audit.json')
 if($LASTEXITCODE -ne 0){throw 'Raw artifact verification failed; Office not started'}
 $audit=Get-Content -LiteralPath (Join-Path $root 'delivery-audit.json') -Raw|ConvertFrom-Json
 if($audit.status -cne 'PASS' -or $audit.files.Count -ne 15){throw 'Incomplete delivery audit'}
 if(!(Test-Path node_modules/exceljs)){throw 'Install locked dependencies with npm ci --no-audit --no-fund first'}
 & node scripts/task18/generate.cjs (Join-Path $root 'fixtures')
 if($LASTEXITCODE -ne 0){throw 'Synthetic fixture generation failed'}
 & powershell.exe -NoProfile -File (Join-Path $PSScriptRoot 'verify-office2016.ps1') -FixtureRoot (Join-Path $root 'fixtures') -EvidenceRoot (Join-Path $root 'office') -ConfirmLicensedExcel2016
 if($LASTEXITCODE -ne 2){throw 'Office harness failed or unexpected exit'}
 $results=@(Get-Content -LiteralPath (Join-Path $root 'office/results.json') -Raw|ConvertFrom-Json)
 if(@($results|Where-Object status -eq 'FAIL').Count -or @($results|Where-Object {$_.id -like 'OF-02/03/05/07:*' -and $_.status -eq 'PASS'}).Count -ne 9){throw 'Incomplete Office evidence'}
 Write-Host 'Automated checks completed; native UI and owner evidence remain required. NOT full PASS.'
}finally{
 Pop-Location
 Get-ChildItem -LiteralPath $root -Recurse -File|Where-Object Name -ne 'checksums.sha256'|ForEach-Object { "$( (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash )  $($_.FullName.Substring($root.Length+1))" }|Set-Content -LiteralPath (Join-Path $root 'checksums.sha256')
}
exit 2
