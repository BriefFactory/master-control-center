const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {DeskController} = require('../app/controller.cjs');
const {timestamp} = require('../app/normalize.cjs');
const {CodexBridge} = require('../app/bridge.cjs');

test('public default rejects a connection before desktop pipe discovery', async () => {
  let reads = 0;
  const previous = fs.readdir;
  fs.readdir = async () => { reads++; throw new Error('unexpected pipe discovery'); };
  try {
    await assert.rejects(new CodexBridge({callerThreadId:null}).connect(), /Configure a local caller/);
    assert.equal(reads, 0);
  } finally { fs.readdir = previous; }
});

test('invalid numeric timestamps remain unknown', () => {
  for (const value of [Infinity, -Infinity, NaN, Number.MAX_VALUE]) assert.equal(timestamp(value), null);
  assert.equal(timestamp(1), '1970-01-01T00:00:01.000Z');
});

test('corrupt delivery history blocks startup and preserves the original', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mcc-review-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  await fs.mkdir(path.join(root, 'data'));
  const file = path.join(root, 'data/dispatches.json');
  for (const raw of ['{', '{}', '[null]', '[{"id":"lost"}]']) {
    await fs.writeFile(file, raw);
    const controller = new DeskController({root, bridge:{call:() => {throw new Error('must not deliver');}}});
    await assert.rejects(controller.init(), /Delivery history could not be read/);
    assert.equal(await fs.readFile(file, 'utf8'), raw);
  }
});
