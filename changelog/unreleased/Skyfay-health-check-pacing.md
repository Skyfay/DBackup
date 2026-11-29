### ✨ Features

- **health checks**: A connection can set how often it is checked in the Behavior part of its form, or follow the new setting under General.
- **health checks**: Each connection is checked at a second of its own between second 5 and 30 of the minute, which can be changed or switched off under General.

### 🔄 Changed

- **health checks**: A connection that passed its last check is checked every 5 minutes instead of every minute, and one that failed still every minute until it answers again. This cuts the SSH logins of sources over SSH by four fifths.

### 📝 Documentation

- **SSH mode**: The guide recommends a login of its own for DBackup instead of `root`, or `loginctl enable-linger`, since systemd stops the user manager of the login after every health check.
