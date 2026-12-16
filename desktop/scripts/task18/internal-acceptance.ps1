#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Authorization,[switch]$PreflightOnly)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
function Require($ok,$message){if(!$ok){throw $message}}
function GitValue([string[]]$ArgsList){$v=& git -C $repo @ArgsList;if($LASTEXITCODE){throw 'Git identity unavailable'};return ($v -join "").Trim()}
# Approval is supplied by the authorized owner outside the checkout, never generated here.
$approvalPath=(Resolve-Path -LiteralPath $Authorization).Path
Require (!$approvalPath.StartsWith($repo+'\',[StringComparison]::OrdinalIgnoreCase)) 'Approval must be external to source'
$a=Get-Content -LiteralPath $approvalPath -Raw|ConvertFrom-Json
Require ($a.status -ceq 'APPROVED' -and $a.scope -ceq 'INTERNAL_WINDOWS_ONLY' -and $a.internal_processing_authorized -is [bool] -and $a.internal_processing_authorized -and $a.local_retention_authorized -is [bool] -and $a.local_retention_authorized -and $a.zero_cost_verified -is [bool] -and $a.zero_cost_verified -and $a.isolated_windows_authorized -is [bool] -and $a.isolated_windows_authorized -and $a.review_evidence) 'BLOCK_INTERNAL_AUTHORIZATION'
Require ($a.source -ceq (GitValue @('rev-parse','HEAD')) -and $a.desktop_tree -ceq (GitValue @('rev-parse','HEAD:desktop')) -and $a.workflow_blob -ceq (GitValue @('rev-parse','HEAD:.github/workflows/task18-dedicated-delivery.yml'))) 'BLOCK_SOURCE_IDENTITY'
Require (!(GitValue @('status','--porcelain','--untracked-files=all'))) 'BLOCK_DIRTY_CHECKOUT'
Require ($IsWindows -and [Environment]::Is64BitOperatingSystem -and [Environment]::UserInteractive) 'Dedicated interactive Windows x64 required'
# Do not accept a normal production workstation as an isolated build environment.
Require ($a.windows_computer -ceq $env:COMPUTERNAME -and $a.windows_user -ceq [Environment]::UserName) 'BLOCK_MACHINE_IDENTITY'
foreach($key in @('TIDB_DATABASE_URL','TIDB_URL','DATABASE_URL','DB_URL','DB_HOST','DB_NAME','GH_TOKEN','GITHUB_TOKEN','CSC_LINK','WIN_CSC_LINK','NPM_TOKEN','NODE_AUTH_TOKEN','KTC_CLOUDFLARE_WORKER')){
 Require (![Environment]::GetEnvironmentVariable($key,'Process')) "BLOCK_AMBIENT_CONFIGURATION: $key"
}
Require ((Get-Command node.exe -ErrorAction Stop) -and (Get-Command python.exe -ErrorAction Stop) -and (Get-Command npm.cmd -ErrorAction Stop)) 'Approved build runtime missing'
Require ((& node -p "process.versions.node.split('.')[0]") -eq '22') 'Node 22 required'
Require ((& python -c "import sys;print(str(sys.version_info.major)+'.'+str(sys.version_info.minor))") -eq '3.12') 'Python 3.12 required'
Require (Test-Path "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe") 'Framework compiler required'
Require (Test-Path "$env:ProgramFiles/7-Zip/7z.exe") 'Approved bootstrap 7-Zip required'
if($PreflightOnly){Write-Host 'INTERNAL_PREFLIGHT_PASS (no build)';return}
. (Join-Path $PSScriptRoot 'internal-environment.ps1')
Invoke-Task18IsolatedEnvironment {
$session=Join-Path ([IO.Path]::GetTempPath()) ('KTC-Task18-internal-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $session|Out-Null
$checkout=Join-Path $session 'source'
$env:RUNNER_TEMP=Join-Path $session 'run'
New-Item -ItemType Directory -Path $env:RUNNER_TEMP|Out-Null
$env:GITHUB_SHA=$a.source
$env:GITHUB_RUN_ID=[string]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
$env:KTC_TASK18_BUDGET_VERIFIED='1'
$env:KTC_TASK18_ARTIFACTS='0'
$env:KTC_TASK18_DELIVERY_BUILD='1'
$env:KTC_TASK18_D6_TECHNICAL='true'
$env:CSC_IDENTITY_AUTO_DISCOVERY='false'
$env:PYTHONNOUSERSITE='1'
$env:PIP_DISABLE_PIP_VERSION_CHECK='1'
$env:npm_config_cache=Join-Path $session 'npm-cache'
$env:ELECTRON_CACHE=Join-Path $session 'electron-cache'
$env:ELECTRON_BUILDER_CACHE=Join-Path $session 'builder-cache'
$env:TEMP=$env:RUNNER_TEMP;$env:TMP=$env:RUNNER_TEMP
# Copy only tracked source from the approved commit; never copy .env, credentials or working data.
& git -C $repo clone --local --no-hardlinks --no-checkout -- $repo $checkout
& git -C $checkout checkout --detach $a.source
& git -C $checkout remote remove origin
$env:GITHUB_WORKSPACE=$checkout
Push-Location $checkout
try {
 . (Join-Path $checkout 'desktop/scripts/task18/d6-private-log.ps1')
 python -m pip install --target "$session/python-deps" jsonschema==4.23.0 attrs==24.2.0 referencing==0.35.1 rpds-py==0.20.1 jsonschema-specifications==2024.10.1
 $env:PYTHONPATH="$session/python-deps"
 python desktop/scripts/task18/validate-cyclonedx.py "$env:RUNNER_TEMP/d6-cdx"
 $env:TASK18_SCHEMA_DIR="$env:RUNNER_TEMP/d6-cdx"
 Push-Location desktop
 try{npm ci --no-audit --no-fund}finally{Pop-Location}
 # Reuse the dedicated workflow's exact build and technical-verification scripts.
 Write-Host 'Step 1: Require pinned 7-Zip and corresponding source'
 
$ErrorActionPreference='Stop'
if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){
  . (Join-Path $env:GITHUB_WORKSPACE 'desktop/scripts/task18/d6-private-log.ps1')
  Invoke-D6Private -Code 'STEP_3' -Action {
    $ErrorActionPreference='Stop'
    python desktop/scripts/task18/pinned-sevenzip.py prepare "$env:RUNNER_TEMP/ktc-sevenzip" "$env:ProgramFiles/7-Zip"
    if($LASTEXITCODE){throw 'Pinned dependency gate failed'}
  }
}else{
  $ErrorActionPreference='Stop'
  python desktop/scripts/task18/pinned-sevenzip.py prepare "$env:RUNNER_TEMP/ktc-sevenzip" "$env:ProgramFiles/7-Zip"
  if($LASTEXITCODE){throw 'Pinned dependency gate failed'}
}

 Write-Host 'Step 2: Preflight nine fixture contracts before package build'
 Push-Location desktop
 try {
$ErrorActionPreference='Stop'
if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){
  . (Join-Path $env:GITHUB_WORKSPACE 'desktop/scripts/task18/d6-private-log.ps1')
  Invoke-D6Private -Code 'STEP_5' -Action {
    $ErrorActionPreference='Stop'
    $fixtures=Join-Path $env:RUNNER_TEMP 'ktc-reviewed-fixtures'
    if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){node scripts/task18/generate.cjs $fixtures *> "$env:RUNNER_TEMP/d6-fixture-generation-private.log"}else{node scripts/task18/generate.cjs $fixtures}
    if($LASTEXITCODE){throw 'Fixture generation failed'}
    if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){node scripts/task18/verify-fixtures.cjs $fixtures *> "$env:RUNNER_TEMP/d6-fixture-verification-private.log"}else{node scripts/task18/verify-fixtures.cjs $fixtures}
    if($LASTEXITCODE){throw 'Fixture contract failed'}
    Get-FileHash scripts/task18/generate.cjs,scripts/task18/verify-fixtures.cjs -Algorithm SHA256 | Format-List
  }
}else{
  $ErrorActionPreference='Stop'
  $fixtures=Join-Path $env:RUNNER_TEMP 'ktc-reviewed-fixtures'
  if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){node scripts/task18/generate.cjs $fixtures *> "$env:RUNNER_TEMP/d6-fixture-generation-private.log"}else{node scripts/task18/generate.cjs $fixtures}
  if($LASTEXITCODE){throw 'Fixture generation failed'}
  if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){node scripts/task18/verify-fixtures.cjs $fixtures *> "$env:RUNNER_TEMP/d6-fixture-verification-private.log"}else{node scripts/task18/verify-fixtures.cjs $fixtures}
  if($LASTEXITCODE){throw 'Fixture contract failed'}
  Get-FileHash scripts/task18/generate.cjs,scripts/task18/verify-fixtures.cjs -Algorithm SHA256 | Format-List
}
 }finally{Pop-Location}
 Write-Host 'Step 3: Build fresh dedicated packages and required same-binary runtime evidence'
 Push-Location desktop
 try {
$ErrorActionPreference='Stop'
if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){
  . (Join-Path $env:GITHUB_WORKSPACE 'desktop/scripts/task18/d6-private-log.ps1')
  Invoke-D6Private -Code 'STEP_6' -Action {
    if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){
      try { ./scripts/task18/packaged-acceptance.ps1 *> "$env:RUNNER_TEMP/d6-packaged-private.log" }
      catch { throw 'D6 packaged acceptance failed; detailed diagnostics not exposed in public logs' }
      if($LASTEXITCODE){throw 'D6 packaged acceptance failed'}
    }else{ ./scripts/task18/packaged-acceptance.ps1 }
  }
}else{
  if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){
    try { ./scripts/task18/packaged-acceptance.ps1 *> "$env:RUNNER_TEMP/d6-packaged-private.log" }
    catch { throw 'D6 packaged acceptance failed; detailed diagnostics not exposed in public logs' }
    if($LASTEXITCODE){throw 'D6 packaged acceptance failed'}
  }else{ ./scripts/task18/packaged-acceptance.ps1 }
}
 }finally{Pop-Location}
 Write-Host 'Step 4: Assemble and verify real delivery'
 
