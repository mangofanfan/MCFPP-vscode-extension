param([Parameter(Mandatory=$true)][int]$WindowProcess, [Parameter(Mandatory=$true)][string]$OutputImage)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class CaptureWindow {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][CaptureWindow]::SetProcessDPIAware()
$window = (Get-Process -Id $WindowProcess).MainWindowHandle
if ($window -eq [IntPtr]::Zero) { throw 'The probe process has no visible workbench window.' }
$bounds = New-Object CaptureWindow+Rect
if (![CaptureWindow]::GetWindowRect($window, [ref]$bounds)) { throw 'Cannot locate the workbench window.' }
$bitmap = New-Object System.Drawing.Bitmap ($bounds.Right - $bounds.Left), ($bounds.Bottom - $bounds.Top)
try {
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
        $dc = $graphics.GetHdc()
        try {
            if (![CaptureWindow]::PrintWindow($window, $dc, 2)) { throw 'Cannot capture the workbench.' }
        } finally { $graphics.ReleaseHdc($dc) }
    } finally { $graphics.Dispose() }
    $bitmap.Save($OutputImage, [Drawing.Imaging.ImageFormat]::Png)
} finally { $bitmap.Dispose() }
