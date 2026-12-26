param([Parameter(Mandatory)][int]$RootId,[ValidateRange(1,600)][int]$Samples=12)
$ErrorActionPreference='Stop'
$process=Get-Process -Id $RootId
$kind=$process.Name
if ($kind -notin @('electron','guia-do-exilado-nim','guia-kit-review','kitBench')){throw 'Selecione o processo principal do Guia'}
$run=Join-Path "$PSScriptRoot\..\..\trabalho" ("idle-"+$kind+"-"+(Get-Date -Format yyyyMMdd-HHmmss)+".csv")
$paths=(Get-Counter -ListSet Processo).Paths
$names=@('Processo de identifica','Identifica.+ de processo de cria','% tempo de processador','Conjunto de trabalho$','Bytes particulares')
$selectors=@($names | ForEach-Object {$pat='\\'+$_; $paths | Where-Object {$_ -match $pat}})
if ($selectors.Count -ne 5){throw 'Contadores PT-BR indisponíveis'}
$selectors+='\GPU Engine(*)\Utilization Percentage'
function Read-OverlaySample([int]$RootId){
  $raw=(Get-Counter -Counter $selectors -ErrorAction SilentlyContinue).CounterSamples
  $table=@{}
  foreach($v in $raw){
    if($v.InstanceName -notmatch '^(electron|msedgewebview2|kitBench|guia-do-exilado-nim|guia-kit-review)(#\d+)?$'){continue}
    $key=$v.Path.Split('\')[-2]
    if(!$table.ContainsKey($key)){$table[$key]=@{}}
    $name=$v.Path.Split('\')[-1]
    for($k=0;$k -lt 5;$k++){if($name -match ('^'+$names[$k])){$table[$key][$k]=$v.CookedValue}}
  }
  $ids=@($RootId)
  for($n=0;$n -lt 6;$n++){
    $extra=@($table.Values | Where-Object {[int]$_[0] -notin $ids -and [int]$_[1] -in $ids})
    if(!$extra.Count){break}
    foreach($entry in $extra){$ids+=[int]$entry[0]}
  }
  $tree=@($table.Values | Where-Object {[int]$_[0] -in $ids})
  $gpu=@($raw | Where-Object { $_.InstanceName -match '^pid_(\d+)_.+engtype_3d$' -and [int]$Matches[1] -in $ids -and $_.Status -in 0,1 })
  if($tree.Count -lt 3 -or $RootId -notin @($tree | ForEach-Object {[int]$_[0]})){throw "Incomplete browser tree $RootId ($ids)"}
  $cpu=$ws=$privateBytes=0
  foreach($item in $tree){if ($item.Count -ne 5){throw 'Missing process counters'}; $cpu+=$item[2];$ws+=$item[3];$privateBytes+=$item[4]}
  [pscustomobject]@{app=$kind;sample=$i;processes=$tree.Count;ids=$ids -join '-'
    wsMiB=$ws/1MB;privateMiB=$privateBytes/1MB;cpuPct=$cpu/[Environment]::ProcessorCount
    gpu3dPct=if($gpu.Count){($gpu|Measure-Object CookedValue -Sum).Sum}else{$null}}
}
$rows=for($i=1;$i -le $Samples;$i++){
  if($process.HasExited){throw 'Processo encerrado'}
  Read-OverlaySample $RootId
}
New-Item -ItemType Directory -Force (Split-Path $run) | Out-Null
$rows | Export-Csv $run
Write-Output $run
foreach($field in 'processes','wsMiB','privateMiB','cpuPct','gpu3dPct'){
  $values=@($rows.$field | Where-Object { $null -ne $_ } | Sort-Object)
  if(!$values.Count){Write-Output "$field indisponível";continue}
  $stats=$values | Measure-Object -Average -Maximum
  [pscustomobject]@{metric=$field;n=$values.Count;mean=$stats.Average;p99=$values[[math]::Ceiling($values.Count*0.99)-1];max=$stats.Maximum}
}
