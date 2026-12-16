function Invoke-Task18IsolatedEnvironment([scriptblock]$Action) {
    $before = [Environment]::GetEnvironmentVariables('Process')
    $location = Get-Location
    $nativeLocation = [Environment]::CurrentDirectory
    $stack = 'KTC-Task18-'+[guid]::NewGuid().ToString('N')
    Push-Location -StackName $stack
    try { & $Action }
    finally {
        try {
            foreach ($key in [Environment]::GetEnvironmentVariables('Process').Keys) {
                if (!$before.ContainsKey($key)) {
                    [Environment]::SetEnvironmentVariable($key, $null, 'Process')
                }
            }
            foreach ($key in $before.Keys) {
                if ([Environment]::GetEnvironmentVariable($key,'Process') -cne [string]$before[$key]) {
                    [Environment]::SetEnvironmentVariable($key, [string]$before[$key], 'Process')
                }
            }
        } finally {
            try { Pop-Location -StackName $stack }
            finally {
                Set-Location -LiteralPath $location.Path
                [Environment]::CurrentDirectory = $nativeLocation
            }
        }
    }
}
