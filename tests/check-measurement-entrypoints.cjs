'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { syntheticReport } = require('./measurement-fixture.cjs');
const day = '2026-12-02';
class FixtureDate extends Date { constructor(...a) { super(...(a.length ? a : [day + 'T12:00:00Z'])); } }
function load(file, dependencies) {
  const box = {exports:{},Date:FixtureDate, console:{error(){},warn(){}}};
  box.module = { exports: box.exports };
  box.require = (id) => {
    if (!(id in dependencies)) throw Error('Unexpected dependency: ' + id);
    return dependencies[id];
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','api',file),'utf8'),box);
  return box.module.exports;
}
async function request(handler, body, valid = true) {
  const res = { code: 0, setHeader(){}, status(code) { this.code=code;return this; }, json(value) { return value; } };
  return [res,await handler({method:'POST',body,token:valid?'verified-fixture':'forged'},res)];
}

test('actual Testnet handlers bind verified identity and only expose eligible real transitions to synthetic observer', async () => {
  const logins=[], daily=[], eligibleFirstSeen=new Map();
  let stored, mode='free', committed=false, authWrites=0;
  const pi = {
    bearerFromRequest: (req) => req.token, arenaSessionFromRequest:()=>null,
    verifyAccessToken: async (token)=>{if(token!=='verified-fixture')throw Error('Rejected');return {uid:'synthetic-user'};},
    issueArenaSession:()=> 'synthetic-session'
  };
  const shared = { isStoreConfigured:()=>true, saveProfile:async()=>{authWrites++;}, hasPremium:async()=>false, getReplayCredits:async()=>0 };
  const auth = load('auth.js',{'../lib/pi':pi,'../lib/store':shared,'../lib/metrics':{
    safeRecordMetric: async(id,event)=>{if(event==='login'){assert.equal(authWrites,1);logins.push({day,id});eligibleFirstSeen.set(id,day);}}
  }});
  const game = load('game-state.js',{crypto:{randomInt:()=>0,randomUUID:()=> 'fixture-attempt'},'../lib/pi':pi,'../lib/store':{
    ...shared, acquireDailyLock:async()=> 'lock', releaseDailyLock: async()=>{},
    getDailyChallenge:async()=>stored, getDailyMeta:async()=>null,
    startDailyChallenge:async(uid,d,value)=>{assert.equal(uid,'synthetic-user');assert.equal(d,day);stored=value;committed=true;return value;},
    flipDailyCard:async(uid,d)=>{assert.equal(uid,'synthetic-user');assert.equal(d,day);
      if(mode==='retry')return { daily:stored };
      if(mode==='paid')stored.replay=true;
      stored={...stored,status:'completed',completedAt:day+'T12:01:00Z',moves:6,matched:[0,1,2,3,4,5,6,7,8,9,10,11]};
      return { daily:stored,reveal:{pending:false} };
    },
    recordDailyResult:async()=>{},recordDailyCompletion:async()=>{}
  },'../lib/metrics':{safeRecordMetric:async(id,event)=>{
    if(!['daily_started','daily_completed'].includes(event))return;
    if (stored.replay === true) return; // Synthetic oracle gates on authoritative fixture store, not payload.
    daily.push({ day,id,type:event==='daily_started'?'start':'completion',serverCommitted:committed,replay:false });
  }}});
  assert.equal((await request(auth,{uid:'forged'},false))[0].code,401);
  assert.equal((await request(game,{action:'daily-start'},false))[0].code,401);
  assert.equal((await request(auth,{uid:'forged'}))[0].code,200);
  assert.equal((await request(game,{action:'daily-start',uid:'forged',replay:true}))[0].code,200);
  assert.equal((await request(game,{action:'daily-start'}))[0].code,200);
  const flip={action:'daily-flip',day,index:0,expectedMoves:0,expectedFirstIndex:null,expectedAttemptId:'fixture-attempt'};
  assert.equal((await request(game,flip))[0].code,200);
  mode='retry';assert.equal((await request(game,flip))[0].code,200);
  mode='paid';assert.equal((await request(game,flip))[0].code,200);
  assert.deepEqual(daily.map(x=>[x.type,x.id]),[['start','synthetic-user'],['completion','synthetic-user']]);
  assert.equal(logins.length,1);
  const record=syntheticReport({start:'2026-12-01',today:'2026-12-04',covered:new Set([day,'2026-12-03']),daily,logins,eligibleFirstSeen}).find(r=>r.day===day);
  assert.deepEqual([record.starts,record.completions,record.d1],[1,1,{eligible:1,returned:0}]);
});
