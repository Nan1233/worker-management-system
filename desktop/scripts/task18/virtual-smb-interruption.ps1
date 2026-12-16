$ErrorActionPreference='Stop'
if($env:RUNNER_ENVIRONMENT -ne 'github-hosted'){throw 'Disposable hosted runner required'}
$drive=$env:SystemDrive.TrimEnd(':')
if(!(Get-SmbShare -Name ($drive+'$') -ErrorAction SilentlyContinue)){throw 'BLOCKED_EXISTING_SHARE'}
$root=Join-Path ($env:SystemDrive+'\') ('ktc-of09-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $root|Out-Null
$p=$null
try {
  $unc='\\127.0.0.1\'+$drive+'$\'+(Split-Path $root -Leaf)
  if(!(Test-Path -LiteralPath $unc)){throw 'BLOCKED_LOOPBACK_SHARE'}
  $target=Join-Path $unc 'target.bin'
  $stage=Join-Path $unc 'stage.bin'
  $backup=Join-Path $unc 'backup.bin'
  $source=Join-Path $root 'source.bin'
  [IO.File]::WriteAllBytes($source,[byte[]](1,2,3,4))
  [IO.File]::Copy($source,$target)
  [IO.File]::Copy($target,$backup)
  $original=(Get-FileHash $source).Hash
  $env:KTC_OF09_STAGE=$stage
  $env:KTC_OF09_READY=Join-Path $root 'ready'
  $child=Join-Path $root 'writer.ps1'
  @'
$ErrorActionPreference='Stop'
$f=[IO.File]::Open($env:KTC_OF09_STAGE,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try {
  $bytes=[byte[]]::new(65536)
  $f.Write($bytes,0,$bytes.Length)
  $f.Flush($true)
  [IO.File]::WriteAllText($env:KTC_OF09_READY,'partial flushed')
  Start-Sleep -Seconds 60
  $f.WriteByte(42)
} finally {$f.Dispose()}
'@ | Set-Content -LiteralPath $child
  $p=Start-Process (Get-Command pwsh).Source -ArgumentList @('-NoProfile','-File',('"'+$child+'"')) -PassThru
  for($i=0;$i -lt 100 -and !(Test-Path $env:KTC_OF09_READY);$i++){if($p.HasExited){throw 'WRITER_EXITED'};Start-Sleep -Milliseconds 100}
  if(!(Test-Path $env:KTC_OF09_READY) -or $p.HasExited){throw 'PARTIAL_WRITE_NOT_PROVEN'}
  $conn=@(Get-SmbConnection|Where-Object {$_.ServerName -eq '127.0.0.1' -and $_.ShareName -eq ($drive+'$')})
  if(!$conn.Count){throw 'SMB_CONNECTION_NOT_PROVEN'}
  Stop-Process -Id $p.Id -Force
  if(!$p.WaitForExit(5000)){throw 'WRITER_NOT_TERMINATED'}
  if((Get-Item $stage).Length -ne 65536 -or (Get-FileHash $target).Hash -ne $original){throw 'PARTIAL_OR_TARGET_MISMATCH'}
  Remove-Item -LiteralPath $stage
  $replacement=[byte[]](9,8,7,6,5)
  [IO.File]::WriteAllBytes($stage,$replacement)
  $expected=(Get-FileHash $stage).Hash
  [IO.File]::Replace($stage,$target,(Join-Path $unc 'retry-backup.bin'))
  if((Get-FileHash $target).Hash -ne $expected -or (Get-FileHash $backup).Hash -ne $original){throw 'RETRY_MISMATCH'}
  [IO.File]::Copy($backup,$stage)
  [IO.File]::Replace($stage,$target,(Join-Path $unc 'restore-backup.bin'))
  if((Get-FileHash $target).Hash -ne $original -or (Get-FileHash $source).Hash -ne $original){throw 'RESTORE_MISMATCH'}
  Write-Host "OF09_SYNTHETIC_SMB_PROCESS_INTERRUPTION_PASS dialect=$($conn[0].Dialect) original=$original replacement=$expected partial_bytes=65536"
} finally {
  if($p -and !$p.HasExited){Stop-Process -Id $p.Id -Force;$p.WaitForExit(5000)|Out-Null}
  Remove-Item -LiteralPath $root -Recurse -Force
}
