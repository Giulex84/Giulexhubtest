'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { syntheticReport } = require('./measurement-fixture.cjs');
const date = (d) => '2026-12-' + String(d).padStart(2, '0');
const row = (report, d) => report.find(({ day }) => day === date(d));
const event = (id, type, flags = {}) => ({ day: date(2), id, type, serverCommitted: true, replay: false, ...flags });
const login = (day, id) => ({ day: date(day), id });
const base = () => ({start: date(1), today: date(10), covered: new Set(Array.from({ length: 10 }, (_, i) => date(i+1))), daily: [], logins: [], eligibleFirstSeen: new Map()});

test('Daily deduplicates retries, only counts genuine free committed actions, and never counts orphan completions', () => {
  const b = base();
  b.daily = [event('fixture-a','completion'), event('fixture-a','start'), event('fixture-a','start'), event('fixture-a','completion'),
    event('fixture-b','start',{replay:true}), event('fixture-c','start',{serverCommitted:false}), event('fixture-d','completion'),
    event('fixture-e','poll'), event('fixture-f','start',{replay:undefined})];
  assert.deepEqual([row(syntheticReport(b),2).starts,row(syntheticReport(b),2).completions],[1,1]);
});

test('each cohort uses verified eligible first observation and exact mature UTC dates, never non-cohort accounts', () => {
  const b = base();
  b.logins = [login(2,'a'),login(2,'b'),login(2,'old'),login(3,'a'),login(3,'a'),login(4,'b'),login(9,'a'),login(9,'old'),login(3,'c'),login(10,'c')];
  b.eligibleFirstSeen = new Map([['a',date(2)],['b',date(2)],['missing',date(2)],['c',date(3)]]);
  const result = syntheticReport(b);
  assert.deepEqual(row(result,2).d1,{eligible:2,returned:1});
  assert.deepEqual(row(result,2).d7,{eligible:2,returned:1});
  assert.equal(row(result,3).d7,null);
});

test('coverage gaps and partial dates are not interpreted as fully measured zero', () => {
  const b = base();
  b.covered.delete(date(3));
  const result = syntheticReport(b);
  assert.equal(row(result,1).coverage,'partial');
  assert.equal(row(result,1).d1,null);
  assert.equal(row(result,2).d1,null);
  assert.equal(row(result,3).starts,null);
  assert.equal(row(result,4).starts,0);
  assert.equal(row(result,10).coverage,'partial');
});

test('report is aggregate-only and bounded', () => {
  const b = base();
  b.daily = [event('synthetic-distinct-identifier','start')];
  assert.doesNotMatch(JSON.stringify(syntheticReport(b)), /synthetic-distinct-identifier/);
  assert.throws(() => syntheticReport({...b,days:31}),RangeError);
  assert.throws(() => syntheticReport({...b,start:'2026-11-31'}),RangeError);
});
