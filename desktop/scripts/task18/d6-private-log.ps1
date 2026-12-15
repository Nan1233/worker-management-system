# Execute a reviewed scriptblock; never echo raw streams or exception details.
function Invoke-D6Private {
    param([string]$Code,[scriptblock]$Action)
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
        throw "D6_STEP $Code FAIL"
    }
}
