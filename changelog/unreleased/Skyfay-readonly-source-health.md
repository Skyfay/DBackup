### 🐛 Bug Fixes

- **storage**: A directory source on a read-only mount or with a read-only login no longer turns offline in the health check or fails Test connection. Both check a source for read access alone and write no test file there. ([#200](https://github.com/Skyfay/DBackup/issues/200))

### 📝 Documentation

- **wiki**: Added a note on read-only directory sources to the file backups guide.
