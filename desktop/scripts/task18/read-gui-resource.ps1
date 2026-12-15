# Metadata-only reader: no Assembly.Load, no target entrypoint, no target dependency resolution.
param(
    [Parameter(Mandatory=$true)][string]$Exe,
    [Parameter(Mandatory=$true)][string]$Output,
    [Parameter(Mandatory=$true)][string]$Workspace,
    [Parameter(Mandatory=$true)][string]$ExpectedSha256,
    [long]$Limit = 536870912
)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($Workspace).TrimEnd([IO.Path]::DirectorySeparatorChar)
$inputPath=[IO.Path]::GetFullPath($Exe)
$outPath=[IO.Path]::GetFullPath($Output)
if(!$outPath.StartsWith($root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'output outside workspace'}
if(!(Test-Path -LiteralPath $root -PathType Container) -or (Test-Path -LiteralPath $outPath)){throw 'invalid workspace or existing output'}
foreach($p in @($inputPath,$root,[IO.Path]::GetDirectoryName($outPath))){
    $item=Get-Item -LiteralPath $p
    while($null -ne $item){
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'linked path'}
        if($item -is [IO.FileInfo]){$item=$item.Directory}else{$item=$item.Parent}
    }
}
if($Limit -lt 1 -or $Limit -gt 536870912){throw 'invalid limit'}
$before=(Get-FileHash -LiteralPath $inputPath -Algorithm SHA256).Hash.ToLowerInvariant()
if($before -cne $ExpectedSha256){throw 'EXE checksum mismatch'}
Add-Type -AssemblyName System.Reflection.Metadata
Add-Type -AssemblyName System.Collections.Immutable
$stream=[IO.File]::Open($inputPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try {
    $pe=[System.Reflection.PortableExecutable.PEReader]::new($stream)
    try {
        if(!$pe.HasMetadata -or $null -eq $pe.PEHeaders.CorHeader){throw 'invalid managed EXE'}
        $md=[System.Reflection.Metadata.PEReaderExtensions]::GetMetadataReader($pe)
        if(!$md.IsAssembly){throw 'not assembly'}
        $matches=@()
        foreach($handle in $md.ManifestResources){
            $row=$md.GetManifestResource($handle)
            if($md.GetString($row.Name) -ceq 'payload.zip'){$matches+= $row}
        }
        if($matches.Count -ne 1 -or !$matches[0].Implementation.IsNil){throw 'missing or external payload.zip'}
        $dir=$pe.PEHeaders.CorHeader.ResourcesDirectory
        $offset=[long]$matches[0].Offset
        if($offset -lt 0 -or $offset+4 -gt $dir.Size){throw 'invalid resource offset'}
        $block=$pe.GetSectionData($dir.RelativeVirtualAddress)
        $reader=$block.GetReader([int]$offset,[int]($dir.Size-$offset))
        $length=$reader.ReadUInt32()
        if($length -eq 0 -or $length -gt $Limit -or $length -gt $reader.RemainingBytes){throw 'resource size limit or invalid length'}
        $bytes=$reader.ReadBytes([int]$length)
        $outputStream=[IO.File]::Open($outPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try {$outputStream.Write($bytes,0,$bytes.Length)} finally {$outputStream.Dispose()}
    } finally {$pe.Dispose()}
} finally {$stream.Dispose()}
if((Get-FileHash -LiteralPath $inputPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $before){throw 'EXE changed'}
@{exe_sha256=$before;embedded_sha256=(Get-FileHash -LiteralPath $outPath -Algorithm SHA256).Hash.ToLowerInvariant();size=$length}|ConvertTo-Json -Compress
