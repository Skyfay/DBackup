### 🐛 Bug Fixes

- **SMB**: Failed directory creation now reports the actual Samba status before upload and leaves the failed folder out of the session cache, including errors returned with exit code zero.
