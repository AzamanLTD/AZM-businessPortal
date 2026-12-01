// e2e/real/no-rate-limit.cjs
// =============================================================================
// For a LOCAL test backend only, started with
//   NODE_OPTIONS=--require=<this file> node server.js
// so the real-backend suite (npm run test:real) can open every page.
//
// Why: the backend mounts its money-route limiter (10 a minute per person) on
// the whole /api/business-os path, twice (src/routes/index.js:148 and :150),
// and its general limiter (60 a minute per address) three times (:149, :151,
// :152). Every Business OS request is counted twice against the first: a
// person gets five Business OS requests a minute, then 429 for the rest of
// it, and most portal pages ask for more than five on opening. With that in
// place no page can be tested; it is reported as a server fault. This turns
// every express-rate-limit limiter into a pass-through. It changes nothing
// on disk and is never for a shared or live server.
// =============================================================================

const Module = require('module');

const load = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  const real = load.call(this, request, parent, isMain);
  if (request !== 'express-rate-limit') return real;
  const pass = () => (req, res, next) => next();
  return Object.assign(pass, real, { default: pass, rateLimit: pass, ipKeyGenerator: real.ipKeyGenerator });
};
