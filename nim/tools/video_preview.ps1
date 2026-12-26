$ErrorActionPreference='Stop'
$root=Resolve-Path (Join-Path $PSScriptRoot '..\..')
$folder=Join-Path $env:TEMP 'kitVideoFixture'
New-Item -ItemType Directory -Force $folder | Out-Null
nim c --mm:orc --path:"$root\nim\src" --hints:off "--nimcache:$folder\scanCache" "--out:$folder\video_scan.exe" "$PSScriptRoot\video_scan.nim"
if ($LASTEXITCODE) {throw 'Falha ao compilar o leitor'}
nim c -r --mm:orc --path:"$root\nim\src" --hints:off "--nimcache:$folder\cache" "--out:$folder\fixture.exe" "$PSScriptRoot\video_fixture.nim"
if ($LASTEXITCODE) {throw 'Falha ao montar o Kit Tático'}
node "$PSScriptRoot\video_preview.cjs" $folder
