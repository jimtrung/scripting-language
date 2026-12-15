import { Sequelize, DataTypes, Op, QueryTypes } from 'sequelize';

function createSequelizeInstance() {
  const commonOptions = {
    dialect: 'postgres',
    logging: process.env.SQL_LOGGING === 'true' ? console.log : false,
    pool: {
      max: Number.parseInt(process.env.DB_POOL_MAX || '20', 10),
      min: 0,
      acquire: 30000,
      idle: 10000,
    },
    define: {
      underscored: true,
      freezeTableName: true,
    },
  };

  if (process.env.DATABASE_URL) {
    return new Sequelize(process.env.DATABASE_URL, commonOptions);
  }

  return new Sequelize(
    process.env.DB_NAME || 'scripting-language',
    process.env.DB_USERNAME || 'postgres',
    process.env.DB_PASSWORD || '',
    {
      ...commonOptions,
      host: process.env.DB_HOST || 'localhost',
      port: Number.parseInt(process.env.DB_PORT || '5432', 10),
    },
  );
}

export const sequelize = createSequelizeInstance();

export { Sequelize, DataTypes, Op, QueryTypes };

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Execute work inside a managed Sequelize database transaction.
 */
export async function withOrmTransaction(work) {
  return sequelize.transaction(async (transaction) => work(transaction));
}

export async function checkOrmConnection() {
  await sequelize.authenticate();
  return true;
}
