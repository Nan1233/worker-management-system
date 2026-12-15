#requires -Version 5.1
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetTempPath()) ('ktc-wrapper-test-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root|Out-Null
$pass=0
try{
 foreach($name in @('run-office-local.ps1','verify-office2016.ps1')){
  $tokens=$null;$errors=$null
  [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $name),[ref]$tokens,[ref]$errors)
  if($errors.Count){throw ($errors|Out-String)}
  Write-Host "PASS parser $name";$pass++
 }
 $wrapper=Join-Path $PSScriptRoot 'run-office-local.ps1'
 $missing=Join-Path $root 'missing'
 & powershell.exe -NoProfile -File $wrapper -EvidenceRoot (Join-Path $root 'output') -ArtifactRoot $missing -ConfirmLicensedExcel2016
 if($LASTEXITCODE -ne 1){throw "Missing root must fail with exit 1: $LASTEXITCODE"}
 Write-Host 'PASS missing artifact root';$pass++
 $empty=Join-Path $root 'empty'
 New-Item -ItemType Directory -Path $empty|Out-Null
 & powershell.exe -NoProfile -File $wrapper -EvidenceRoot (Join-Path $root 'output') -ArtifactRoot $empty -ConfirmLicensedExcel2016
 if($LASTEXITCODE -ne 1){throw "Missing files must fail with exit 1: $LASTEXITCODE"}
 if(Test-Path (Join-Path $root 'output/office')){throw 'Office started despite missing artifacts'}
 Write-Host 'PASS missing files fail closed';$pass++
 if(!(Test-Path (Join-Path $root 'output/checksums.sha256'))){throw 'Missing partial checksum evidence'}
 Write-Host 'PASS failure evidence';$pass++
 if($pass -ne 5){throw "Incomplete regression: $pass/5"}
 Write-Host "TASK18_ORCHESTRATION_PASS=$pass"
}finally{Remove-Item -LiteralPath $root -Recurse -Force}

# Only reached after all assertions and cleanup succeed.
exit 0
