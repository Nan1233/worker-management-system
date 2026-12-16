# Execute a reviewed scriptblock; never echo raw streams or exception details.
function Invoke-D6Private {
    param([string]$Code,[scriptblock]$Action,[string]$PrepareDiagnostic)
    if($Code -cnotmatch '^[A-Z0-9_]+$'){throw 'D6_INVALID_CODE'}
    $file=Join-Path $env:RUNNER_TEMP ("d6-"+$Code+"-"+[guid]::NewGuid().ToString("N")+".log")
    try {
        $ErrorActionPreference='Stop'
        $PSNativeCommandUseErrorActionPreference=$true
        $LASTEXITCODE=0
        & $Action *> $file
        if($LASTEXITCODE -ne 0){throw 'D6_NATIVE_FAILURE'}
        Write-Host "D6_STEP $Code PASS"
    } catch {
        $_ | Out-File -LiteralPath $file -Append
        if($Code -ceq 'STEP_9_PREPARE' -and $PrepareDiagnostic -and (Test-Path -LiteralPath $PrepareDiagnostic -PathType Leaf)){
            $safe = [IO.File]::ReadAllText($PrepareDiagnostic)
            if($safe -cmatch '\AD6_PREPARE_(INPUT|PATH|CUSTODY|DISCOVERY|GENERATOR|PROJECTION|SCHEMA|REBIND|STAGING)_(NPM_LOCK|NPM_ALIAS|NPM_NAME|NPM_VERSION|COMPONENT_CONFLICT|DUPLICATE_ID|OWNERSHIP|RUNTIME|PIN|LIMIT|PATH|SCHEMA|CUSTODY|ARCHIVE|VALUE|IO|KEY|TYPE|MEMORY|OTHER)\z'){
                Write-Host $safe
            }
        }
        throw "D6_STEP $Code FAIL"
    }
}
