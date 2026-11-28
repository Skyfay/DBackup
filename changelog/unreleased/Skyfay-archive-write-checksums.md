### 🎨 Improvements

- **backup**: A backup takes the checksums of its archive while it writes it instead of reading the finished archive once more.

### 🧪 Tests

- **backup**: A test checks that the checksums taken while writing match the archive on disk for plain, compressed and encrypted archives.
