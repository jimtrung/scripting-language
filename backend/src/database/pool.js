import { sequelize, withOrmTransaction } from './orm';
import { models } from './models';

export { sequelize, models };

/**
 * Execute a parameterized query through Sequelize ORM's managed PostgreSQL pool.
 * Returns a `{ rows, rowCount }` object for compatibility with existing services.
 */
export async function query(text, params = [], options = {}) {
  const [rows, metadata] = await sequelize.query(text, {
    bind: Array.isArray(params) && params.length > 0 ? params : undefined,
    raw: true,
    transaction: options.transaction,
  });

  const normalizedRows = Array.isArray(rows) ? rows : [];
  const rowCount =
    metadata && typeof metadata.rowCount === 'number'
      ? metadata.rowCount
      : normalizedRows.length;

  return { rows: normalizedRows, rowCount };
}

/**
 * Run a unit of work inside a Sequelize-managed ACID transaction.
 * Passes a transaction-scoped client (`{ query, transaction }`) to `work`.
 */
export async function withTransaction(work) {
  return withOrmTransaction(async (transaction) => {
    const txClient = {
      transaction,
      query: (text, params = []) => query(text, params, { transaction }),
    };
    return work(txClient);
  });
}

export function isUuid(value) {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}