$ErrorActionPreference='Stop'
if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){
  . (Join-Path $env:GITHUB_WORKSPACE 'desktop/scripts/task18/d6-private-log.ps1')
  Invoke-D6Private -Code 'STEP_7' -Action {
    $ErrorActionPreference='Stop'
    $env:PATH=(Join-Path $env:RUNNER_TEMP 'ktc-sevenzip/official')+';'+$env:PATH
    & (Join-Path $env:RUNNER_TEMP 'ktc-sevenzip/official/7z.exe') i
    if($LASTEXITCODE){throw '7-Zip version probe failed'}
    $bundle=Join-Path $env:RUNNER_TEMP 'ktc-dedicated'
    if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){python desktop/scripts/task18/assemble-delivery.py desktop $bundle *> "$env:RUNNER_TEMP/d6-assembly-private.log"}else{python desktop/scripts/task18/assemble-delivery.py desktop $bundle}
    if($LASTEXITCODE){throw 'Assembly failed'}
    if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){python desktop/scripts/task18/verify-delivery.py $bundle "$bundle/delivery-manifest.json" > "$bundle/delivery-audit.json" 2> "$env:RUNNER_TEMP/d6-delivery-private.log"}else{python desktop/scripts/task18/verify-delivery.py $bundle "$bundle/delivery-manifest.json" | Tee-Object "$bundle/delivery-audit.json"}
    if($LASTEXITCODE){throw 'Actual delivery verifier failed'}
  }
}else{
  $ErrorActionPreference='Stop'
  $env:PATH=(Join-Path $env:RUNNER_TEMP 'ktc-sevenzip/official')+';'+$env:PATH
  & (Join-Path $env:RUNNER_TEMP 'ktc-sevenzip/official/7z.exe') i
  if($LASTEXITCODE){throw '7-Zip version probe failed'}
  $bundle=Join-Path $env:RUNNER_TEMP 'ktc-dedicated'
  if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){python desktop/scripts/task18/assemble-delivery.py desktop $bundle *> "$env:RUNNER_TEMP/d6-assembly-private.log"}else{python desktop/scripts/task18/assemble-delivery.py desktop $bundle}
  if($LASTEXITCODE){throw 'Assembly failed'}
  if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){python desktop/scripts/task18/verify-delivery.py $bundle "$bundle/delivery-manifest.json" > "$bundle/delivery-audit.json" 2> "$env:RUNNER_TEMP/d6-delivery-private.log"}else{python desktop/scripts/task18/verify-delivery.py $bundle "$bundle/delivery-manifest.json" | Tee-Object "$bundle/delivery-audit.json"}
  if($LASTEXITCODE){throw 'Actual delivery verifier failed'}
}

 Write-Host 'Step 5: Build Vietnamese GUI with same-run manifest'
 
