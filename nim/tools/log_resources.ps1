param([string]$Folder,[string]$NodeExe)
$ErrorActionPreference='Stop'
$rows=for($i=0;$i -le 10;$i++){
  $order=if($i%2){'nim','node'}else{'node','nim'}
  foreach($kind in $order){
    $info=[Diagnostics.ProcessStartInfo]::new()
    $info.WorkingDirectory=$Folder
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.RedirectStandardOutput=$true
    if($kind -eq 'node'){
      $info.FileName=$NodeExe
      $info.Arguments='parser.cjs Client.txt'
    }else{
      $info.FileName=Join-Path $Folder 'parser.exe'
      $info.Arguments='Client.txt'
    }
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $p=[Diagnostics.Process]::Start($info)
    try{
      $peak=0
      while(!$p.WaitForExit(5)){
        $p.Refresh()
        $peak=[Math]::Max([long]$peak,$p.PeakWorkingSet64)
      }
      $clock.Stop()
      if($p.ExitCode -ne 0 -or $p.StandardOutput.ReadToEnd().Trim() -ne '50000,50000,50000,50000' -or !$peak){throw "Falha $kind"}
      if($i){[pscustomobject]@{app=$kind;round=$i;wallMs=$clock.Elapsed.TotalMilliseconds;cpuMs=$p.TotalProcessorTime.TotalMilliseconds;observedPeakMiB=$peak/1MB}}
    }finally{$p.Dispose()}
  }
}
$rows | ConvertTo-Json -Compress
