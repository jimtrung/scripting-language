.PHONY: help up up-all down down-all new force status db-create migrate-up migrate-up-all migrate-down migrate-down-all migrate-new migrate-force migrate-status

NAME ?= migration
VERSION ?= $(version)

help:
	@echo Music Streaming Platform - Monorepo Database Commands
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
	npm --prefix backend run migrate:up

up-all:
	npm --prefix backend run migrate:up-all

down:
	npm --prefix backend run migrate:down

down-all:
	npm --prefix backend run migrate:down-all

new:
	npm --prefix backend run migrate:new $(or $(name),$(NAME))

force:
	npm --prefix backend run migrate:force $(or $(version),$(name),$(VERSION))

status:
	npm --prefix backend run migrate:status

db-create:
	npm --prefix backend run db:create

# Aliases with migrate- prefix
migrate-up: up
migrate-up-all: up-all
migrate-down: down
migrate-down-all: down-all
migrate-new: new
migrate-force: force
migrate-status: status
