$ErrorActionPreference='Stop'
# No share or firewall policy changes: use only an existing local administrative share if available.
if(-not (Get-Command Get-SmbShare -ErrorAction SilentlyContinue)){Write-Host 'SMB_NOT_RUN: SMB cmdlets unavailable';exit 0}
$drive=$env:SystemDrive.TrimEnd(':')
$share=Get-SmbShare -Name ($drive+'$') -ErrorAction SilentlyContinue
if(!$share){Write-Host 'SMB_NOT_RUN: existing local share unavailable';exit 0}
$root=Join-Path ($env:SystemDrive+'\') ('ktc-smb-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root|Out-Null
try{
 $unc='\\127.0.0.1\'+$drive+'$\'+(Split-Path $root -Leaf)
 if(!(Test-Path -LiteralPath $unc)){Write-Host 'SMB_NOT_RUN: no existing authorized loopback access';exit 0}
 $source=Join-Path $root 'source.xlsx'
 [IO.File]::WriteAllBytes($source,[byte[]]@(1,2,3,4,5))
 $tokens=$null;$errors=$null
 $ast=[System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path desktop/scripts/task18/verify-office2016.ps1).Path,[ref]$tokens,[ref]$errors)
 if($errors.Count){throw 'Office probe parse failed'}
 $fn=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-KtcNasProbe'},$false)
 if(!$fn){throw 'NAS probe missing'}
 . ([scriptblock]::Create($fn.Extent.Text))
 $result=Invoke-KtcNasProbe -Root $unc -Source $source
 foreach($k in @('backup','lock_rejected','partial_preserved','retry','restored','source_preserved')){if(!$result.$k){throw 'SMB probe failed'}}
 $connection=Get-SmbConnection -ErrorAction Stop|Where-Object {$_.ShareName -eq ($drive+'$') -and $_.ServerName -eq '127.0.0.1'}
 if(!$connection){throw 'Cannot prove SMB connection'}
 Write-Host ('TASK18_SMB_LOOPBACK_PASS dialect='+$connection[0].Dialect+' original_sha256='+$result.original_sha256+' replacement_sha256='+$result.replacement_sha256)
}finally{Remove-Item -LiteralPath $root -Recurse -Force}
