# Run a program inside a job whose CPU use is capped at 1/$Slow of one core. Children inherit the cap.
# DevTools throttling does not reach workers, so the cap has to come from the operating system.
param([string]$Exe, [double]$Slow, [string]$ArgFile)
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Job {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j, int c, uint[] i, int l);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  public static void Cap(uint rate) {
    IntPtr j = CreateJobObject(IntPtr.Zero, null);
    // 15 = JobObjectCpuRateControlInformation, 5 = ENABLE | HARD_CAP, rate in 1/100 % of the whole machine
    if (!SetInformationJobObject(j, 15, new uint[]{5, rate}, 8)) throw new Exception("rate " + Marshal.GetLastWin32Error());
    if (!AssignProcessToJobObject(j, GetCurrentProcess())) throw new Exception("assign " + Marshal.GetLastWin32Error());
  }
}
'@
[Job]::Cap([uint32][math]::Round(10000 / [Environment]::ProcessorCount / $Slow))
$p = Start-Process -FilePath $Exe -ArgumentList (Get-Content $ArgFile) -PassThru -WindowStyle Hidden
$p.WaitForExit()