$ErrorActionPreference='Stop'
if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){
  . (Join-Path $env:GITHUB_WORKSPACE 'desktop/scripts/task18/d6-private-log.ps1')
  Invoke-D6Private -Code 'STEP_8' -Action {
    $ErrorActionPreference='Stop'
    $root=Join-Path $env:RUNNER_TEMP 'ktc-gui'
    $payload=Join-Path $root 'payload'
    New-Item -ItemType Directory -Path "$payload/runtime" -Force | Out-Null
    Copy-Item "$env:RUNNER_TEMP/ktc-reviewed-fixtures" "$payload/fixtures" -Recurse
    Copy-Item desktop/scripts/task18/verify-delivery.py,desktop/scripts/task18/verify-pe-layers.py,desktop/scripts/task18/verify-snapshot.cjs,desktop/scripts/task18/verify-office2016.ps1,desktop/scripts/task18/trusted-manifests.sha256,desktop/scripts/task18/candidate_custody.py $payload
    $nodePath=(Get-Command node.exe).Source
    Copy-Item $nodePath "$payload/runtime/node.exe"
    Copy-Item (Join-Path (Split-Path $nodePath) "LICENSE") "$payload/runtime/Node-LICENSE.txt"
    $pythonRoot=Split-Path (Get-Command python.exe).Source
    Copy-Item "$pythonRoot/python.exe","$pythonRoot/python3.dll","$pythonRoot/python312.dll","$pythonRoot/Lib","$pythonRoot/DLLs" "$payload/runtime" -Recurse
    Copy-Item "$pythonRoot/LICENSE.txt" "$payload/runtime/Python-LICENSE.txt"
    Get-ChildItem "$pythonRoot/*.dll" | Copy-Item -Destination "$payload/runtime" -Force
    Remove-Item "$payload/runtime/Lib/site-packages" -Recurse -Force -ErrorAction SilentlyContinue
    $seven=Join-Path $env:RUNNER_TEMP 'ktc-sevenzip/official'
    foreach($name in @('7z.exe','7z.dll','License.txt')) {
      $file=Join-Path $seven $name
      if(!(Test-Path -LiteralPath $file)){throw "Missing 7-Zip component: $name"}
      Copy-Item -LiteralPath $file -Destination "$payload/runtime"
    }
    Get-FileHash "$payload/runtime/7z.exe","$payload/runtime/7z.dll","$payload/runtime/License.txt" -Algorithm SHA256 | Format-List
    $bundle=Join-Path $env:RUNNER_TEMP 'ktc-dedicated'
    Copy-Item "$payload/fixtures" "$bundle/fixtures" -Recurse
    Remove-Item "$payload/fixtures" -Recurse -Force
    # Recheck exact copied fixture bytes and independent contract before pinning.
    Push-Location desktop
    try {
    if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){node scripts/task18/verify-fixtures.cjs "$bundle/fixtures" > "$bundle/fixture-contract-audit.txt" 2> "$env:RUNNER_TEMP/d6-fixtures-private.log"}else{node scripts/task18/verify-fixtures.cjs "$bundle/fixtures" | Tee-Object "$bundle/fixture-contract-audit.txt"}
    if($LASTEXITCODE){throw 'Copied fixture contract failed'}
    } finally { Pop-Location }
    # Bind both exact same-run manifests independently of the delivered folder.
    $deliveryHash=(Get-FileHash "$bundle/delivery-manifest.json" -Algorithm SHA256).Hash.ToLowerInvariant()
    $fixtureHash=(Get-FileHash "$bundle/fixtures/manifest.json" -Algorithm SHA256).Hash.ToLowerInvariant()
    @("# source=$env:GITHUB_SHA run=$env:GITHUB_RUN_ID","$deliveryHash $fixtureHash") | Set-Content "$payload/trusted-manifests.sha256" -Encoding ascii
    if($env:KTC_TASK18_D6_TECHNICAL -ne 'true'){Get-Content "$payload/trusted-manifests.sha256"}
    Compress-Archive -Path "$payload/*" -DestinationPath "$root/payload.zip"
    $csc="$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    $source=(Resolve-Path -LiteralPath 'desktop/scripts/task18/AcceptanceGui.cs').Path
    & $csc /nologo /target:winexe /codepage:65001 /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll "/resource:$root/payload.zip,payload.zip" "/out:$root/KTC-Task18-Acceptance.exe" "$source"
    if ($LASTEXITCODE) { throw 'compile failed' }
    $proc=Start-Process "$root/KTC-Task18-Acceptance.exe" -ArgumentList "--self-test `"$root/self-test.txt`"" -Wait -PassThru
    if ($proc.ExitCode -ne 0) { throw "EXE self-test failed: $($proc.ExitCode)" }
    if($env:KTC_TASK18_D6_TECHNICAL -ne 'true'){Get-Content "$root/self-test.txt"}
    $probe=Start-Process "$root/KTC-Task18-Acceptance.exe" -ArgumentList "--verify-provenance `"$bundle`" `"$root/provenance.txt`"" -Wait -PassThru
    if($probe.ExitCode -ne 0){throw 'Same-run manifest provenance probe failed'}
    if($env:KTC_TASK18_D6_TECHNICAL -ne 'true'){Get-Content "$root/provenance.txt"}
    Get-FileHash "$root/KTC-Task18-Acceptance.exe",desktop/scripts/task18/AcceptanceGui.cs -Algorithm SHA256 | Format-List
    Get-Item "$root/KTC-Task18-Acceptance.exe" | Select-Object Length
    $bundle=Join-Path $env:RUNNER_TEMP 'ktc-dedicated'
    Copy-Item "$root/KTC-Task18-Acceptance.exe","$root/self-test.txt","$root/provenance.txt" $bundle
    New-Item -ItemType Directory "$bundle/licenses" | Out-Null
    Copy-Item "$payload/runtime/License.txt","$payload/runtime/Node-LICENSE.txt","$payload/runtime/Python-LICENSE.txt" "$bundle/licenses"
    python desktop/scripts/task18/pinned-sevenzip.py stage "$env:RUNNER_TEMP/ktc-sevenzip" "$bundle/licenses/7-Zip"
    if($LASTEXITCODE){throw 'Pinned source and license staging failed'}
    Get-ChildItem $bundle -Recurse -File | ForEach-Object { "$( (Get-FileHash $_.FullName -Algorithm SHA256).Hash )  $($_.FullName.Substring($bundle.Length+1).Replace('\','/'))" } | Set-Content "$bundle/checksums.sha256"
    if($env:KTC_TASK18_D6_TECHNICAL -ne 'true'){Get-Content "$bundle/checksums.sha256"}
    Write-Host 'Dedicated build completed; technical push is logs-only, distribution requires recorded approval and exact-byte review'
  }
}else{
  $ErrorActionPreference='Stop'
  $root=Join-Path $env:RUNNER_TEMP 'ktc-gui'
  $payload=Join-Path $root 'payload'
  New-Item -ItemType Directory -Path "$payload/runtime" -Force | Out-Null
  Copy-Item "$env:RUNNER_TEMP/ktc-reviewed-fixtures" "$payload/fixtures" -Recurse
  Copy-Item desktop/scripts/task18/verify-delivery.py,desktop/scripts/task18/verify-pe-layers.py,desktop/scripts/task18/verify-snapshot.cjs,desktop/scripts/task18/verify-office2016.ps1,desktop/scripts/task18/trusted-manifests.sha256,desktop/scripts/task18/candidate_custody.py $payload
  $nodePath=(Get-Command node.exe).Source
  Copy-Item $nodePath "$payload/runtime/node.exe"
  Copy-Item (Join-Path (Split-Path $nodePath) "LICENSE") "$payload/runtime/Node-LICENSE.txt"
  $pythonRoot=Split-Path (Get-Command python.exe).Source
  Copy-Item "$pythonRoot/python.exe","$pythonRoot/python3.dll","$pythonRoot/python312.dll","$pythonRoot/Lib","$pythonRoot/DLLs" "$payload/runtime" -Recurse
  Copy-Item "$pythonRoot/LICENSE.txt" "$payload/runtime/Python-LICENSE.txt"
  Get-ChildItem "$pythonRoot/*.dll" | Copy-Item -Destination "$payload/runtime" -Force
  Remove-Item "$payload/runtime/Lib/site-packages" -Recurse -Force -ErrorAction SilentlyContinue
  $seven=Join-Path $env:RUNNER_TEMP 'ktc-sevenzip/official'
  foreach($name in @('7z.exe','7z.dll','License.txt')) {
    $file=Join-Path $seven $name
    if(!(Test-Path -LiteralPath $file)){throw "Missing 7-Zip component: $name"}
    Copy-Item -LiteralPath $file -Destination "$payload/runtime"
  }
  Get-FileHash "$payload/runtime/7z.exe","$payload/runtime/7z.dll","$payload/runtime/License.txt" -Algorithm SHA256 | Format-List
  $bundle=Join-Path $env:RUNNER_TEMP 'ktc-dedicated'
  Copy-Item "$payload/fixtures" "$bundle/fixtures" -Recurse
  Remove-Item "$payload/fixtures" -Recurse -Force
  # Recheck exact copied fixture bytes and independent contract before pinning.
  Push-Location desktop
  try {
  if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){node scripts/task18/verify-fixtures.cjs "$bundle/fixtures" > "$bundle/fixture-contract-audit.txt" 2> "$env:RUNNER_TEMP/d6-fixtures-private.log"}else{node scripts/task18/verify-fixtures.cjs "$bundle/fixtures" | Tee-Object "$bundle/fixture-contract-audit.txt"}
  if($LASTEXITCODE){throw 'Copied fixture contract failed'}
  } finally { Pop-Location }
  # Bind both exact same-run manifests independently of the delivered folder.
  $deliveryHash=(Get-FileHash "$bundle/delivery-manifest.json" -Algorithm SHA256).Hash.ToLowerInvariant()
  $fixtureHash=(Get-FileHash "$bundle/fixtures/manifest.json" -Algorithm SHA256).Hash.ToLowerInvariant()
  @("# source=$env:GITHUB_SHA run=$env:GITHUB_RUN_ID","$deliveryHash $fixtureHash") | Set-Content "$payload/trusted-manifests.sha256" -Encoding ascii
  if($env:KTC_TASK18_D6_TECHNICAL -ne 'true'){Get-Content "$payload/trusted-manifests.sha256"}
  Compress-Archive -Path "$payload/*" -DestinationPath "$root/payload.zip"
  $csc="$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
  $source=(Resolve-Path -LiteralPath 'desktop/scripts/task18/AcceptanceGui.cs').Path
  & $csc /nologo /target:winexe /codepage:65001 /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll "/resource:$root/payload.zip,payload.zip" "/out:$root/KTC-Task18-Acceptance.exe" "$source"
  if ($LASTEXITCODE) { throw 'compile failed' }
  $proc=Start-Process "$root/KTC-Task18-Acceptance.exe" -ArgumentList "--self-test `"$root/self-test.txt`"" -Wait -PassThru
  if ($proc.ExitCode -ne 0) { throw "EXE self-test failed: $($proc.ExitCode)" }
  if($env:KTC_TASK18_D6_TECHNICAL -ne 'true'){Get-Content "$root/self-test.txt"}
  $probe=Start-Process "$root/KTC-Task18-Acceptance.exe" -ArgumentList "--verify-provenance `"$bundle`" `"$root/provenance.txt`"" -Wait -PassThru
  if($probe.ExitCode -ne 0){throw 'Same-run manifest provenance probe failed'}
  if($env:KTC_TASK18_D6_TECHNICAL -ne 'true'){Get-Content "$root/provenance.txt"}
  Get-FileHash "$root/KTC-Task18-Acceptance.exe",desktop/scripts/task18/AcceptanceGui.cs -Algorithm SHA256 | Format-List
  Get-Item "$root/KTC-Task18-Acceptance.exe" | Select-Object Length
  $bundle=Join-Path $env:RUNNER_TEMP 'ktc-dedicated'
  Copy-Item "$root/KTC-Task18-Acceptance.exe","$root/self-test.txt","$root/provenance.txt" $bundle
  New-Item -ItemType Directory "$bundle/licenses" | Out-Null
  Copy-Item "$payload/runtime/License.txt","$payload/runtime/Node-LICENSE.txt","$payload/runtime/Python-LICENSE.txt" "$bundle/licenses"
  python desktop/scripts/task18/pinned-sevenzip.py stage "$env:RUNNER_TEMP/ktc-sevenzip" "$bundle/licenses/7-Zip"
  if($LASTEXITCODE){throw 'Pinned source and license staging failed'}
  Get-ChildItem $bundle -Recurse -File | ForEach-Object { "$( (Get-FileHash $_.FullName -Algorithm SHA256).Hash )  $($_.FullName.Substring($bundle.Length+1).Replace('\','/'))" } | Set-Content "$bundle/checksums.sha256"
  if($env:KTC_TASK18_D6_TECHNICAL -ne 'true'){Get-Content "$bundle/checksums.sha256"}
  Write-Host 'Dedicated build completed; technical push is logs-only, distribution requires recorded approval and exact-byte review'
}

 Write-Host 'Step 6: D6 actual same-run package input capture and independent verification'
 
