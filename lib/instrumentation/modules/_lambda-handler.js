/*
 * Copyright Elasticsearch B.V. and other contributors where applicable.
 * Licensed under the BSD 2-Clause License; you may not use this file except in
 * compliance with the BSD 2-Clause License.
 */

'use strict';

const propwrap = require('../../propwrap');

/**
 * Return a patch handler, `function (module, agent, options)`, that will patch
 * the Lambda handler function at the given property path.
 *
 * For example, a Lambda _HANDLER=index.handler indicates that a file "index.js"
 * has a `handler` export that is the Lambda handler function. In this case
 * `module` will be the imported "index.js" module and `propPath` will be
 * "handler".
 */
function createLambdaPatcher(propPath) {
  return function lambdaHandlerPatcher(
    module,
    agent,
    { enabled, isImportMod },
  ) {
    if (!enabled) {
      return module;
    }

    if (isImportMod) {
      // With ESM we must modify the module properties in-place. ESM wrapping
      // does not allow returning a new module object (as is done in the
      // propwrap technique below).

      // First walk possible dotted-parts of the `_HANDLER` to the handler
      // function.
      const parts = propPath.split('.');
      let namespace = module;
      for (let i = 0; i < parts.length - 1; i++) {
        const key = parts[i];
        const val = namespace[key];
        if (!val || typeof val !== 'object') {
          agent.logger.warn(
            'cannot wrap lambda handler at "%s": value at index %d (%s) is not an object',
            propPath,
            i,
            key,
          );
          return;
        }
        namespace = val;
      }

      // Then wrap the handler.
      const lastPart = parts[parts.length - 1];
      namespace[lastPart] = agent.lambda(namespace[lastPart]);

      return;
    }

    // CommonJS.
    try {
      const newMod = propwrap.wrap(module, propPath, (orig) => {
        return agent.lambda(orig);
      });
      return newMod;
    } catch (wrapErr) {
      agent.logger.warn('could not wrap lambda handler: %s', wrapErr);
      return module;
    }
  };
}

module.exports = {
  createLambdaPatcher,
};
