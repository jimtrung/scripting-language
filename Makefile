.PHONY: help db-create db-init db-check backup-db backup-rustfs

help:
	@echo Music Streaming Platform - Monorepo Database & Backup Commands
	@echo ----------------------------------------------------------------
	@echo make db-create      - Create PostgreSQL database if not exists
	@echo make db-init        - Safely initialize a fresh empty database from schema.sql
	@echo make db-check       - Verify database schema state without making changes
	@echo make backup-db      - Run encrypted PostgreSQL backup
	@echo make backup-rustfs  - Run RustFS object storage backup

db-create:
	npm --prefix backend run db:create

db-init:
	npm --prefix backend run db:init

db-check:
	npm --prefix backend run db:check

backup-db:
	npm --prefix backend run backup:postgres

backup-rustfs:
	npm --prefix backend run backup:rustfs
