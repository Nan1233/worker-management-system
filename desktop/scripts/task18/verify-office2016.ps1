#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$FixtureRoot,[Parameter(Mandatory)][string]$EvidenceRoot,[Parameter(Mandatory)][switch]$ConfirmLicensedExcel2016,[string]$NasScratch)
$ErrorActionPreference='Stop'
if(-not $ConfirmLicensedExcel2016){throw 'Owner must verify licensed Excel 2016 edition in File > Account > About Excel.'}
if(Test-Path -LiteralPath $EvidenceRoot){throw 'Evidence directory must be new'}
New-Item -ItemType Directory -Path $EvidenceRoot | Out-Null
$EvidenceRoot=(Resolve-Path -LiteralPath $EvidenceRoot).Path
$FixtureRoot=(Resolve-Path -LiteralPath $FixtureRoot).Path
$results=New-Object System.Collections.Generic.List[object]
$excel=$null
function Record($id,$status,$detail){$results.Add([pscustomobject]@{id=$id;status=$status;detail=$detail});Write-Host "$id $status $detail"}
function Require($condition,$message){if(-not $condition){throw $message}}
function Hash($file){(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()}
function Check-Cell($cell,$expected,$label){
 $actual=$cell.Value2
 if($null -eq $expected){Require (($null -eq $actual -or $actual -ceq '') -and ($actual -isnot [ValueType])) "$label expected blank not numeric zero"}
 else{Require ($actual -is [double] -or $actual -is [int]) "$label numeric type";Require ([Math]::Abs([double]$actual-[double]$expected) -lt 1e-8) "$label actual=$actual expected=$expected"}
}
function Scan-Errors($book){
 foreach($sheet in $book.Worksheets){
  # SpecialCells errors in formulas (16) and constants (16); 1004 means none.
  foreach($kind in @(-4123,2)){
   $hits=$null
   try{$hits=$sheet.UsedRange.SpecialCells($kind,16)}catch [System.Runtime.InteropServices.COMException]{if($_.Exception.HResult -ne -2146827284){throw}}
   if($null -ne $hits){throw "Excel errors: $($sheet.Name)!$($hits.Address())"}
  }
 }
}
function Snapshot($sheet,$checks){
 $values=@()
 foreach($check in $checks){$c=$sheet.Range($check.address);$values+= [pscustomobject]@{address=$check.address;value=$c.Value2;formula=$c.Formula;hasFormula=$c.HasFormula;format=$c.NumberFormat;bold=$c.Font.Bold;color=$c.Interior.Color;merged=$c.MergeCells}}
 return ConvertTo-Json -InputObject $values -Depth 6 -Compress
}
# Synthetic scratch-only filesystem probe. Not a product IPC or native NAS acceptance.
function Invoke-KtcNasProbe {
 param([Parameter(Mandatory)][string]$Root,[Parameter(Mandatory)][string]$Source,[switch]$LocalFixture)
 $ErrorActionPreference='Stop'
 if(-not $LocalFixture -and $Root -notmatch '^\\\\[^\\]+\\[^\\]+(?:\\[^\\]+)*\\?Get-Content -LiteralPath (Join-Path $FixtureRoot 'manifest.json') -Raw -Encoding UTF8|ConvertFrom-Json
 Require ($manifest.synthetic -eq $true -and $manifest.cases.Count -eq 9) 'Synthetic manifest with nine cases required'
 Require ([Environment]::UserInteractive) 'Interactive Windows session required'
 Require (@(Get-Process EXCEL -ErrorAction SilentlyContinue).Count -eq 0) 'Close existing Excel sessions before testing'
 Require ((@($manifest.cases.code|Sort-Object -Unique) -join ',') -ceq 'CAN,DO,EP,GC,K1,K2,MAI,SX3,XLBV') 'Unexpected case set'
 $excel=New-Object -ComObject Excel.Application
 $excel.Visible=$true;$excel.DisplayAlerts=$true;$excel.AutomationSecurity=3
 # Version 16.0 alone does not identify Office 2016. Require independent owner edition evidence.
 $version=[string]$excel.Version;$build=[string]$excel.Build;$exe=Join-Path $excel.Path 'EXCEL.EXE'
 Require ($version -eq '16.0' -and (Test-Path -LiteralPath $exe)) 'Excel 16 runtime unavailable'
 $identity=[pscustomobject]@{version=$version;build=$build;executable=$exe;fileVersion=(Get-Item -LiteralPath $exe).VersionInfo.FileVersion;ownerEditionAttestation=[bool]$ConfirmLicensedExcel2016;editionEvidence='Manual About Excel screenshot required before acceptance'}
 $identity|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $EvidenceRoot 'excel-identity.json') -Encoding UTF8
 Record OF-01 'PARTIAL' 'Excel COM identity captured; attach About Excel edition/license screenshot'
 foreach($case in $manifest.cases){
  $book=$null
  try{
   Require ($case.file -ceq ($case.code+'.xlsx')) 'Unsafe fixture path'
   Require ($case.sha256 -match '^[a-f0-9]{64}$') 'Missing fixture hash'
   $input=Join-Path $FixtureRoot $case.file
   Require ((Hash $input) -eq $case.sha256) 'Input hash mismatch'
   $copy=Join-Path $EvidenceRoot $case.file
   # Normal open (CorruptLoad=0), links not updated, alerts enabled; no repair mode.
   $missing=[Type]::Missing
   $book=$excel.Workbooks.Open($input,0,$true,$missing,$missing,$missing,$true,$missing,$missing,$false,$false,$missing,$false,$true,0)
   $sheet=$book.Worksheets.Item($case.sheet);$sync=$book.Worksheets.Item('_KTC_SYNC')
   Require ($sync.Visible -eq 2) 'Sync sheet not very hidden'
   Require ([string]$sync.Range('A1').Value2 -ceq [string]$case.syncA1) 'Sync identity changed'
   Require ($sheet.Cells.Item($case.row,$case.idCol).Value2 -eq $case.id) 'Report ID mismatch'
   $excel.CalculateFullRebuild()
   foreach($check in $case.checks){$cell=$sheet.Range($check.address);Check-Cell $cell $check.value "$($case.code)!$($check.address)";if($check.formula){Require $cell.HasFormula 'Expected formula missing'}}
   Scan-Errors $book
   $before=Snapshot $sheet $case.checks
   $book.SaveAs($copy,51);$book.Close($false);$book=$null
   $book=$excel.Workbooks.Open($copy,0,$true,$missing,$missing,$missing,$true,$missing,$missing,$false,$false,$missing,$false,$true,0)
   $sheet=$book.Worksheets.Item($case.sheet);$excel.CalculateFullRebuild();Scan-Errors $book
   Require ((Snapshot $sheet $case.checks) -ceq $before) 'Value/formula/format changed after native save/reopen'
   Require ([string]$book.Worksheets.Item('_KTC_SYNC').Range('A1').Value2 -ceq [string]$case.syncA1) 'Metadata changed after save'
   Require ((Hash $input) -eq $case.sha256) 'Original modified'
   Record ("OF-02/03/05/07:"+$case.code) 'PASS' ("Native open/recalc/save/reopen "+(Hash $copy))
  }catch{Record ("Workbook:"+$case.code) 'FAIL' $_.Exception.Message}finally{if($null -ne $book){$book.Close($false)}}
 }
 # Native independent blank/zero and owner formula probe, not production layout.
 $book=$excel.Workbooks.Add()
 try{
  $sheet=$book.Worksheets.Item(1);$sheet.Range('A2').Value2=0.0
  $sheet.Range('A3').Formula='=IF(ISNUMBER(A1),A1,"")'
  $sheet.Range('B1').Formula='=IF(ISNUMBER(A2),A2,"")'
  $sheet.Range('B2').Formula='=IF(0=0,"",1/0)'
  $sheet.Range('C1').Formula='=IF(95%>=101%,30,IF(95%>95%,25,IF(95%>90%,20,IF(95%>85%,15,IF(95%>=80%,10,0)))))'
  $excel.CalculateFullRebuild()
  Check-Cell $sheet.Range('A1') $null 'physical blank'
  Check-Cell $sheet.Range('A2') 0 'numeric zero'
  Check-Cell $sheet.Range('A3') $null 'guarded blank'
  Check-Cell $sheet.Range('B1') 0 'formula numeric zero'
  Check-Cell $sheet.Range('B2') $null 'zero denominator'
  Check-Cell $sheet.Range('C1') 20 'owner score boundary'
  Scan-Errors $book;$book.SaveAs((Join-Path $EvidenceRoot 'native-oracle.xlsx'),51)
  Record OF-04 'PASS' 'Native synthetic blank/zero and formula probe; production mappings require per-case evidence'
 }finally{$book.Close($false)}
 Record OF-06 'MANUAL_REQUIRED' 'Alerts enabled; operator must record no repair prompt and any repair logs/screenshots; cannot infer absence from COM alone'
 Record OF-08 'BLOCK_ENV' 'Live Desktop IPC/import/sync needs isolated backend and actual application session; not exercised by COM'
 if($NasScratch){
  $probe=Invoke-KtcNasProbe -Root $NasScratch -Source (Join-Path $EvidenceRoot 'native-oracle.xlsx')
  $probe|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $EvidenceRoot 'nas-probe.json') -Encoding UTF8
  Record OF-09 'PARTIAL' 'Synthetic backup/lock/partial/retry/restore verified; actual application NAS workflow still required'
 }else{Record OF-09 'BLOCK_ENV' 'No authorized NAS scratch share'}
 Record OF-10 'BLOCK_ENV' 'Actual installed/portable/upgrade UI needs isolated Windows profile; CI build is scoped evidence only'
}catch{Record 'HARNESS' 'FAIL' $_.Exception.Message}
finally{
 if($null -ne $excel){$excel.Quit();[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)}
 $results|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $EvidenceRoot 'results.json') -Encoding UTF8
}
if(@($results|Where-Object status -eq 'FAIL').Count){exit 1}
# Nonzero means not fully accepted even if all automated native checks passed.
exit 2
){throw 'Authorized UNC scratch path required'}
 if($Root -match '(?:^|\\)\.{1,2}(?:\\|$)'){throw 'Relative scratch path forbidden'}
 $item=Get-Item -LiteralPath $Root -ErrorAction Stop
 if(-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe scratch root'}
 $scratch=Join-Path $item.FullName ('KTC-OF18-'+[guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $scratch -ErrorAction Stop|Out-Null
 function Digest([string]$p){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
 function AssertProbe($ok,$msg){if(-not $ok){throw $msg}}
 $original=Digest $Source
 $target=Join-Path $scratch 'synthetic.xlsx'
 $backup=Join-Path $scratch 'backup.xlsx'
 $stage=Join-Path $scratch 'staged.xlsx'
 $replacement=Join-Path $scratch 'replacement.xlsx'
 [IO.File]::Copy($Source,$target,$false)
 [IO.File]::Copy($target,$backup,$false)
 AssertProbe ((Digest $target) -eq $original -and (Digest $backup) -eq $original) 'Backup checksum mismatch'
 # Use distinct synthetic bytes to prove that retry really changes the target.
 [IO.File]::Copy($Source,$replacement,$false)
 $stream=[IO.File]::Open($replacement,[IO.FileMode]::Append,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$stream.WriteByte(65)}finally{$stream.Dispose()}
 $expected=Digest $replacement
 AssertProbe ($expected -ne $original) 'Replacement fixture unchanged'
 # Failed staging operation must never replace the live scratch target.
 [IO.File]::WriteAllBytes($stage,[byte[]]@(1,2,3))
 AssertProbe ((Digest $stage) -ne $expected) 'Partial fixture unexpectedly complete'
 AssertProbe ((Digest $target) -eq $original) 'Partial staging modified original'
 [IO.File]::Delete($stage)
 [IO.File]::Copy($replacement,$stage,$false)
 AssertProbe ((Digest $stage) -eq $expected) 'Retry staging hash mismatch'
 $lock=[IO.File]::Open($target,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
 $blocked=$false
 try{
   try{[IO.File]::Replace($stage,$target,$null)}catch [IO.IOException]{$blocked=$true}
 }finally{$lock.Dispose()}
 AssertProbe $blocked 'Exclusive lock did not reject replacement'
 AssertProbe ((Digest $target) -eq $original -and (Digest $backup) -eq $original -and (Digest $stage) -eq $expected) 'Lock failure changed bytes'
 [IO.File]::Replace($stage,$target,$null)
 AssertProbe ((Digest $target) -eq $expected -and (Digest $backup) -eq $original -and (Digest $Source) -eq $original) 'Retry or source preservation failed'
 [IO.File]::Copy($backup,$stage,$false)
 [IO.File]::Replace($stage,$target,$null)
 AssertProbe ((Digest $target) -eq $original -and (Digest $backup) -eq $original -and (Digest $Source) -eq $original) 'Restore failed'
 [pscustomobject]@{scope='SYNTHETIC_FILESYSTEM_ONLY';scratch=$scratch;original_sha256=$original;replacement_sha256=$expected;backup=$true;lock_rejected=$true;partial_preserved=$true;retry=$true;restored=$true;source_preserved=$true}
}

try{
 $manifest=Get-Content -LiteralPath (Join-Path $FixtureRoot 'manifest.json') -Raw -Encoding UTF8|ConvertFrom-Json
 Require ($manifest.synthetic -eq $true -and $manifest.cases.Count -eq 9) 'Synthetic manifest with nine cases required'
 Require ([Environment]::UserInteractive) 'Interactive Windows session required'
 Require (@(Get-Process EXCEL -ErrorAction SilentlyContinue).Count -eq 0) 'Close existing Excel sessions before testing'
 Require ((@($manifest.cases.code|Sort-Object -Unique) -join ',') -ceq 'CAN,DO,EP,GC,K1,K2,MAI,SX3,XLBV') 'Unexpected case set'
 $excel=New-Object -ComObject Excel.Application
 $excel.Visible=$true;$excel.DisplayAlerts=$true;$excel.AutomationSecurity=3
 # Version 16.0 alone does not identify Office 2016. Require independent owner edition evidence.
 $version=[string]$excel.Version;$build=[string]$excel.Build;$exe=Join-Path $excel.Path 'EXCEL.EXE'
 Require ($version -eq '16.0' -and (Test-Path -LiteralPath $exe)) 'Excel 16 runtime unavailable'
 $identity=[pscustomobject]@{version=$version;build=$build;executable=$exe;fileVersion=(Get-Item -LiteralPath $exe).VersionInfo.FileVersion;ownerEditionAttestation=[bool]$ConfirmLicensedExcel2016;editionEvidence='Manual About Excel screenshot required before acceptance'}
 $identity|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $EvidenceRoot 'excel-identity.json') -Encoding UTF8
 Record OF-01 'PARTIAL' 'Excel COM identity captured; attach About Excel edition/license screenshot'
 foreach($case in $manifest.cases){
  $book=$null
  try{
   Require ($case.file -ceq ($case.code+'.xlsx')) 'Unsafe fixture path'
   Require ($case.sha256 -match '^[a-f0-9]{64}$') 'Missing fixture hash'
   $input=Join-Path $FixtureRoot $case.file
   Require ((Hash $input) -eq $case.sha256) 'Input hash mismatch'
   $copy=Join-Path $EvidenceRoot $case.file
   # Normal open (CorruptLoad=0), links not updated, alerts enabled; no repair mode.
   $missing=[Type]::Missing
   $book=$excel.Workbooks.Open($input,0,$true,$missing,$missing,$missing,$true,$missing,$missing,$false,$false,$missing,$false,$true,0)
   $sheet=$book.Worksheets.Item($case.sheet);$sync=$book.Worksheets.Item('_KTC_SYNC')
   Require ($sync.Visible -eq 2) 'Sync sheet not very hidden'
   Require ([string]$sync.Range('A1').Value2 -ceq [string]$case.syncA1) 'Sync identity changed'
   Require ($sheet.Cells.Item($case.row,$case.idCol).Value2 -eq $case.id) 'Report ID mismatch'
   $excel.CalculateFullRebuild()
   foreach($check in $case.checks){$cell=$sheet.Range($check.address);Check-Cell $cell $check.value "$($case.code)!$($check.address)";if($check.formula){Require $cell.HasFormula 'Expected formula missing'}}
   Scan-Errors $book
   $before=Snapshot $sheet $case.checks
   $book.SaveAs($copy,51);$book.Close($false);$book=$null
   $book=$excel.Workbooks.Open($copy,0,$true,$missing,$missing,$missing,$true,$missing,$missing,$false,$false,$missing,$false,$true,0)
   $sheet=$book.Worksheets.Item($case.sheet);$excel.CalculateFullRebuild();Scan-Errors $book
   Require ((Snapshot $sheet $case.checks) -ceq $before) 'Value/formula/format changed after native save/reopen'
   Require ([string]$book.Worksheets.Item('_KTC_SYNC').Range('A1').Value2 -ceq [string]$case.syncA1) 'Metadata changed after save'
   Require ((Hash $input) -eq $case.sha256) 'Original modified'
   Record ("OF-02/03/05/07:"+$case.code) 'PASS' ("Native open/recalc/save/reopen "+(Hash $copy))
  }catch{Record ("Workbook:"+$case.code) 'FAIL' $_.Exception.Message}finally{if($null -ne $book){$book.Close($false)}}
 }
 # Native independent blank/zero and owner formula probe, not production layout.
 $book=$excel.Workbooks.Add()
 try{
  $sheet=$book.Worksheets.Item(1);$sheet.Range('A2').Value2=0.0
  $sheet.Range('A3').Formula='=IF(ISNUMBER(A1),A1,"")'
  $sheet.Range('B1').Formula='=IF(ISNUMBER(A2),A2,"")'
  $sheet.Range('B2').Formula='=IF(0=0,"",1/0)'
  $sheet.Range('C1').Formula='=IF(95%>=101%,30,IF(95%>95%,25,IF(95%>90%,20,IF(95%>85%,15,IF(95%>=80%,10,0)))))'
  $excel.CalculateFullRebuild()
  Check-Cell $sheet.Range('A1') $null 'physical blank'
  Check-Cell $sheet.Range('A2') 0 'numeric zero'
  Check-Cell $sheet.Range('A3') $null 'guarded blank'
  Check-Cell $sheet.Range('B1') 0 'formula numeric zero'
  Check-Cell $sheet.Range('B2') $null 'zero denominator'
  Check-Cell $sheet.Range('C1') 20 'owner score boundary'
  Scan-Errors $book;$book.SaveAs((Join-Path $EvidenceRoot 'native-oracle.xlsx'),51)
  Record OF-04 'PASS' 'Native synthetic blank/zero and formula probe; production mappings require per-case evidence'
 }finally{$book.Close($false)}
 Record OF-06 'MANUAL_REQUIRED' 'Alerts enabled; operator must record no repair prompt and any repair logs/screenshots; cannot infer absence from COM alone'
 Record OF-08 'BLOCK_ENV' 'Live Desktop IPC/import/sync needs isolated backend and actual application session; not exercised by COM'
 if($NasScratch){
  $probe=Invoke-KtcNasProbe -Root $NasScratch -Source (Join-Path $EvidenceRoot 'native-oracle.xlsx')
  $probe|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $EvidenceRoot 'nas-probe.json') -Encoding UTF8
  Record OF-09 'PARTIAL' 'Synthetic backup/lock/partial/retry/restore verified; actual application NAS workflow still required'
 }else{Record OF-09 'BLOCK_ENV' 'No authorized NAS scratch share'}
 Record OF-10 'BLOCK_ENV' 'Actual installed/portable/upgrade UI needs isolated Windows profile; CI build is scoped evidence only'
}catch{Record 'HARNESS' 'FAIL' $_.Exception.Message}
finally{
 if($null -ne $excel){$excel.Quit();[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)}
 $results|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $EvidenceRoot 'results.json') -Encoding UTF8
}
if(@($results|Where-Object status -eq 'FAIL').Count){exit 1}
# Nonzero means not fully accepted even if all automated native checks passed.
exit 2