$ErrorActionPreference='Stop'
if($env:KTC_TASK18_D6_TECHNICAL -eq 'true'){
  . (Join-Path $env:GITHUB_WORKSPACE 'desktop/scripts/task18/d6-private-log.ps1')
  Invoke-D6Private -Code 'STEP_9' -Action {
    $ErrorActionPreference='Stop'
    $bundle="$env:RUNNER_TEMP/ktc-dedicated"
    $inputs="$env:RUNNER_TEMP/d6-inputs"
    $stage="$env:RUNNER_TEMP/d6-stage"
    $tool="$env:RUNNER_TEMP/ktc-sevenzip/official/7z.exe"
    $node=(Get-Command node.exe).Source
    $python=(Get-Command python.exe).Source
    python desktop/scripts/task18/d6-collect-inputs.py $bundle desktop "$env:RUNNER_TEMP/ktc-gui" $tool $inputs $env:GITHUB_SHA $env:GITHUB_RUN_ID $node $python 2> "$env:RUNNER_TEMP/d6-capture-private.log"
    if($LASTEXITCODE){throw 'D6 actual capture failed'}
    python desktop/scripts/task18/d6-same-run-review.py prepare $bundle $stage "$env:RUNNER_TEMP/d6-cdx" "$inputs/custody.json" "$inputs/runtime.json" "$inputs/npm-lock.json" --tool $tool 2> "$env:RUNNER_TEMP/d6-prepare-private.log"
    if($LASTEXITCODE){throw 'D6 actual prepare failed'}
    python desktop/scripts/task18/d6-same-run-review.py review $bundle $stage "$env:RUNNER_TEMP/d6-cdx" "$inputs/custody.json" "$inputs/runtime.json" "$inputs/npm-lock.json" --tool $tool 2> "$env:RUNNER_TEMP/d6-review-private.log"
    if($LASTEXITCODE){throw 'D6 actual review failed'}
    python desktop/scripts/task18/d6-negative-verification.py $bundle $stage "$env:RUNNER_TEMP/d6-cdx" "$inputs/custody.json" "$inputs/runtime.json" "$inputs/npm-lock.json" --tool $tool 2> "$env:RUNNER_TEMP/d6-negative-private.log"
    if($LASTEXITCODE){throw 'D6 actual negative verification failed'}
    Write-Host 'D6 same-run technical review only; no retention or distribution approval'
  }
}else{
  $ErrorActionPreference='Stop'
  $bundle="$env:RUNNER_TEMP/ktc-dedicated"
  $inputs="$env:RUNNER_TEMP/d6-inputs"
  $stage="$env:RUNNER_TEMP/d6-stage"
  $tool="$env:RUNNER_TEMP/ktc-sevenzip/official/7z.exe"
  $node=(Get-Command node.exe).Source
  $python=(Get-Command python.exe).Source
  python desktop/scripts/task18/d6-collect-inputs.py $bundle desktop "$env:RUNNER_TEMP/ktc-gui" $tool $inputs $env:GITHUB_SHA $env:GITHUB_RUN_ID $node $python 2> "$env:RUNNER_TEMP/d6-capture-private.log"
  if($LASTEXITCODE){throw 'D6 actual capture failed'}
  python desktop/scripts/task18/d6-same-run-review.py prepare $bundle $stage "$env:RUNNER_TEMP/d6-cdx" "$inputs/custody.json" "$inputs/runtime.json" "$inputs/npm-lock.json" --tool $tool 2> "$env:RUNNER_TEMP/d6-prepare-private.log"
  if($LASTEXITCODE){throw 'D6 actual prepare failed'}
  python desktop/scripts/task18/d6-same-run-review.py review $bundle $stage "$env:RUNNER_TEMP/d6-cdx" "$inputs/custody.json" "$inputs/runtime.json" "$inputs/npm-lock.json" --tool $tool 2> "$env:RUNNER_TEMP/d6-review-private.log"
  if($LASTEXITCODE){throw 'D6 actual review failed'}
  python desktop/scripts/task18/d6-negative-verification.py $bundle $stage "$env:RUNNER_TEMP/d6-cdx" "$inputs/custody.json" "$inputs/runtime.json" "$inputs/npm-lock.json" --tool $tool 2> "$env:RUNNER_TEMP/d6-negative-private.log"
  if($LASTEXITCODE){throw 'D6 actual negative verification failed'}
  Write-Host 'D6 same-run technical review only; no retention or distribution approval'
}

 Write-Host 'Step 7: Assemble detached final technical evidence'
 
