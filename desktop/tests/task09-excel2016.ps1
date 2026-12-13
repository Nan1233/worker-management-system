$ErrorActionPreference='Stop'
$root=Split-Path -Parent $MyInvocation.MyCommand.Path
$out=Join-Path $root 'results'
New-Item -ItemType Directory -Force $out | Out-Null
$report=[ordered]@{candidate='0c7bcacd3a843c19a88be606b53f485069fcafb5';status='FAIL';version=$null;build=$null;edition=$null;checks=@();hashes=@{};error=$null}
$excel=$null
function Check($actual,$expected,$label){
 if($null -eq $expected){if($null -ne $actual -and [string]$actual -ne ''){throw "$label expected blank got $actual"}}
 elseif($null -eq $actual -or [math]::Abs([double]$actual-[double]$expected) -gt 0.00000001){throw "$label expected $expected got $actual"}
 $report.checks+=@{name=$label;status='PASS';actual=$actual;expected=$expected}
}
function Scan($wb){
 foreach($sheet in $wb.Worksheets){
  foreach($cell in $sheet.UsedRange.Cells){
   if($cell.HasFormula -and $cell.Text -match '^#(NAME\?|REF!|VALUE!|DIV/0!|NUM!|N/A|NULL!)$'){throw "Formula error $($sheet.Name)!$($cell.Address): $($cell.Text)"}
  }
 }
}
function OpenNormal($path){
 # xlNormalLoad (0), never request repair or extraction.
 $missing=[Type]::Missing
 $excel.Workbooks.Open($path,0,$false,$missing,$missing,$missing,$true,$missing,$missing,$false,$false,$missing,$false,$true,0)
}
try{
 $excel=New-Object -ComObject Excel.Application
 $excel.Visible=$false
 $excel.DisplayAlerts=$true
 $excel.AskToUpdateLinks=$false
 $excel.AutomationSecurity=3
 $lic=Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Office\ClickToRun\Configuration' -ErrorAction SilentlyContinue
 $msi=@(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object {$_.DisplayName -match 'Microsoft.*(Office|Excel).*2016'})
 $report.version=$excel.Version;$report.build=$excel.Build;$report.edition=@{clickToRun=$lic.ProductReleaseIds;msi=@($msi|ForEach-Object {$_.DisplayName});excelPath=$excel.Path}
 if($excel.Version -ne '16.0' -or (-not $msi -and $lic.ProductReleaseIds -notmatch '2016') -or $lic.ProductReleaseIds -match '365|O365|2021|2024|2019'){throw 'Excel 2016 edition not verified.'}
 foreach($line in Get-Content (Join-Path $root 'SHA256SUMS.txt')){
  if($line -notmatch '^([a-fA-F0-9]{64})\s+\*?(.+\.xlsx)$'){throw 'Invalid hash manifest'}
  $name=$Matches[2];$expected=$Matches[1];$hash=(Get-FileHash (Join-Path $root $name) -Algorithm SHA256).Hash
  if($hash -ne $expected){throw "Hash mismatch: $name"};$report.hashes[$name]=$hash
 }
 foreach($case in (Get-Content (Join-Path $root 'expected.json') -Raw | ConvertFrom-Json)){
  $copy=Join-Path $out $case.file;Copy-Item (Join-Path $root $case.file) $copy -Force
  $wb=OpenNormal $copy
  try{
   $data=$wb.Worksheets.Item('XLBV');$score=$wb.Worksheets.Item('TỔNG ĐIỂM')
   $excel.CalculateFullRebuild()
   Check $data.Range(($case.training+$case.row)).Value2 0.5 'training'
   Check $data.Range(($case.hours+$case.row)).Value2 1 'hours'
   Check $data.Range(($case.plan+$case.row)).Value2 50 'plan'
   Check $data.Range(($case.ratio+$case.row)).Value2 1.9 'ratio'
   Check $score.Visible -1 'score visible'
   foreach($pair in @(@('D4',1),@('E4',50),@('F4',95),@('G4',1.9),@('H4',30))){Check $score.Range($pair[0]).Value2 $pair[1] $pair[0]}
   $eligible=$wb.Worksheets.Item($case.eligibleSheet).Range(($case.eligible+$case.row))
   Check $eligible.Value2 1 'eligible'
   $eligible.Value2=0.5;$excel.CalculateFullRebuild()
   Check $data.Range(($case.plan+$case.row)).Value2 25 'mutated plan'
   Check $score.Range('E4').Value2 25 'mutated E4'
   Scan $wb;$wb.Save()
  }finally{$wb.Close($false)}
  $wb=OpenNormal $copy
  try{$excel.CalculateFullRebuild();Check $wb.Worksheets.Item('TỔNG ĐIỂM').Range('E4').Value2 25 'reopen E4';Scan $wb}finally{$wb.Close($false)}
 }
 $copy=Join-Path $out 'XLBV-boundaries.xlsx';Copy-Item (Join-Path $root 'XLBV-boundaries.xlsx') $copy -Force
 $wb=OpenNormal $copy
 try{
  $excel.CalculateFullRebuild();$score=$wb.Worksheets.Item('TỔNG ĐIỂM')
  $outputs=@(79,80,85,86,90,91,95,96,100,101,102);$points=@(0,10,10,15,15,20,20,25,25,30,30)
  for($i=0;$i -lt $outputs.Count;$i++){ $row=4+$i;Check $score.Range("H$row").Value2 $points[$i] "H4 boundary $($outputs[$i])%";Check $score.Range("E$row").Value2 100 "direct plan $row";Check $score.Range("F$row").Value2 $outputs[$i] "direct output $row" }
  Check $score.Range('H15').Value2 $null 'zero denominator'
  Check $score.Range('H16').Value2 $null 'legacy mapping'
  $wb.Worksheets.Item('tt').Range('P2').Value2=101;$excel.CalculateFullRebuild();Check $score.Range('H4').Value2 30 'mixed classification mutation'
  Scan $wb;$wb.Save()
 }finally{$wb.Close($false)}
 $wb=OpenNormal $copy
 try{$excel.CalculateFullRebuild();Check $wb.Worksheets.Item('TỔNG ĐIỂM').Range('H4').Value2 30 'boundary reopen';Scan $wb}finally{$wb.Close($false)}
 $report.status='PASS'
}catch{$report.error=$_.Exception.Message;throw}
finally{
 $report.testCount=$report.checks.Count
 $report|ConvertTo-Json -Depth 8|Set-Content (Join-Path $out 'excel2016-results.json') -Encoding UTF8
 if($excel){$excel.Quit();[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)}
}
