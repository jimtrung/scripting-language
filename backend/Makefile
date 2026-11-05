.PHONY: help up up-all down down-all new force status db-create migrate-up migrate-up-all migrate-down migrate-down-all migrate-new migrate-force migrate-status

NAME ?= migration
VERSION ?= $(version)

help:
	@echo Database Migration Commands
	@echo --------------------------------------------------------
	@echo make up                 - Apply 1 pending migration step
	@echo make up-all             - Apply ALL pending migrations
	@echo make down               - Roll back 1 migration step
	@echo make down-all           - Roll back ALL migrations to beginning
	@echo make new name=my_mig    - Create a new SQL migration file
	@echo make force version=0018 - Mark or force a migration version
	@echo make status             - Check migration status (dry-run)
	@echo make db-create          - Create PostgreSQL database if not exists

up:
	npx node-pg-migrate --envPath .env up $(or $(step),1)

up-all:
	npx node-pg-migrate --envPath .env up

down:
	npx node-pg-migrate --envPath .env down $(or $(step),1)

down-all:
	npx node-pg-migrate --envPath .env down 0

new:
	npx node-pg-migrate --envPath .env create -j sql --migration-filename-format index $(or $(name),$(NAME))

force:
	node scripts/force-migration.js $(or $(version),$(name),$(VERSION))

status:
	npx node-pg-migrate --envPath .env --dry-run up

db-create:
	node scripts/create-db.js

# Aliases with migrate- prefix
migrate-up: up
migrate-up-all: up-all
migrate-down: down
migrate-down-all: down-all
migrate-new: new
migrate-force: force
migrate-status: status
