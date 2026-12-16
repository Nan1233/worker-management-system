#requires -Version 7.4
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'internal-environment.ps1')
$key='KTC_TASK18_TEST_'+[guid]::NewGuid().ToString('N')
$newKey=$key+'_NEW'
$oldPath=$env:PATH
$oldLocation=(Get-Location).Path
$oldNative=[Environment]::CurrentDirectory
try {
    [Environment]::SetEnvironmentVariable($key,'original','Process')
    foreach($mode in @('success','early-return','initialization-failure','build-failure')){
        $caught=$false
        try {
            Invoke-Task18IsolatedEnvironment {
                [Environment]::SetEnvironmentVariable($key,'changed','Process')
                [Environment]::SetEnvironmentVariable($newKey,'temporary','Process')
                if($mode -eq 'initialization-failure'){throw 'synthetic failure'}
                $env:PATH='temporary'
                Set-Location -LiteralPath $PSScriptRoot
                [Environment]::CurrentDirectory=$PSScriptRoot
                if($mode -eq 'early-return'){return}
                if($mode -eq 'build-failure'){throw 'synthetic failure'}
            }
        } catch {
            if($mode -notlike '*failure' -or $_.Exception.Message -ne 'synthetic failure'){throw}
            $caught=$true
        }
        if($caught -ne ($mode -like '*failure')){throw 'Failure propagation mismatch'}
        if([Environment]::GetEnvironmentVariable($key,'Process') -cne 'original'){throw 'Existing variable not restored'}
        if($null -ne [Environment]::GetEnvironmentVariable($newKey,'Process')){throw 'New variable leaked'}
        if($env:PATH -cne $oldPath -or (Get-Location).Path -cne $oldLocation -or [Environment]::CurrentDirectory -cne $oldNative){throw 'PATH or location leaked'}
    }
    $tokens=$null;$errors=$null
    $ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'internal-acceptance.ps1'),[ref]$tokens,[ref]$errors)
    if($errors.Count){throw ($errors|Out-String)}
    if(!$ast.Find({param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Invoke-Task18IsolatedEnvironment'},$true)){throw 'Isolation wrapper not integrated'}
    Write-Host 'TASK18_INTERNAL_ENVIRONMENT_PASS'
} finally {
    [Environment]::SetEnvironmentVariable($key,$null,'Process')
    [Environment]::SetEnvironmentVariable($newKey,$null,'Process')
    $env:PATH=$oldPath
    Set-Location -LiteralPath $oldLocation
    [Environment]::CurrentDirectory=$oldNative
}
