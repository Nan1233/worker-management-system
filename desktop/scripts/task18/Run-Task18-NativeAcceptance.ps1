#requires -Version 5.1
[CmdletBinding()]param([string]$EvidenceBase=(Join-Path $PWD 'task18-native-evidence'),[string]$NasScratch,[switch]$ConfirmLicensedExcel2016,[switch]$RegressionMode,[switch]$IsolationVerified,[string]$CandidateArtifactRoot)
$ErrorActionPreference='Stop';$candidate='1256c7bf0abe7de9d8a5080e7034a37521d55f26';$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$stamp=(Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ');$root=Join-Path $EvidenceBase $stamp;New-Item -ItemType Directory -Force $root|Out-Null
$gates=@{};1..10|%{$gates[('OF{0:d2}' -f $_)]=[ordered]@{gate=('OF{0:d2}' -f $_);status='PENDING';reason='not executed';evidence=@()}}
function SaveGate($id){$gates[$id]|ConvertTo-Json -Depth 12|Set-Content (Join-Path $root ($id+'.json')) -Encoding UTF8}
function StopGate($id,$reason){$gates[$id].status='FAIL';$gates[$id].reason=$reason;SaveGate $id;throw $reason}
function Hash($p){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
try{
 if($env:OS-ne'Windows_NT'){StopGate 'OF01' 'Windows required'}
 $head=(& git -C $repo rev-parse HEAD).Trim();$candidateObj=& git -C $repo cat-file -t $candidate 2>$null;if($LASTEXITCODE-or$candidateObj-ne'commit'){StopGate 'OF01' 'Locked candidate unavailable'}
 foreach($k in @('TIDB_DATABASE_URL','TIDB_URL','DATABASE_URL','DB_URL','DB_HOST','DB_NAME','KTC_CLOUDFLARE_WORKER')){if([Environment]::GetEnvironmentVariable($k,'Process')){StopGate 'OF08' ('Unsafe ambient configuration: '+$k)}}
 $fixtures=Join-Path $root 'fixtures';Push-Location (Join-Path $repo 'desktop');try{if(!(Test-Path node_modules/exceljs)){throw 'desktop npm dependencies missing'};& node scripts/task18/generate.cjs $fixtures;if($LASTEXITCODE){throw 'fixture generation failed'};& node scripts/task18/verify-fixtures.cjs $fixtures;if($LASTEXITCODE){throw 'fixture verification failed'}}finally{Pop-Location}
 $manifest=Join-Path $fixtures 'manifest.json';if(!(Test-Path $manifest)){StopGate 'OF02' 'fixture manifest missing'}
 if(!$ConfirmLicensedExcel2016){$gates.OF01.reason='licensed Excel 2016 confirmation required';SaveGate 'OF01'}else{
  $office=Join-Path $root 'office';& powershell.exe -NoProfile -File (Join-Path $repo 'desktop/scripts/task18/verify-office2016.ps1') -FixtureRoot $fixtures -EvidenceRoot $office -ConfirmLicensedExcel2016 @($(if($NasScratch){'-NasScratch';$NasScratch}));$ec=$LASTEXITCODE
  if($ec-eq1){StopGate 'OF02' 'native Office harness failed'}
  $r=Get-Content (Join-Path $office 'results.json') -Raw|ConvertFrom-Json
  $id=Get-Content (Join-Path $office 'excel-identity.json') -Raw|ConvertFrom-Json
  # Version 16 alone is insufficient. File/product metadata must explicitly identify Office/Excel 2016.
  $vi=(Get-Item -LiteralPath $id.executable).VersionInfo;$product=[string]$vi.ProductName;$desc=[string]$vi.FileDescription
  $native2016=($id.version-eq'16.0' -and (($product+' '+$desc+' '+$vi.FileVersion)-match'2016'))
  if($native2016){$gates.OF01.status='PASS_NATIVE';$gates.OF01.reason='Excel 2016 machine-readable identity verified'}else{$gates.OF01.reason='Excel 16 detected but machine-readable metadata does not prove Excel 2016'}
  foreach($n in 2..7){$key=('OF{0:d2}' -f $n);$fail=@($r|? status -eq'FAIL').Count;if($fail){$gates[$key].status='FAIL';$gates[$key].reason='Office harness reported failure'}else{$gates[$key].status=if($key-eq'OF06'){'PENDING'}else{'PASS_NATIVE'};$gates[$key].reason=if($key-eq'OF06'){'repair/recovery absence not proven machine-readably'}else{'native Excel COM evidence passed'}};$gates[$key].evidence=@('office/results.json','office/excel-identity.json')}
 }
 # OF08/OF10 stay fail-closed unless a previously prepared isolated local acceptance environment is explicitly proven by its own harness.
 $iso=Join-Path $root 'isolation.json';[ordered]@{verified=$false;reason='No OS-level no-MAIN/no-TEST isolation proof supplied by this one-click session';forbidden=@('MAIN','TEST','TiDB')}|ConvertTo-Json|Set-Content $iso
 if($IsolationVerified -and $CandidateArtifactRoot){
   $env:KTC_TASK18_BUDGET_VERIFIED='1';$env:KTC_TASK18_ARTIFACTS='0';$env:KTC_TASK18_DELIVERY_BUILD='1';$env:GITHUB_SHA=$candidate
   Push-Location (Join-Path $repo 'desktop');try{& powershell.exe -NoProfile -File scripts/task18/packaged-acceptance.ps1;$pec=$LASTEXITCODE}finally{Pop-Location}
   if($pec-ne0){$gates.OF08.status='FAIL';$gates.OF08.reason='packaged native Desktop harness failed';$gates.OF10.status='FAIL';$gates.OF10.reason='Setup/Portable harness failed'}else{$gates.OF08.status='PASS_NATIVE';$gates.OF08.reason='isolated packaged Desktop IPC/export/import/restart harness passed';$gates.OF10.status='PASS_NATIVE';$gates.OF10.reason='isolated Setup/Portable install/restart/upgrade/rollback harness passed'}
  }else{$gates.OF08.reason='Isolation not VERIFIED or candidate artifacts absent; candidate was not launched';$gates.OF08.evidence=@('isolation.json')}
 if($NasScratch){$nas=Join-Path $root 'office/nas-probe.json';if(Test-Path $nas){$gates.OF09.status='PASS_EQUIVALENT';$gates.OF09.reason='authorized scratch storage probe only; not production NAS';$gates.OF09.evidence=@('office/nas-probe.json')}}else{$gates.OF09.reason='No authorized scratch SMB/UNC supplied'}
 if($gates.OF10.status-eq'PENDING'){$gates.OF10.reason='Isolation not VERIFIED or candidate artifacts absent; Setup/Portable not launched'}
}catch{[ordered]@{message=$_.Exception.Message;stack=$_.ScriptStackTrace}|ConvertTo-Json|Set-Content (Join-Path $root 'stderr.json') -Encoding UTF8}finally{
 foreach($k in @($gates.Keys)){SaveGate $k}
 $mandatory=@('OF01','OF02','OF03','OF04','OF05','OF06','OF07','OF08','OF10');$pass=$true;foreach($k in $mandatory){if($gates[$k].status-ne'PASS_NATIVE'){$pass=$false}}
 $summary=[ordered]@{schema='ktc.task18.native.v1';timestamp_utc=(Get-Date).ToUniversalTime().ToString('o');locked_candidate=$candidate;checkout_head=$head;task18_native_pass=$pass;gates=@($gates.Keys|Sort-Object|%{$gates[$_]})};$summary|ConvertTo-Json -Depth 12|Set-Content (Join-Path $root 'summary.json') -Encoding UTF8
 Get-ChildItem $root -Recurse -File|? Name -ne'manifest.sha256'|%{"$((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())  $($_.FullName.Substring($root.Length+1).Replace('\\','/'))"}|Sort-Object|Set-Content (Join-Path $root 'manifest.sha256') -Encoding ascii
 (Get-FileHash (Join-Path $root 'manifest.sha256') -Algorithm SHA256).Hash.ToLowerInvariant()|Set-Content (Join-Path $root 'manifest.sha256.sha256') -Encoding ascii
 Write-Host ('TASK18_NATIVE_PASS='+$pass);$gates.Keys|Sort-Object|%{Write-Host ($_.ToString()+' '+$gates[$_].status+' - '+$gates[$_].reason)}
}
if($pass){exit 0}else{exit 2}
