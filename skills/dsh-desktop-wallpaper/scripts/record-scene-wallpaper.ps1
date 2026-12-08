<#
.SYNOPSIS
  Record a scene/web-type wallpaper running on the desktop into a seamless 1080p60 loop.

.DESCRIPTION
  Wallpaper Engine "scene" wallpapers are GPU-computed (textures + puppet meshes + shaders)
  and have no video stream to extract. This script captures what the renderer actually shows:

    1. clean  - hide the taskbar / desktop widgets / shell overlays, minimise everything
    2. record - GPU desktop duplication (ddagrab), 60 fps, CRF 12 master
    3. period - find the natural loop period by grey-frame correlation
    4. encode - cut exactly one period, force a constant frame rate, CRF 20 loop

  Everything stays local. Nothing is uploaded and nothing is pushed anywhere.

  Only run this while the wallpaper is actually animating: minimise your windows first,
  and make sure the wallpaper engine client is not configured to pause on a maximised or
  unfocused window.

.PARAMETER OutDir
  Working directory for the capture and the encoded loop. Use a FIXED local disk, never a
  removable drive (the DSH profile references it by path).

.PARAMETER Seconds
  Master capture length. Needs to be at least 2x the expected loop period. Default 16.

.PARAMETER Fps
  Capture frame rate. Default 60; will be clamped to the display refresh rate.

.PARAMETER MinPeriodSeconds
  Shortest acceptable loop period. Default 3.

.PARAMETER Crf
  CRF for the final loop. Default 20 (visually lossless for flat anime art at 1080p60).

.PARAMETER SkipRecord
  Reuse an existing capture.mp4 in -OutDir and only redo period detection + encoding.

.PARAMETER Ffmpeg
  Path to ffmpeg.exe (and ffprobe.exe beside it). Auto-detected from PATH if omitted.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\record-scene-wallpaper.ps1 `
    -OutDir D:\dsh-wallpaper\assets -Seconds 16

.EXAMPLE
  # re-encode an existing master with a different CRF
  powershell -NoProfile -ExecutionPolicy Bypass -File .\record-scene-wallpaper.ps1 `
    -OutDir D:\dsh-wallpaper\assets -SkipRecord -Crf 18
