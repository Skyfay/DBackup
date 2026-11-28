### 🔒 Security

- **credentials**: The SSH test of a source no longer sends a saved SSH login to another SSH host when its form names direct mode, so someone who only manages sources cannot reach the SSH login of a destination that way. Thanks @nezirer ([GHSA-g2c4-rrm2-xcj9](https://github.com/Skyfay/DBackup/security/advisories/GHSA-g2c4-rrm2-xcj9))

### 🧪 Tests

- **credentials**: A lint guard refuses code that switches the mode of a config after the check of its saved login.
