# Sends keys to the foreground window (a native message box): $args[0], e.g. {ENTER} or {ESC}.
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait($args[0])
