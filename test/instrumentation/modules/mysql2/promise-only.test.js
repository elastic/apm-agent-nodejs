/*
 * Copyright Elasticsearch B.V. and other contributors where applicable.
 * Licensed under the BSD 2-Clause License; you may not use this file except in
 * compliance with the BSD 2-Clause License.
 */

'use strict';

const path = require('path');
const semver = require('semver');
const { safeGetPackageVersion } = require('../../../_utils');
const mysql2Ver = safeGetPackageVersion('mysql2');
if (
  (semver.gte(mysql2Ver, '3.0.0') && semver.lt(process.version, '14.6.0')) ||
  // https://github.com/sidorares/node-mysql2/releases/tag/v3.17.2
  // added a dependency that breaks for nodejs <14.18
  (semver.gte(mysql2Ver, '3.17.2') && semver.lt(process.version, '14.18.0'))
) {
  console.log(
    `# SKIP mysql2@${mysql2Ver} does not support node ${process.version}`,
  );
  process.exit(0);
}
if (semver.lt(mysql2Ver, '3.11.5')) {
  console.log(`# SKIP mysql2@${mysql2Ver} < 3.11.5`);
  process.exit(0);
}

const agent = require('../../../..').start({
  serviceName: 'test',
  secretToken: 'test',
  captureExceptions: false,
  metricsInterval: 0,
  centralConfig: false,
  disableSend: true,
});

const mysql = require('mysql2/promise');
const test = require('tape');

test('mysql2/promise-only import instruments query and execute without loading mysql2', async function (t) {
  const spans = [];
  const origEnd = agent._instrumentation.addEndedSpan;
  agent._instrumentation.addEndedSpan = function (span) {
    spans.push(span);
    return origEnd.apply(this, arguments);
  };
  t.teardown(function () {
    agent._instrumentation.addEndedSpan = origEnd;
  });

  // Verify the main 'mysql2' entrypoint was not loaded.
  const mainLoaded = Object.keys(require.cache).some((k) =>
    k.split(path.sep).join('/').endsWith('/mysql2/index.js'),
  );
  t.equal(mainLoaded, false, 'mysql2/index.js should not be in require.cache');

  // Obtain BaseConnection from require.cache (loaded transitively by mysql2/promise).
  const baseConnKey = Object.keys(require.cache).find((k) =>
    k.split(path.sep).join('/').endsWith('/mysql2/lib/base/connection.js'),
  );
  t.ok(baseConnKey, 'mysql2/lib/base/connection.js should be in require.cache');
  const BaseConnection = require.cache[baseConnKey].exports;

  const fakeConn = Object.create(BaseConnection.prototype);
  fakeConn.config = {
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    database: 'testdb',
  };
  fakeConn.addCommand = function (cmd) {
    if (typeof cmd.onResult === 'function') {
      process.nextTick(() => cmd.onResult(null, [], []));
    }
    return cmd;
  };

  const pool = mysql.createPool({
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    database: 'testdb',
  });

  const tx = agent.startTransaction('mysql2-promise-only', 'request');
  await new Promise((resolve, reject) => {
    fakeConn.query('SELECT 1', (err) => (err ? reject(err) : resolve()));
  });
  await new Promise((resolve, reject) => {
    fakeConn.execute('SELECT 2', (err) => (err ? reject(err) : resolve()));
  });
  tx.end();
  await pool.end();

  t.equal(spans.length, 2, 'should capture 2 db.mysql spans');
  if (spans.length === 2) {
    t.equal(spans[0].type, 'db');
    t.equal(spans[0].subtype, 'mysql');
    t.equal(spans[0].action, 'query');
    t.equal(spans[0].name, 'SELECT');
    t.equal(spans[1].type, 'db');
    t.equal(spans[1].subtype, 'mysql');
    t.equal(spans[1].action, 'query');
    t.equal(spans[1].name, 'SELECT');
  }

  // Also verify that subsequently requiring 'mysql2' does not double-wrap.
  require('mysql2');
  spans.length = 0;
  const tx2 = agent.startTransaction('mysql2-after-promise', 'request');
  await new Promise((resolve, reject) => {
    fakeConn.query('SELECT 3', (err) => (err ? reject(err) : resolve()));
  });
  tx2.end();
  t.equal(spans.length, 1, 'should not double-wrap after requiring mysql2');

  t.end();
});