. (Join-Path $env:GITHUB_WORKSPACE 'desktop/scripts/task18/d6-private-log.ps1')
Invoke-D6Private -Code FINAL_EVIDENCE -Action {
  python desktop/scripts/task18/final-delivery-evidence.py "$env:RUNNER_TEMP/ktc-dedicated" "$env:RUNNER_TEMP/d6-stage" "$env:RUNNER_TEMP/d6-inputs" "$env:RUNNER_TEMP/d6-cdx" "$env:RUNNER_TEMP/ktc-sevenzip/official/7z.exe" "$env:RUNNER_TEMP/final-evidence"
  if($LASTEXITCODE){throw 'Final evidence failed'}
}

 $bundle=Join-Path $env:RUNNER_TEMP 'ktc-dedicated'
 $final=Join-Path $env:RUNNER_TEMP 'final-evidence'
 Require ((Test-Path "$final/delivery-evidence.json") -and (Test-Path "$bundle/KTC-Task18-Acceptance.exe")) 'Mandatory output missing'
 # Keep technical output in the authorized local workspace for independent review.
 # No automatic launch or distribution until exact-byte legal/package review.
 $receipt=@{status='TECHNICAL_REVIEW_REQUIRED';source=$a.source;run=$env:GITHUB_RUN_ID;bundle=$bundle;evidence=$final;official_acceptance=$false;distribution_approval=$false}
 $receipt|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $session 'receipt.json') -Encoding utf8
 Write-Host "Local review workspace: $session"
}finally{Pop-Location}
}
