#!/bin/sh
set -eu

npm run migrate
npm run seed
exec node --experimental-strip-types --disable-warning=ExperimentalWarning src/index.ts
