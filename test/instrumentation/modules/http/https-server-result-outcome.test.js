/*
 * Copyright Elasticsearch B.V. and other contributors where applicable.
 * Licensed under the BSD 2-Clause License; you may not use this file except in
 * compliance with the BSD 2-Clause License.
 */

'use strict';

// Test that an incoming HTTPS request gets `transaction.result` and
// `transaction.outcome` set, as for incoming HTTP requests.
//
// Note: this test deliberately does *not* `require('http')`. An `https.Server`
// responds with `http.ServerResponse` instances, and the "http" module's
// `writeHead` shim, which sets the result and outcome, has to be installed by
// the "https" instrumentation when only "https" is loaded.

const fs = require('fs');
const path = require('path');

const agent = require('../../../..').start({
  serviceName: 'test-https-server-result-outcome',
  breakdownMetrics: false,
  captureExceptions: false,
  metricsInterval: 0,
  centralConfig: false,
  cloudProvider: 'none',
  spanStackTraceMinDuration: 0, // Always have span stacktraces.
});

const https = require('https');

const test = require('tape');

const mockClient = require('../../../_mock_http_client');

const tlsOpts = {
  cert: fs.readFileSync(
    path.resolve(__dirname, '../../../fixtures/certs/cert.pem'),
  ),
  key: fs.readFileSync(
    path.resolve(__dirname, '../../../fixtures/certs/key.pem'),
  ),
};

const cases = [
  { statusCode: 200, result: 'HTTP 2xx', outcome: 'success' },
  { statusCode: 404, result: 'HTTP 4xx', outcome: 'success' },
  { statusCode: 500, result: 'HTTP 5xx', outcome: 'failure' },
];

cases.forEach(function ({ statusCode, result, outcome }) {
  test(`https.createServer sets transaction result and outcome (${statusCode})`, function (t) {
    resetAgent(function (data) {
      t.strictEqual(data.transactions.length, 1, 'has one transaction');
      const trans = data.transactions[0];
      t.strictEqual(trans.result, result, `transaction.result is "${result}"`);
      t.strictEqual(
        trans.outcome,
        outcome,
        `transaction.outcome is "${outcome}"`,
      );
      t.end();
    });

    const server = https.createServer(tlsOpts, function (req, res) {
      res.writeHead(statusCode);
      res.end();
    });

    server.listen(function () {
      const port = server.address().port;
      https.get(
        { host: 'localhost', port, rejectUnauthorized: false },
        function (res) {
          res.resume();
          res.on('end', function () {
            server.close();
          });
        },
      );
    });
  });
});

function resetAgent(cb) {
  agent._instrumentation.testReset();
  agent._apmClient = mockClient(1, cb);
  agent.captureError = function (err) {
    throw err;
  };
}
