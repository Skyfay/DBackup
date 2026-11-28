### 🔒 Security

- **explorer**: The table browser reads only the databases and tables the explorer lists, so `sources:read` no longer reaches system schemas like `mysql.global_priv` with the password hashes of the database accounts. PostgreSQL reads a table by its schema, never one of `pg_catalog` like `pg_authid`. Thanks @nezirer ([GHSA-jqm8-vf23-56m9](https://github.com/Skyfay/DBackup/security/advisories/GHSA-jqm8-vf23-56m9))
