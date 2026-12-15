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
   Require ($case.sha256 -match '^[a-f0-9]{64}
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
   $sync=$book.Worksheets.Item('_KTC_SYNC')
   Require ($sync.Visible -eq 2) 'Sync visibility changed after save'
   Require ([string]$sync.Range('A1').Value2 -ceq [string]$case.syncA1) 'Metadata changed after save'
   Require ($sheet.Cells.Item($case.row,$case.idCol).Value2 -eq $case.id) 'Report ID changed after save'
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
  Require ($NasScratch.StartsWith('\\')) 'Only authorized UNC scratch share'
  $scratch=Join-Path $NasScratch ('KTC-OF18-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $scratch|Out-Null
  $source=Join-Path $EvidenceRoot 'native-oracle.xlsx';$target=Join-Path $scratch 'synthetic.xlsx';Copy-Item -LiteralPath $source -Destination $target
  Require ((Hash $source) -eq (Hash $target)) 'NAS copy checksum'
  Record OF-09 'PARTIAL' "Synthetic NAS copy verified; app backup/lock/retry pending; scratch retained $scratch"
 }else{Record OF-09 'BLOCK_ENV' 'No authorized NAS scratch share'}
 Record OF-10 'BLOCK_ENV' 'Actual installed/portable/upgrade UI needs isolated Windows profile; CI build is scoped evidence only'
}catch{Record 'HARNESS' 'FAIL' $_.Exception.Message}
finally{
 if($null -ne $excel){$excel.Quit();[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)}
 ConvertTo-Json -InputObject @($results.ToArray()) -Depth 8|Set-Content -LiteralPath (Join-Path $EvidenceRoot 'results.json') -Encoding UTF8
}
if(@($results|Where-Object status -eq 'FAIL').Count){exit 1}
# Nonzero means not fully accepted even if all automated native checks passed.
exit 2
) 'Missing fixture hash'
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
  Require ($NasScratch.StartsWith('\\')) 'Only authorized UNC scratch share'
  $scratch=Join-Path $NasScratch ('KTC-OF18-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $scratch|Out-Null
  $source=Join-Path $EvidenceRoot 'native-oracle.xlsx';$target=Join-Path $scratch 'synthetic.xlsx';Copy-Item -LiteralPath $source -Destination $target
  Require ((Hash $source) -eq (Hash $target)) 'NAS copy checksum'
  Record OF-09 'PARTIAL' "Synthetic NAS copy verified; app backup/lock/retry pending; scratch retained $scratch"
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
