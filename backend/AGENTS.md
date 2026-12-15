# AGENTS.md

## Production data: NestJS Observe

This app reports its traces, errors, logs and metrics to [NestJS Observe](https://observe.nestjs.com) through `ObserveModule` in `src/app.module.js`. Its key pair comes from `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in `.env`, which `npx @nestjs/observe link` writes.

When a task depends on how the app behaves in production - an error users hit, a slow endpoint, a failing job, whether a release made things worse - work from that data, not from the code alone:

- The Observe MCP server answers those questions directly: errors with their traces and logs, slow operations, jobs, and what a release changed (`find_regressions`, `diff_release`). It is included on the Pro plan and above. In Claude Code: `claude mcp add observe --transport http https://observe-api.nestjs.com/mcp`, and the client opens a browser to approve. Other clients: https://www.observe.nestjs.com/documentation/mcp
- Without it, the user can open the request or error in the Observe dashboard and click **Copy agent prompt**, which hands over that page's trace, stack and logs as text.

## Database Access: Pure Sequelize ORM & SQL Injection Prevention

All backend services, controllers, guards, and jobs **must** use pure Sequelize ORM models (`src/database/models/index.js`) and `withOrmTransaction` (`src/database/orm.js`):

- **New services & features:** Always use Sequelize models exported from `../database/models` (`User`, `Track`, `Artist`, `Playlist`, `UserSubscription`, `Payment`, etc.) and `Op`, `isUuid`, `withOrmTransaction` from `../database/orm`. If you add a new table to `src/database/schema.sql`, define its Sequelize model and associations in `src/database/models/index.js` and assert it in `src/database/orm.spec.js`.
- **No raw SQL / no `pg` / no `database/pool` in application code:** Never import `pg` or `../database/pool`, and never call `sequelize.query()` outside `src/database/`.
- **Automated guard:** `src/database/orm-guard.spec.js` enforces these rules across all `src/**/*.js` files in Jest. Run `npm test -- --testPathIgnorePatterns=auth.integration.spec.js` to verify.
