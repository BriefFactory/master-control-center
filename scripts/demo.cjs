'use strict';
const path = require('node:path');
const sample = require('../tests/fixtures/portfolio-state-v1.valid.json');
const {definitions, readProject} = require('../app/portfolio.cjs');

readProject(definitions[0], {
  now: Date.parse(sample.generated_at) + 60000,
  sourcePath: path.join(__dirname, '../tests/fixtures/portfolio-state-v1.valid.json'),
}).then(result => console.log(JSON.stringify({
  synthetic: true, clock: result.checkedAt, status: result.status,
  health: result.health, tasks: result.tasks.length,
}, null, 2))).catch(error => { console.error(error.message); process.exitCode = 1; });
