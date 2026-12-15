$ErrorActionPreference='Stop'
$evidence=Join-Path (Get-Location) 'task18-packaged-evidence'
New-Item -ItemType Directory -Path $evidence -ErrorAction Stop | Out-Null
Start-Transcript -Path (Join-Path $evidence 'preflight.log')
$original=Get-Content package.json -Raw
try {
 if ($env:KTC_TASK18_BUDGET_VERIFIED -ne '1') { throw 'BLOCK_BUDGET' }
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
  $args=@('--no-install','electron-builder','--config','electron-builder.task18.json','--win')+$targets.Split(',')+@('--x64','--publish','never',"--config.directories.output=$out","--config.extraMetadata.ktcTask18Schema=$schema")
  & npx @args 2>&1|Tee-Object (Join-Path $evidence "build-$version.log")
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
  if(!$p.WaitForExit(360000)){Stop-Process -Id $p.Id -Force;throw 'Runtime timeout'}
  if($expectFailure){
   if($p.ExitCode -eq 0){throw 'Expected migration failure was not observed'}
   if(!(Select-String -Path (Join-Path $evidence "$kind-$phase.stderr.log") -Pattern 'TASK18_EXPECTED_MIGRATION_FAILURE' -Quiet)){throw 'Wrong failure'}
   return
  }
  if($p.ExitCode -ne 0){throw "Runtime exit $($p.ExitCode)"}
  $src=Join-Path $root "evidence-$phase";$dst=Join-Path $evidence "$kind-$phase"
  Copy-Item -LiteralPath $src -Destination $dst -Recurse
  if($phase -eq 'initial'){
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
