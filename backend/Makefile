.PHONY: help db-create db-init db-check backup-db backup-rustfs

help:
	@echo Backend Database & Backup Commands
	@echo ----------------------------------------------------------------
	@echo make db-create      - Create PostgreSQL database if not exists
	@echo make db-init        - Safely initialize a fresh empty database from schema.sql
	@echo make db-check       - Verify database schema state without making changes
	@echo make backup-db      - Run encrypted PostgreSQL backup
	@echo make backup-rustfs  - Run RustFS object storage backup

db-create:
	node scripts/create-db.js

db-init:
	node src/database/initialize.js

db-check:
	node src/database/initialize.js --check

backup-db:
	node scripts/backup-postgres.js

backup-rustfs:
	node scripts/backup-rustfs.js
