$ErrorActionPreference='Stop'
$root=Split-Path -Parent $MyInvocation.MyCommand.Path
$excel=New-Object -ComObject Excel.Application
$excel.DisplayAlerts=$false
$results=@()
try {
 $lic=Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Office\ClickToRun\Configuration' -ErrorAction SilentlyContinue
 $msi=@(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object {$_.DisplayName -match 'Microsoft.*(Office|Excel).*2016'})
 if($excel.Version -ne '16.0' -or (-not $msi -and $lic.ProductReleaseIds -notmatch '2016') -or $lic.ProductReleaseIds -match '365|O365|2021|2024|2019'){throw 'Excel 2016 edition not verified; do not accept this result.'}
 function Check($actual,$expected,$label){if($null -eq $actual -or [math]::Abs([double]$actual-$expected) -gt 0.00000001){throw "$label expected $expected got $actual"}}
 foreach($case in (Get-Content (Join-Path $root 'expected.json') -Raw | ConvertFrom-Json)){
  $src=Join-Path $root $case.file
  $hash=(Get-FileHash $src -Algorithm SHA256).Hash
  $copy=Join-Path $root ('tested-'+$case.file)
  Copy-Item $src $copy -Force
  $wb=$excel.Workbooks.Open($copy,0,$false)
  try{
   $data=$wb.Worksheets.Item('XLBV');$score=$wb.Worksheets.Item('TỔNG ĐIỂM')
   $excel.CalculateFullRebuild()
   Check $data.Range(($case.training+$case.row)).Value2 0.5 'training'
   Check $data.Range(($case.hours+$case.row)).Value2 1 'hours'
   Check $data.Range(($case.plan+$case.row)).Value2 50 'plan'
   Check $data.Range(($case.ratio+$case.row)).Value2 1.9 'ratio'
   Check $score.Range('D4').Value2 1 'D4'
   Check $score.Range('E4').Value2 50 'E4'
   Check $score.Range('F4').Value2 95 'F4'
   Check $score.Range('G4').Value2 1.9 'G4'
   Check $score.Range('H4').Value2 30 'H4'
   $wb.Worksheets.Item($case.eligibleSheet).Range(($case.eligible+$case.row)).Value2=0.5
   $excel.CalculateFullRebuild()
   Check $data.Range(($case.plan+$case.row)).Value2 25 'mutated plan'
   Check $score.Range('E4').Value2 25 'mutated E4'
   $wb.Save()
  }finally{$wb.Close($false)}
  $wb=$excel.Workbooks.Open($copy,0,$true)
  try{ $excel.CalculateFullRebuild();Check $wb.Worksheets.Item('TỔNG ĐIỂM').Range('E4').Value2 25 'reopen E4' }finally{$wb.Close($false)}
  $results+=@{file=$case.file;sha256=$hash;status='PASS'}
 }
 @{candidate='83a6ffc9393771579dd3ec1823037b3db8b56b4f';version=$excel.Version;build=$excel.Build;edition=$lic.ProductReleaseIds;msi=@($msi|ForEach-Object {$_.DisplayName});results=$results}|ConvertTo-Json -Depth 6|Set-Content (Join-Path $root 'excel2016-results.json') -Encoding UTF8
}finally{$excel.Quit();[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)}
