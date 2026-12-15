$ErrorActionPreference='Stop'
$evidence=Join-Path (Get-Location) 'task18-packaged-evidence'
New-Item -ItemType Directory -Path $evidence -ErrorAction Stop | Out-Null
Start-Transcript -Path (Join-Path $evidence 'preflight.log')
try {
 if ($env:KTC_TASK18_BUDGET_VERIFIED -ne '1') { throw 'BLOCK_BUDGET: owner verified zero incremental CI/artifact charges required' }
 $env:CSC_IDENTITY_AUTO_DISCOVERY='false'
 node node_modules/electron/install.js
 if($LASTEXITCODE){throw 'Electron installation failed'}
 $electron=node -p "require('electron')"
 if($LASTEXITCODE -or !(Test-Path -LiteralPath $electron)){throw 'Electron binary missing'}
 & npx --no-install electron-builder --config electron-builder.task18.json --win nsis portable --x64 --publish never 2>&1 | Tee-Object (Join-Path $evidence 'build.log')
 if($LASTEXITCODE){throw 'Build failed'}
 $setup=(Resolve-Path 'release-task18/KTC-Task18-Setup.exe').Path
 $portable=(Resolve-Path 'release-task18/KTC-Task18-Portable.exe').Path
 $manifest=@()
 foreach($exe in @($setup,$portable)){
  $item=Get-Item -LiteralPath $exe
  if($item.Length -lt 1000000){throw 'Invalid EXE'}
  $manifest+=@{name=$item.Name;size=$item.Length;sha256=(Get-FileHash $exe -Algorithm SHA256).Hash;signature=(Get-AuthenticodeSignature $exe).Status.ToString()}
 }
 @{sha=$env:GITHUB_SHA;version=(Get-Content package.json -Raw|ConvertFrom-Json).version;electron='45.6.0';arch='x64';profile='acceptance';files=$manifest}|ConvertTo-Json -Depth 5|Set-Content (Join-Path $evidence 'build-manifest.json')
 $install=Join-Path $env:RUNNER_TEMP ('ktc-task18-install-'+[guid]::NewGuid().ToString('N'))
 $proc=Start-Process -FilePath $setup -ArgumentList @('/S',"/D=$install") -PassThru -Wait
 if($proc.ExitCode -ne 0){throw "Setup exit $($proc.ExitCode)"}
 $installed=Join-Path $install 'KTC Task18 Acceptance.exe'
 if(!(Test-Path -LiteralPath $installed)){throw 'Installed executable missing'}
 $env:KTC_TASK18_RUNTIME_TEST='1'
 foreach($kind in @('setup','portable')){
  $exe=if($kind -eq 'setup'){$installed}else{$portable}
  $env:KTC_TASK18_SESSION=[guid]::NewGuid().ToString('N')
  $root=Join-Path ([IO.Path]::GetTempPath()) ('ktc-task18-package-'+$kind+'-'+$env:KTC_TASK18_SESSION)
  foreach($phase in @('initial','restart')){
   $p=Start-Process -FilePath $exe -PassThru -RedirectStandardOutput (Join-Path $evidence "$kind-$phase.stdout.log") -RedirectStandardError (Join-Path $evidence "$kind-$phase.stderr.log")
   if(!$p.WaitForExit(360000)){Stop-Process -Id $p.Id -Force;throw 'Runtime timeout'}
   if($p.ExitCode -ne 0){throw "Runtime exit $($p.ExitCode)"}
   $src=Join-Path $root "evidence-$phase"
   $dst=Join-Path $evidence "$kind-$phase"
   Copy-Item -LiteralPath $src -Destination $dst -Recurse
   if($phase -eq 'initial'){
    $result=Get-Content (Join-Path $dst 'results.json') -Raw|ConvertFrom-Json
    if($result.status -ne 'PASS' -or $result.checks.Count -ne 12){throw 'IPC checkpoint mismatch'}
   }else{
    $result=Get-Content (Join-Path $dst 'restart.json') -Raw|ConvertFrom-Json
    if($result.status -ne 'PASS' -or $result.kind -ne $kind){throw 'Restart mismatch'}
   }
  }
 }
 Get-ChildItem $evidence -File -Recurse|ForEach-Object { "$( (Get-FileHash $_.FullName -Algorithm SHA256).Hash )  $($_.FullName.Substring($evidence.Length+1))" }|Set-Content (Join-Path $evidence 'checksums.sha256')
} finally {Stop-Transcript}
