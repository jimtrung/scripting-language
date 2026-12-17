import fs from 'fs';
import path from 'path';

const SRC_ROOT = path.resolve(process.cwd(), 'src');

function collectSourceFiles(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(fullPath, results);
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.js') &&
      !entry.name.endsWith('.spec.js')
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

function toRelPath(absPath) {
  return path.relative(SRC_ROOT, absPath).replace(/\\/g, '/');
}

describe('Backend ORM & SQL Injection Static Guard', () => {
  const sourceFiles = collectSourceFiles(SRC_ROOT);

  it('discovers backend source files to audit', () => {
    expect(sourceFiles.length).toBeGreaterThan(20);
  });

  it('forbids direct pg driver imports outside database/initialize.js', () => {
    const ALLOWED_PG_FILES = new Set(['database/initialize.js']);
    const violations = [];

    for (const file of sourceFiles) {
      const rel = toRelPath(file);
      if (ALLOWED_PG_FILES.has(rel)) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (
        /\bfrom\s+['"]pg['"]/.test(content) ||
        /\brequire\(\s*['"]pg['"]\s*\)/.test(content)
      ) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids importing raw SQL pool.js in application services, controllers, and guards', () => {
    const ALLOWED_POOL_IMPORTERS = new Set([
      'database/analytics-schema.js',
      'database/messaging-schema.js',
      'database/reporting-schema.js',
    ]);
    const violations = [];

    for (const file of sourceFiles) {
      const rel = toRelPath(file);
      if (ALLOWED_POOL_IMPORTERS.has(rel)) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/\bfrom\s+['"](?:\.\.?\/)+database\/pool['"]/.test(content) || /\bfrom\s+['"]\.\/pool['"]/.test(content)) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids calling sequelize.query() directly outside database/orm.js and database/pool.js', () => {
    const ALLOWED_DIRECT_SEQUELIZE_QUERY = new Set([
      'database/orm.js',
      'database/pool.js',
    ]);
    const violations = [];

    for (const file of sourceFiles) {
      const rel = toRelPath(file);
      if (ALLOWED_DIRECT_SEQUELIZE_QUERY.has(rel)) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/\bsequelize\.query\s*\(/.test(content)) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids string concatenation inside query() or sequelize.query() calls', () => {
    const violations = [];
    const concatPattern =
      /\b(?:sequelize\.query|client\.query|query)\(\s*(?:(?:['"][^'"]*['"]|`[^`]*`)\s*\+\s*[a-zA-Z_$]|[a-zA-Z_$][\w.]*\s*\+\s*['"`])/;

    for (const file of sourceFiles) {
      const rel = toRelPath(file);
      const content = fs.readFileSync(file, 'utf8');
      if (concatPattern.test(content)) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids direct interpolation of user/request input into SQL template literals', () => {
    const violations = [];
    const sqlKeywords = /\b(SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i;
    const untrustedInterp =
      /\$\{\s*(?:req|request|body|headers|cookies|userId|email|username|password|token|search|q|filter|input|params\.(?!length\b))\b/;

    for (const file of sourceFiles) {
      const rel = toRelPath(file);
      const content = fs.readFileSync(file, 'utf8');
      const templateLiterals = content.match(/`[\s\S]*?`/g) || [];
      for (const tpl of templateLiterals) {
        if (sqlKeywords.test(tpl) && untrustedInterp.test(tpl)) {
          violations.push(`${rel}: ${tpl.slice(0, 120).replace(/\s+/g, ' ')}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
