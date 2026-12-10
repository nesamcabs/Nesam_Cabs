# Renders posts to 1080x1350 PNGs with headless Edge.
# Usage: .\render.ps1                -> posts.html  (a-ta a-en b-ta b-en)
#        .\render.ps1 -Set 2         -> posts2.html (c-ta c-en d-ta d-en e-ta e-en)
param([int]$Set = 1)
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
$dir  = $PSScriptRoot
$prof = Join-Path $env:TEMP "nesam-post-render"
if ($Set -eq 2) { $file = "posts2.html"; $ids = @('c-ta','c-en','d-ta','d-en','e-ta','e-en') }
else            { $file = "posts.html";  $ids = @('a-ta','a-en','b-ta','b-en') }
$base = "file:///" + ($dir -replace '\\','/' -replace ' ','%20') + "/$file"
foreach ($p in $ids) {
  Start-Process -FilePath $edge -Wait -NoNewWindow -ArgumentList @(
    '--headless=new','--disable-gpu','--hide-scrollbars','--force-device-scale-factor=1',
    '--window-size=1080,1350','--virtual-time-budget=9000',
    "--user-data-dir=`"$prof`"","--screenshot=`"$dir\post-$p.png`"","$base`?p=$p")
}
