$ErrorActionPreference='Stop'
$evidence=Join-Path (Get-Location) 'task18-packaged-evidence'
New-Item -ItemType Directory -Path $evidence -ErrorAction Stop | Out-Null
Start-Transcript -Path (Join-Path $evidence 'preflight.log')
$original=Get-Content package.json -Raw
$packagePath=(Resolve-Path package.json).Path
$originalBytes=[IO.File]::ReadAllBytes($packagePath)
$generated=Join-Path (Get-Location) 'electron-builder.task18.generated.json'
$script:identityByKind=@{}
try {
 if ($env:KTC_TASK18_BUDGET_VERIFIED -ne '1') { throw 'BLOCK_BUDGET' }
 Write-Host "TASK18_STORAGE_MODE=$env:KTC_TASK18_ARTIFACTS (0=logs only; no artifact upload)"
 $env:CSC_IDENTITY_AUTO_DISCOVERY='false'
 node scripts/task18/launch-runtime.cjs --preflight-only
 if($LASTEXITCODE){throw 'Electron preflight failed'}
 node --test tests/task18-isolation.test.cjs tests/task18-persistence.test.cjs tests/task18-recovery.test.cjs tests/task18-journal.test.cjs tests/task18-integrated.test.cjs
 if($LASTEXITCODE){throw 'Affected regression failed'}
 $manifest=@()
 function Build([string]$version,[int]$schema,[string]$targets){
  $pkg=$original|ConvertFrom-Json
  $pkg.version=$version
  $pkg|ConvertTo-Json -Depth 100|Set-Content package.json -Encoding utf8
  $out="release-task18/$version"
  $config=Get-Content electron-builder.task18.json -Raw|ConvertFrom-Json
  $config.directories.output=$out
  $config.extraMetadata.ktcTask18Schema=$schema
  $config|ConvertTo-Json -Depth 100|Set-Content $generated -Encoding utf8
  $buildArgs=@('--no-install','electron-builder','--config',$generated,'--win')+$targets.Split(',')+@('--x64','--publish','never')
  & npx @buildArgs 2>&1|Tee-Object (Join-Path $evidence "build-$version.log")
  if($LASTEXITCODE){throw "Build failed $version"}
  foreach($target in $targets.Split(',')){
   $name=if($target -eq 'nsis'){'KTC-Task18-Setup.exe'}else{'KTC-Task18-Portable.exe'}
   $exe=(Resolve-Path "$out/$name").Path
   $item=Get-Item -LiteralPath $exe
   if($item.Length -lt 1000000){throw 'Invalid EXE'}
   $script:manifest+=@{version=$version;schema=$schema;name="$version/$name";size=$item.Length;sha256=(Get-FileHash $exe -Algorithm SHA256).Hash;signature=(Get-AuthenticodeSignature $exe).Status.ToString()}
  }
 }
 Build '1.9.26' 1 'nsis,portable'
 Build '1.9.27' 2 'nsis'
 @{sha=$env:GITHUB_SHA;electron='45.6.0';arch='x64';profile='acceptance';files=$manifest;provenance='same source SHA, two dedicated versions with actual synthetic schema migration'}|ConvertTo-Json -Depth 6|Set-Content (Join-Path $evidence 'build-manifest.json')
 $setup=(Resolve-Path 'release-task18/1.9.26/KTC-Task18-Setup.exe').Path
 $upgrade=(Resolve-Path 'release-task18/1.9.27/KTC-Task18-Setup.exe').Path
 $portable=(Resolve-Path 'release-task18/1.9.26/KTC-Task18-Portable.exe').Path
 $install=Join-Path $env:RUNNER_TEMP ('ktc-task18-install-'+[guid]::NewGuid().ToString('N'))
 function Install($exe,$label){
  $p=Start-Process -FilePath $exe -ArgumentList @('/S',"/D=$install") -PassThru
  if(!$p.WaitForExit(180000)){Stop-Process -Id $p.Id -Force;throw 'Installer timeout'}
  "exit=$($p.ExitCode) path=$install"|Set-Content (Join-Path $evidence "$label-install.log")
  if($p.ExitCode -ne 0){throw "Installer exit $($p.ExitCode)"}
 }
 function Launch($exe,$kind,$phase,$expectedVersion,$expectFailure=$false){
  $env:KTC_TASK18_PHASE=$phase
  $p=Start-Process -FilePath $exe -PassThru -RedirectStandardOutput (Join-Path $evidence "$kind-$phase.stdout.log") -RedirectStandardError (Join-Path $evidence "$kind-$phase.stderr.log")
  $tree=@()
  if($kind -eq 'portable' -and !$expectFailure){
   $deadline=(Get-Date).AddSeconds(60)
   do {
    $all=Get-CimInstance Win32_Process|Select-Object ProcessId,ParentProcessId,ExecutablePath
    $ids=@([int]$p.Id)
    do { $prev=$ids.Count; $ids=@($ids+@($all|Where-Object { $_.ParentProcessId -in $ids }|ForEach-Object {[int]$_.ProcessId})|Select-Object -Unique) } while($ids.Count -gt $prev)
    $tree=@($tree+@($all|Where-Object { $_.ProcessId -in $ids })|Sort-Object ProcessId -Unique)
    if(Test-Path (Join-Path $root "runtime-identity-$phase.json")){break}
    Start-Sleep -Milliseconds 500
   } while(!$p.HasExited -and (Get-Date) -lt $deadline)
   $tree|ConvertTo-Json -Depth 4|Set-Content (Join-Path $evidence "$kind-$phase-process-tree.json")
  }
  if(!$p.WaitForExit(360000)){& taskkill /PID $p.Id /T /F;throw 'Runtime timeout'}
  if($expectFailure){
   if($p.ExitCode -eq 0){throw 'Expected migration failure was not observed'}
   if(!(Select-String -Path (Join-Path $evidence "$kind-$phase.stderr.log") -Pattern 'TASK18_EXPECTED_MIGRATION_FAILURE' -Quiet)){throw 'Wrong failure'}
   return
  }
  if($p.ExitCode -ne 0){throw "Runtime exit $($p.ExitCode)"}
  $src=Join-Path $root "evidence-$phase";$dst=Join-Path $evidence "$kind-$phase"
  Copy-Item -LiteralPath $src -Destination $dst -Recurse
  $proofPath=Join-Path $root "runtime-identity-$phase.json"
  Copy-Item -LiteralPath $proofPath -Destination (Join-Path $dst 'runtime-identity.json')
  $proof=Get-Content $proofPath -Raw|ConvertFrom-Json
  if(!$proof.packaged -or !$proof.ready -or $proof.profile -ne 'acceptance' -or $proof.kind -ne $kind -or $proof.phase -ne $phase -or $proof.version -ne $expectedVersion -or $proof.electron -ne '45.6.0' -or $proof.arch -ne 'x64'){throw 'Packaged executable proof mismatch'}
  if($proof.root -ne $root -or $proof.userData -ne (Join-Path $root 'UserData') -or $proof.database -ne (Join-Path $root 'disposable.sqlite') -or $proof.exportRoot -ne (Join-Path $root 'exports') -or $proof.api -notmatch '^http://127\.0\.0\.1:[0-9]+/api
   $result=Get-Content (Join-Path $dst 'results.json') -Raw|ConvertFrom-Json
   if($result.status -ne 'PASS' -or $result.checks.Count -ne 12 -or @($result.checks|Where-Object status -ne 'PASS').Count){throw 'IPC mismatch'}
   node scripts/task18/verify-snapshot.cjs (Join-Path $dst 'before.sqlite') 1 0 $proof.identity | Set-Content (Join-Path $dst 'independent-before.json')
   if($LASTEXITCODE){throw 'Before snapshot invalid'}
  }else{
   if($proof.identity -ne $script:identityByKind[$kind]){throw 'Database identity changed'}
   $result=Get-Content (Join-Path $dst 'restart.json') -Raw|ConvertFrom-Json
   if($result.status -ne 'PASS' -or $result.kind -ne $kind -or $result.version -ne $expectedVersion){throw 'Runtime identity mismatch'}
   if($kind -eq 'portable' -and !$result.portableOuter){throw 'Portable launcher identity missing'}
  }
  $schema=if($phase -eq 'upgrade'){2}else{1};$revision=if($phase -eq 'upgrade'){3}else{2}
  if($proof.schema -ne $schema){throw 'Runtime schema mismatch'}
  node scripts/task18/verify-snapshot.cjs (Join-Path $dst 'after.sqlite') $schema $revision $proof.identity | Set-Content (Join-Path $dst 'independent-after.json')
  if($LASTEXITCODE){throw 'After snapshot invalid'}
 }
 Install $setup 'baseline'
 $installed=Join-Path $install 'KTC Task18 Acceptance.exe'
 if(!(Test-Path -LiteralPath $installed)){throw 'Installed executable missing'}
 $env:KTC_TASK18_RUNTIME_TEST='1'
 foreach($kind in @('portable','setup')){
  $exe=if($kind -eq 'setup'){$installed}else{$portable}
  $env:KTC_TASK18_SESSION=[guid]::NewGuid().ToString('N')
  $root=Join-Path ([IO.Path]::GetTempPath()) ('ktc-task18-package-'+$kind+'-'+$env:KTC_TASK18_SESSION)
  Launch $exe $kind 'initial' '1.9.26'
  Launch $exe $kind 'restart' '1.9.26'
  if($kind -eq 'setup'){
   node scripts/task18/profile-recovery.cjs backup $kind $env:KTC_TASK18_SESSION|Set-Content (Join-Path $evidence 'backup-audit.json')
   if($LASTEXITCODE){throw 'Backup failed'}
   Install $upgrade 'upgrade'
   Launch $installed $kind 'failed-upgrade' '1.9.27' $true
   node scripts/task18/verify-snapshot.cjs (Join-Path $root 'disposable.sqlite') 1 2 $script:identityByKind[$kind]|Set-Content (Join-Path $evidence 'failed-upgrade-audit.json')
   if($LASTEXITCODE){throw 'Failed migration corrupted baseline'}
   Launch $installed $kind 'upgrade' '1.9.27'
   Copy-Item (Join-Path $evidence 'setup-upgrade/independent-after.json') (Join-Path $evidence 'upgrade-audit.json')
   node scripts/task18/profile-recovery.cjs restore $kind $env:KTC_TASK18_SESSION|Set-Content (Join-Path $evidence 'rollback-audit.json')
   if($LASTEXITCODE){throw 'Restore failed'}
   Install $setup 'rollback'
   Launch $installed $kind 'rollback' '1.9.26'
  }
 }
 if($script:identityByKind['portable'] -eq $script:identityByKind['setup']){throw 'Setup/Portable identity collision'}
 @{status='PASS';scope='synthetic packaged runtime only';source=$env:GITHUB_SHA;storageMode=$env:KTC_TASK18_ARTIFACTS;identities=$script:identityByKind}|ConvertTo-Json -Depth 5|Set-Content (Join-Path $evidence 'results.json')
} catch {
 @{status='FAIL';source=$env:GITHUB_SHA;error=$_.Exception.Message}|ConvertTo-Json|Set-Content (Join-Path $evidence 'results.json')
 throw
} finally {
 [IO.File]::WriteAllBytes($packagePath,$originalBytes)
 if(Test-Path $generated){Remove-Item -LiteralPath $generated -Force}
 Stop-Transcript
 Get-ChildItem $evidence -File -Recurse|Where-Object Name -ne 'checksums.sha256'|ForEach-Object { "$( (Get-FileHash $_.FullName -Algorithm SHA256).Hash )  $($_.FullName.Substring($evidence.Length+1))" }|Set-Content (Join-Path $evidence 'checksums.sha256')
 Get-ChildItem $evidence -File -Recurse|Where-Object { $_.Extension -eq '.json' -or $_.Name -eq 'checksums.sha256' }|ForEach-Object { Write-Host ('TASK18_EVIDENCE '+$_.FullName.Substring($evidence.Length+1));Get-Content -LiteralPath $_.FullName }
 Get-ChildItem $evidence -File -Filter '*.stderr.log'|ForEach-Object { Write-Host ('TASK18_DIAGNOSTIC '+$_.Name);Get-Content -LiteralPath $_.FullName -Tail 100 }
}
){throw 'Isolation proof mismatch'}
  if($kind -eq 'setup'){
   if($proof.exe -ne $installed -or $proof.exeSha256 -ne (Get-FileHash $installed -Algorithm SHA256).Hash){throw 'Installed executable identity mismatch'}
  }else{
   if($proof.portableOuter -ne $portable -or $proof.portableSha256 -ne (Get-FileHash $portable -Algorithm SHA256).Hash){throw 'Portable outer identity mismatch'}
   if(!@($tree|Where-Object { $_.ProcessId -eq $proof.pid -and $_.ExecutablePath -eq $proof.exe }).Count){throw 'Portable child process witness missing'}
  }
  if($phase -eq 'initial'){
   $script:identityByKind[$kind]=$proof.identity
   $result=Get-Content (Join-Path $dst 'results.json') -Raw|ConvertFrom-Json
   if($result.status -ne 'PASS' -or $result.checks.Count -ne 12 -or @($result.checks|Where-Object status -ne 'PASS').Count){throw 'IPC mismatch'}
   node scripts/task18/verify-snapshot.cjs (Join-Path $dst 'before.sqlite') 1 0 | Set-Content (Join-Path $dst 'independent-before.json')
   if($LASTEXITCODE){throw 'Before snapshot invalid'}
  }else{
   $result=Get-Content (Join-Path $dst 'restart.json') -Raw|ConvertFrom-Json
   if($result.status -ne 'PASS' -or $result.kind -ne $kind -or $result.version -ne $expectedVersion){throw 'Runtime identity mismatch'}
   if($kind -eq 'portable' -and !$result.portableOuter){throw 'Portable launcher identity missing'}
  }
  $schema=if($phase -eq 'upgrade'){2}else{1};$revision=if($phase -eq 'upgrade'){3}else{2}
  node scripts/task18/verify-snapshot.cjs (Join-Path $dst 'after.sqlite') $schema $revision | Set-Content (Join-Path $dst 'independent-after.json')
  if($LASTEXITCODE){throw 'After snapshot invalid'}
 }
 Install $setup 'baseline'
 $installed=Join-Path $install 'KTC Task18 Acceptance.exe'
 if(!(Test-Path -LiteralPath $installed)){throw 'Installed executable missing'}
 $env:KTC_TASK18_RUNTIME_TEST='1'
 foreach($kind in @('portable','setup')){
  $exe=if($kind -eq 'setup'){$installed}else{$portable}
  $env:KTC_TASK18_SESSION=[guid]::NewGuid().ToString('N')
  $root=Join-Path ([IO.Path]::GetTempPath()) ('ktc-task18-package-'+$kind+'-'+$env:KTC_TASK18_SESSION)
  Launch $exe $kind 'initial' '1.9.26'
  Launch $exe $kind 'restart' '1.9.26'
  if($kind -eq 'setup'){
   node scripts/task18/profile-recovery.cjs backup $kind $env:KTC_TASK18_SESSION|Set-Content (Join-Path $evidence 'backup-audit.json')
   if($LASTEXITCODE){throw 'Backup failed'}
   Install $upgrade 'upgrade'
   Launch $installed $kind 'failed-upgrade' '1.9.27' $true
   node scripts/task18/verify-snapshot.cjs (Join-Path $root 'disposable.sqlite') 1 2|Set-Content (Join-Path $evidence 'failed-upgrade-audit.json')
   if($LASTEXITCODE){throw 'Failed migration corrupted baseline'}
   Launch $installed $kind 'upgrade' '1.9.27'
   Copy-Item (Join-Path $evidence 'setup-upgrade/independent-after.json') (Join-Path $evidence 'upgrade-audit.json')
   node scripts/task18/profile-recovery.cjs restore $kind $env:KTC_TASK18_SESSION|Set-Content (Join-Path $evidence 'rollback-audit.json')
   if($LASTEXITCODE){throw 'Restore failed'}
   Install $setup 'rollback'
   Launch $installed $kind 'rollback' '1.9.26'
  }
 }
 @{status='PASS';scope='synthetic packaged runtime only';source=$env:GITHUB_SHA}|ConvertTo-Json|Set-Content (Join-Path $evidence 'results.json')
} finally {
 Set-Content package.json $original -Encoding utf8
 Stop-Transcript
 Get-ChildItem $evidence -File -Recurse|Where-Object Name -ne 'checksums.sha256'|ForEach-Object { "$( (Get-FileHash $_.FullName -Algorithm SHA256).Hash )  $($_.FullName.Substring($evidence.Length+1))" }|Set-Content (Join-Path $evidence 'checksums.sha256')
}
