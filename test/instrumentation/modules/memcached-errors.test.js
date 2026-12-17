/*
 * Copyright Elasticsearch B.V. and other contributors where applicable.
 * Licensed under the BSD 2-Clause License; you may not use this file except in
 * compliance with the BSD 2-Clause License.
 */

'use strict';

// Memcached isn't supported on Windows
if (process.platform === 'win32') {
  console.log('# SKIP memcached does not support Windows');
  process.exit();
}

const agent = require('../../..').start({
  serviceName: 'test-memcached-errors',
  captureExceptions: false,
  metricsInterval: '0s',
  centralConfig: false,
  cloudProvider: 'none',
  spanCompressionEnabled: false,
});

const net = require('net');
const test = require('tape');

const mockClient = require('../../_mock_http_client');

// This test does not need a memcached server: it points the client at a port
// where nothing is listening, so every command fails with a connection error.
test('memcached command errors are captured and set span outcome', function (t) {
  getUnusedPort((port) => {
    resetAgent(function (data) {
      t.strictEqual(data.transactions.length, 1, 'one transaction');
      t.strictEqual(data.spans.length, 1, 'one span');
      t.strictEqual(data.spans[0].name, 'memcached.get');
      t.strictEqual(
        data.spans[0].outcome,
        'failure',
        'span.outcome is failure',
      );
      t.strictEqual(data.errors.length, 1, 'one error captured');
      t.strictEqual(
        data.errors[0].parent_id,
        data.spans[0].id,
        'error is a child of the span',
      );
      t.end();
    });

    const Memcached = require('memcached');
    const cache = new Memcached(`127.0.0.1:${port}`, {
      retries: 0,
      timeout: 500,
      reconnect: 100,
      failures: 0,
    });
    agent.startTransaction('myTrans');
    cache.get('foo', (err) => {
      t.ok(err, 'callback received an error');
      agent.endTransaction();
      cache.end();
      agent.flush();
    });
  });
});

function getUnusedPort(cb) {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1', () => {
    const port = srv.address().port;
    srv.close(() => cb(port));
  });
}

function resetAgent(cb) {
  agent._instrumentation.testReset();
  agent._apmClient = mockClient(3, cb);
}
