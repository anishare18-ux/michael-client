# Measures CPU and memory of a running Michael CLIENT instance, including its WebView2
# child processes. WebView2 runs the UI in separate msedgewebview2.exe processes,
# so counting only "Michael CLIENT.exe" would under-report real usage.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\measure.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\measure.ps1 -Seconds 20 -Json
#
# Notes:
#   * CPU is reported both as % of one logical core and as % of all logical cores.
#   * Working set sums shared pages, so it overestimates real RAM usage when
#     WebView2 processes share memory. Private bytes is closer to Task Manager's
#     private working set. Both are printed for honest comparison.

[CmdletBinding()]
param(
    [ValidateRange(1, 600)]
    [int]$Seconds = 10,
    [string]$ProcessName = "Michael CLIENT",
    [switch]$Json
)

$ErrorActionPreference = "Stop"

function Get-FamilyIds {
    param([string]$Name)
    $all = @(Get-CimInstance Win32_Process)
    $rootName = $Name
    if (-not $rootName.ToLowerInvariant().EndsWith(".exe")) { $rootName = "$rootName.exe" }
    $ids = New-Object 'System.Collections.Generic.HashSet[int]'
    foreach ($p in $all) {
        if ($p.Name -ieq $rootName) { [void]$ids.Add([int]$p.ProcessId) }
    }
    if ($ids.Count -eq 0) { return $ids }
    $changed = $true
    while ($changed) {
        $changed = $false
        foreach ($p in $all) {
            $parent = [int]$p.ParentProcessId
            $pidValue = [int]$p.ProcessId
            if ($ids.Contains($parent) -and -not $ids.Contains($pidValue)) {
                [void]$ids.Add($pidValue)
                $changed = $true
            }
        }
    }
    return $ids
}

function Get-Snapshot {
    param([System.Collections.Generic.HashSet[int]]$Ids)
    $cpu = 0.0
    $workingSet = 0.0
    $privateBytes = 0.0
    $details = @()
    foreach ($processId in $Ids) {
        $proc = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($null -eq $proc) { continue }
        try { $cpu += $proc.TotalProcessorTime.TotalSeconds } catch { }
        try { $workingSet += [double]$proc.WorkingSet64 } catch { }
        try { $privateBytes += [double]$proc.PrivateMemorySize64 } catch { }
        try {
            $details += [pscustomobject]@{
                pid          = $proc.Id
                name         = $proc.ProcessName
                workingSetMB = [Math]::Round($proc.WorkingSet64 / 1MB, 1)
                privateMB    = [Math]::Round($proc.PrivateMemorySize64 / 1MB, 1)
            }
        } catch { }
        $proc.Dispose()
    }
    return [pscustomobject]@{
        CpuSeconds   = $cpu
        WorkingSet   = $workingSet
        PrivateBytes = $privateBytes
        Processes    = $details
    }
}

$family = Get-FamilyIds -Name $ProcessName
if ($family.Count -eq 0) {
    Write-Error "Process '$ProcessName' is not running. Start Michael CLIENT and run the script again."
    exit 2
}

$logicalCores = [Environment]::ProcessorCount
$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$previous = Get-Snapshot -Ids $family
$previousAt = 0.0

$samples = @()
for ($i = 0; $i -lt $Seconds; $i++) {
    Start-Sleep -Milliseconds 1000
    $now = Get-Snapshot -Ids $family
    if ($now.Processes.Count -eq 0) {
        # The app was closed during measurement.
        break
    }
    $elapsed = ($stopwatch.Elapsed.TotalSeconds - $previousAt)
    if ($elapsed -le 0) { $elapsed = 1.0 }
    $deltaCpu = [Math]::Max(0.0, $now.CpuSeconds - $previous.CpuSeconds)
    $samples += [pscustomobject]@{
        cpuOneCorePct = [Math]::Round(($deltaCpu / $elapsed) * 100.0, 2)
        cpuAllCoresPct = [Math]::Round(($deltaCpu / ($elapsed * $logicalCores)) * 100.0, 2)
        workingSetMB = [Math]::Round($now.WorkingSet / 1MB, 1)
        privateMB = [Math]::Round($now.PrivateBytes / 1MB, 1)
        processes = $now.Processes.Count
    }
    $previous = $now
    $previousAt = $stopwatch.Elapsed.TotalSeconds
}

if ($samples.Count -eq 0) {
    Write-Error "No samples were collected. Is Michael CLIENT still running?"
    exit 3
}

function Measure-Average {
    param($Values)
    $sum = 0.0
    foreach ($v in $Values) { $sum += [double]$v }
    return [Math]::Round($sum / [double]$Values.Count, 2)
}
function Measure-Maximum {
    param($Values)
    $max = [double]$Values[0]
    foreach ($v in $Values) { if ([double]$v -gt $max) { $max = [double]$v } }
    return [Math]::Round($max, 2)
}

$summary = [pscustomobject]@{
    timestamp            = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    durationSeconds      = [Math]::Round($stopwatch.Elapsed.TotalSeconds, 1)
    samples              = $samples.Count
    processName          = $ProcessName
    logicalCores         = $logicalCores
    processes            = $previous.Processes.Count
    cpuOneCoreAvgPct     = Measure-Average ($samples | ForEach-Object { $_.cpuOneCorePct })
    cpuOneCorePeakPct    = Measure-Maximum ($samples | ForEach-Object { $_.cpuOneCorePct })
    cpuAllCoresAvgPct    = Measure-Average ($samples | ForEach-Object { $_.cpuAllCoresPct })
    workingSetAvgMB      = Measure-Average ($samples | ForEach-Object { $_.workingSetMB })
    workingSetPeakMB     = Measure-Maximum ($samples | ForEach-Object { $_.workingSetMB })
    privateAvgMB         = Measure-Average ($samples | ForEach-Object { $_.privateMB })
    privatePeakMB        = Measure-Maximum ($samples | ForEach-Object { $_.privateMB })
    breakdown            = @($previous.Processes | Sort-Object workingSetMB -Descending)
}

if ($Json) {
    $summary | ConvertTo-Json -Depth 5
    exit 0
}

Write-Host "Michael CLIENT CPU / RAM measurement"
Write-Host ("  Time: {0}   Duration: {1} s   Samples: {2}   Logical CPUs: {3}" -f $summary.timestamp, $summary.durationSeconds, $summary.samples, $summary.logicalCores)
Write-Host ("  Processes: {0} (Michael CLIENT.exe + child WebView2/helpers)" -f $summary.processes)
Write-Host ("  CPU: avg {0} % of one core ({1} % of all cores), peak {2} % of one core" -f $summary.cpuOneCoreAvgPct, $summary.cpuAllCoresAvgPct, $summary.cpuOneCorePeakPct)
Write-Host ("  Working set (sum): avg {0} MB, peak {1} MB" -f $summary.workingSetAvgMB, $summary.workingSetPeakMB)
Write-Host ("  Private bytes (sum): avg {0} MB, peak {1} MB" -f $summary.privateAvgMB, $summary.privatePeakMB)
Write-Host "  Processes at the end of measurement:"
foreach ($p in $summary.breakdown) {
    Write-Host ("    {0,-22} PID {1,-6} WS {2,7} MB   Private {3,7} MB" -f $p.name, $p.pid, $p.workingSetMB, $p.privateMB)
}