#>
param(
  [Parameter(Mandatory=$true)][string]$OutDir,
  [int]$Seconds = 16,
  [int]$Fps = 60,
  [double]$MinPeriodSeconds = 3,
  [int]$Crf = 20,
  [switch]$SkipRecord,
  [string]$Ffmpeg = ''
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$master = Join-Path $OutDir 'capture.mp4'
$loop   = Join-Path $OutDir 'loop.mp4'
$seam   = Join-Path $OutDir 'seam-check.png'

# ---- locate ffmpeg -----------------------------------------------------------------
if (-not $Ffmpeg) {
  $cmd = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
  if ($cmd) { $Ffmpeg = $cmd.Source }
}
if (-not $Ffmpeg -or -not (Test-Path $Ffmpeg)) {
  Write-Host 'ffmpeg.exe not found. Install it or pass -Ffmpeg <path to ffmpeg.exe>.' -ForegroundColor Red
  Write-Host 'The desktop capture path also needs a GPU-capable ffmpeg build (ddagrab filter).'
  exit 2
}
$ffprobe = Join-Path (Split-Path -Parent $Ffmpeg) 'ffprobe.exe'
if (-not (Test-Path $ffprobe)) { $ffprobe = '' }
Write-Host ("[cfg] ffmpeg  : " + $Ffmpeg)

# ---- 1. record ---------------------------------------------------------------------
if (-not $SkipRecord) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Cap {
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern IntPtr FindWindow(string cls, string win);
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")]
  public static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static void DeskClick(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(120);
    mouse_event(0x0002, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(60);
    mouse_event(0x0004, 0, 0, 0, IntPtr.Zero);
  }
}
'@
  $hidden = New-Object System.Collections.ArrayList

  function Hide-Win($h) {
    if ($h -eq [IntPtr]::Zero) { return }
    # ShowWindowAsync never blocks on a busy (or suspended) window's message loop.
    if ([Cap]::IsWindowVisible($h)) { [void][Cap]::ShowWindowAsync($h, 0); [void]$hidden.Add($h) }
  }

  try {
    # taskbar(s)
    Hide-Win ([Cap]::FindWindow('Shell_TrayWnd', $null))
    Hide-Win ([Cap]::FindWindow('Shell_SecondaryTrayWnd', $null))
    # shell overlay hosts
    Hide-Win ([Cap]::FindWindow($null, 'ShellExperienceHost'))
    Hide-Win ([Cap]::FindWindow($null, 'StartMenuExperienceHost'))
    # python desktop widgets / pets: hide their visible windows
    $procIds = @(Get-Process pythonw -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
    if ($procIds.Count) {
      $cb = [Cap+EnumProc]{
        param($wh, $lp)
        $sb = New-Object System.Text.StringBuilder 256
        [void][Cap]::GetClassName($wh, $sb, 256)
        $cls = $sb.ToString()
        if ($cls -notlike 'Qt*Window*' -and $cls -notlike 'Qt*') { return $true }
        $owner = 0
        [void][Cap]::GetWindowThreadProcessId($wh, [ref]$owner)
        if ($procIds -contains [int]$owner -and [Cap]::IsWindowVisible($wh)) {
          [void][Cap]::ShowWindowAsync($wh, 0)
          [void]$hidden.Add($wh)
        }
        return $true
      }
      [void][Cap]::EnumWindows($cb, [IntPtr]::Zero)
    }

    # minimise everything so the wallpaper renderer becomes the visible desktop
    (New-Object -ComObject Shell.Application).MinimizeAll()
    Start-Sleep -Milliseconds 900
    # A click on empty desktop dismisses Win11 quick-settings / notification XAML islands,
    # which are NOT enumerable windows and cannot be hidden any other way.
    [Cap]::DeskClick(80, 520)
    Start-Sleep -Milliseconds 2600

    $ffArgs = @(
      '-hide_banner','-loglevel','warning','-y',
      '-f','lavfi',
      '-i', "ddagrab=output_idx=0:framerate=${Fps}:video_size=1920x1080:draw_mouse=0",
      '-t', "$Seconds",
      '-vf','hwdownload,format=bgra',
      '-c:v','libx264','-preset','ultrafast','-crf','12','-pix_fmt','yuv420p',
      $master
    )
    $errFile = Join-Path $OutDir 'capture.stderr.log'
    $outFile = Join-Path $OutDir 'capture.stdout.log'
    Write-Host ("[rec ] ddagrab ${Fps}fps ${Seconds}s -> " + $master)
    # Start-Process keeps ffmpeg's stderr away from PowerShell: a NativeCommandError can
    # abort the pipeline mid-write and leave an MP4 with no moov atom.
    $p = Start-Process -FilePath $Ffmpeg -ArgumentList @($ffArgs | ForEach-Object { '"' + $_ + '"' }) `
         -NoNewWindow -Wait -PassThru -RedirectStandardError $errFile -RedirectStandardOutput $outFile
    if ($p.ExitCode -ne 0) {
      Write-Host "ffmpeg failed (exit $($p.ExitCode)); see $errFile" -ForegroundColor Red
      exit 3
    }
  } finally {
    foreach ($h in $hidden) { [void][Cap]::ShowWindowAsync($h, 5) }
    [void][Cap]::SetForegroundWindow([Cap]::FindWindow('Shell_TrayWnd', $null))
  }
  Write-Host ("[rec ] master: " + (Get-Item $master).Length + ' bytes')
} else {
  if (-not (Test-Path $master)) { Write-Host "-SkipRecord given but no capture.mp4 in $OutDir" -ForegroundColor Red; exit 4 }
}

# ---- 2. period detection -----------------------------------------------------------
$graw = Join-Path $OutDir 'capture.gray'
Write-Host '[per ] extracting grey frames ...'
$gArgs = @('-hide_banner','-loglevel','error','-y','-i', $master, '-vf','scale=192:108,format=gray','-f','rawvideo','-pix_fmt','gray', $graw)
$p = Start-Process -FilePath $Ffmpeg -ArgumentList @($gArgs | ForEach-Object { '"' + $_ + '"' }) -NoNewWindow -Wait -PassThru `
     -RedirectStandardError (Join-Path $OutDir 'gray.stderr.log') -RedirectStandardOutput (Join-Path $OutDir 'gray.stdout.log')
if ($p.ExitCode -ne 0) { Write-Host 'grey extraction failed' -ForegroundColor Red; exit 5 }

$bytes = [System.IO.File]::ReadAllBytes($graw)
$fw = 192; $fh = 108; $fbytes = $fw * $fh
$count = [int][Math]::Floor($bytes.Length / $fbytes)
if ($count -lt 30) { Write-Host "capture too short ($count frames)" -ForegroundColor Red; exit 6 }
Write-Host ("[per ] $count frames")

$srcFps = [double]$Fps
if ($ffprobe) {
  $r = & $ffprobe -v error -select_streams v:0 -show_entries stream=avg_frame_rate -of csv=p=0 $master 2>$null
  $r = "$r".Trim()
  if ($r -match '^(\d+)/(\d+)$' -and [double]$matches[1] -gt 0 -and [double]$matches[2] -gt 0) {
    $srcFps = [double]$matches[1] / [double]$matches[2]
    Write-Host ("[per ] measured fps: " + [Math]::Round($srcFps, 2) + " (frames=" + $count + ")")
  }
}
# A desktop capture is variable-frame-rate: ddagrab drops frames now and then, so the
# declared rate and the real frame count disagree. Timestamps are still spread evenly over
# the clip, therefore the honest per-frame duration is duration/count, not 1/declaredFps.
$frameStep = 1.0 / $srcFps
if ($ffprobe) {
  $d = & $ffprobe -v error -show_entries format=duration -of csv=p=0 $master 2>$null
  $d = "$d".Trim()
  if ($d -match '^[0-9.]+$' -and [double]$d -gt 0 -and $count -gt 1) {
    $frameStep = [double]$d / $count
    Write-Host ("[per ] frame step: {0:N4}s from duration {1:N3}s / {2} frames" -f $frameStep, [double]$d, $count)
  }
}

$minPeriod = [int]([Math]::Max(30, [Math]::Round($MinPeriodSeconds / $frameStep)))
$maxPeriod = [int][Math]::Min($count - 2, [Math]::Round($count / 2))

# block-mean abs diff per candidate period
$results = @()
for ($per = $minPeriod; $per -le $maxPeriod; $per++) {
  $sum = 0.0; $n = 0
  for ($start = 0; $start + $per -lt $count; $start += 30) {
    $offA = $start * $fbytes
    $offB = ($start + $per) * $fbytes
    $acc = 0L
    for ($k = 0; $k -lt $fbytes; $k += 4) { $acc += [Math]::Abs([int]$bytes[$offA + $k] - [int]$bytes[$offB + $k]) }
    $sum += ($acc / [double]($fbytes / 4)); $n++
    if ($n -ge 6) { break }
  }
  if ($n -gt 0) { $results += [pscustomobject]@{ Period = $per; Mad = $sum / $n } }
}
$best = $results | Sort-Object Mad | Select-Object -First 1
Write-Host ''
$results | Sort-Object Mad | Select-Object -First 5 | ForEach-Object {
  Write-Host ("  period {0,5}  {1,6:N3}s  meanAbsDiff {2:N3}" -f $_.Period, ($_.Period * $frameStep), $_.Mad)
}
if (-not $best) { Write-Host 'no period found' -ForegroundColor Red; exit 7 }

# Flat minima: integer periods around the true one all fit, and ties can pick a period whose
# own length disagrees with its rendered duration. Prefer, among near-tied candidates, the one
# whose most likely real frame rate is closest to the nominal capture rate.
$tol = [Math]::Max(0.02, $best.Mad * 0.1)
$cands = @($results | Where-Object { $_.Mad -le ($best.Mad + $tol) })
$pick = $cands | Sort-Object @{ e = { [Math]::Abs(([Math]::Round(100 * $_.Period / ($_.Period * $frameStep)) / 100) - $Fps) } }, Mad |
  Select-Object -First 1
if (-not $pick) { $pick = $best }
Write-Host ''
Write-Host ("[per ] near-tied candidates: " + $cands.Count + " (within +" + [Math]::Round($tol, 3) + " of best)")
Write-Host ("[per ] chosen period: {0} frames = {1:N4}s  (=> {2:N1} fps)" -f $pick.Period, ($pick.Period * $frameStep), (1.0 / $frameStep))
Remove-Item $graw -Force -ErrorAction SilentlyContinue

# ---- 3. encode the loop ------------------------------------------------------------
$enc = @(
  '-hide_banner','-loglevel','warning','-y',
  '-i', $master,
  '-frames:v', "$($pick.Period)",
  '-an',
  '-vf', "scale=1920:1080:flags=lanczos,fps=${Fps}",
  '-c:v','libx264','-preset','slow','-crf',"$Crf",'-pix_fmt','yuv420p','-movflags','+faststart',
  $loop
)
Write-Host '[enc ] encoding loop ...'
$p = Start-Process -FilePath $Ffmpeg -ArgumentList @($enc | ForEach-Object { '"' + $_ + '"' }) -NoNewWindow -Wait -PassThru `
     -RedirectStandardError (Join-Path $OutDir 'encode.stderr.log') -RedirectStandardOutput (Join-Path $OutDir 'encode.stdout.log')
if ($p.ExitCode -ne 0) { Write-Host "encode failed (exit $($p.ExitCode))" -ForegroundColor Red; exit 8 }

$info = if ($ffprobe) { (& $ffprobe -v error -select_streams v:0 -show_entries stream=width,height,avg_frame_rate,nb_frames,duration -show_entries format=size,bit_rate -of default=noprint_wrappers=1 $loop 2>$null) -join ' | ' } else { '' }
Write-Host ("[enc ] " + $info)
Write-Host ("[enc ] loop: " + (Get-Item $loop).Length + ' bytes')

# seam still: first and last frame side by side
$seed = Join-Path $OutDir 'seam.stderr.log'
$vflt = "select='eq(n\,0)+eq(n\,$($pick.Period - 1))',scale=960:540,tile=2x1"
$sa = @('-hide_banner','-loglevel','error','-y','-i', $loop, '-vf', $vflt, '-fps_mode','passthrough', '-frames:v','1', $seam)
$p = Start-Process -FilePath $Ffmpeg -ArgumentList @($sa | ForEach-Object { '"' + $_ + '"' }) -NoNewWindow -Wait -PassThru `
     -RedirectStandardError (Join-Path $OutDir 'seam2.stderr.log') -RedirectStandardOutput (Join-Path $OutDir 'seam.stdout.log')
if (Test-Path $seam) { Write-Host ("[seam] side-by-side first/last frame: " + $seam) }

# ---- 4. what to do next ------------------------------------------------------------
Write-Host ''
Write-Host 'Next steps' -ForegroundColor Cyan
Write-Host '  1. Look at loop.mp4 (and the seam image). If the cut is visible, raise -Seconds and rerun'
Write-Host '     so more candidate periods are scanned, or raise -MinPeriodSeconds.'
Write-Host '  2. Copy it over the file the video server serves, e.g.:'
Write-Host '       Copy-Item $loop ''<assets>\wallpaper-1080p60.mp4'' -Force'
Write-Host '  3. RESTART the server: it reads the file into memory at startup.'
Write-Host '       Stop-Process -Id (Get-CimInstance Win32_Process -Filter "Name=''node.exe''" |'
Write-Host '         Where-Object { $_.CommandLine -like ''*wallpaper-server.mjs*'' }).ProcessId -Force'
Write-Host '       Start-ScheduledTask -TaskName ''DSH Wallpaper Video Server'''
Write-Host '  4. Reload the app window; the server must answer with cache-control: no-store.'
Write-Host ''
Write-Host ("done. outputs in " + $OutDir)
exit 0
