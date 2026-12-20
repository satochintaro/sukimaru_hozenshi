'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const selfCheck = require('../app/self-check-core.js');
const year = require('../app/year-mode-core.js');
const coach = require('../app/coach-shared.js');
const questionData = JSON.parse(read('app/self-check-2026.json'));
const { parse, score, judge } = selfCheck;

test('公開入口: タイトル、1級・2級、実技、管理者、自己採点のページが存在する', () => {
  for (const page of ['index.html','app/index.html','app/player.html','app/grade1.html','app/practical.html','app/admin.html','app/self-check.html']) {
    const html = read(page);
    assert.match(html, /<title>[^<]*スキマル保全士[^<]*<\/title>/i, page);
    assert.match(html, /<body\b/i, page);
  }
  const title = read('index.html');
  assert.match(title, /href="\.\/app\/player\.html"/);
  assert.match(title, /href="\.\/app\/grade1\.html"/);
});

test('PWA: 両方の manifest が同じ公開タイトルを起動する', () => {
  for (const manifestFile of ['manifest.webmanifest', 'app/manifest.webmanifest']) {
    const m = JSON.parse(read(manifestFile));
    const start = path.resolve(root, path.dirname(manifestFile), m.start_url.split('?')[0]);
    assert.equal(start, path.join(root,'index.html'));
    assert.equal(m.display, 'standalone');
    assert.ok(fs.existsSync(start));
  }
});

test('自己採点: 採点コア、UI、クラウド保存の読み込み順', () => {
  const html = read('app/self-check.html');
  const names = ['self-check-core.js','self-check.js','self-check-cloud.js'];
  let last = -1;
  for (const name of names) {
    const i = html.indexOf(name);
    assert.ok(i > last, name);
    assert.ok(fs.existsSync(path.join(root, 'app', name)));
    last = i;
  }
});

test('回答の表記ゆれを正規化する', () => {
  assert.deepEqual(parse('1 O\n2 x\n3 〇\n4 a\n\n5 ？'), {'1':'○','2':'×','3':'○','4':'A','5':'?'});
});
test('回答パーサー: 全角英字も半角英字と同じ回答に正規化する', () => {
  assert.deepEqual(parse('1 Ｏ\n2 ｘ\n3 Ａ\n4 ｂ\n5 Ｘ\n6 ｏ'), {'1':'○','2':'×','3':'A','4':'B','5':'×','6':'○'});
  assert.throws(() => parse('1 Ａ!'), /問題番号/);
});
test('回答の二重入力と不正な書式を拒否する', () => {
  assert.throws(() => parse('1 ○\n1 ×'), /重複/);
  assert.throws(() => parse('回答だけ'), /問題番号/);
});
test('均等配点の正答率と未回答を区別する', () => {
  const q = [{id:'1',answer:'○'}, {id:'2',answer:'×'}, {id:'3',answer:'A'}, {id:'4',answer:'B'}];
  const r = score(q, parse('1 ○\n2 ○\n3 ?'));
  assert.equal(r.total,4);
  assert.equal(r.answered,2);
  assert.equal(r.correct,1);
  assert.equal(r.rate,25);
  assert.equal(r.score,25);
});
test('正答率と重み付き得点を分ける', () => {
  const r = score([{id:'1',answer:'○',points:3},{id:'2',answer:'×',points:1}],{'1':'○','2':'○'});
  assert.equal(r.rate,50);
  assert.equal(r.score,75);
});
test('不正な採点データ・重複ID・ゼロ配点を拒否する', () => {
  assert.throws(() => score([],{}));
  assert.throws(() => score([{id:'1',answer:'○'},{id:'1',answer:'×'}],{}));
  assert.throws(() => score([{id:'1',answer:'○',points:0}],{}));
});
test('判定: 未回答は保留、75点の境界、均等配点は参考判定', () => {
  const subject = (s,answered=4) => ({score:s,answered,total:4});
  assert.match(judge(subject(100,3),subject(100)), /保留/);
  assert.match(judge(subject(75),subject(75)), /均等配点.*とも75点相当以上/);
  assert.match(judge(subject(75),subject(74)), /75点相当未満/);
});

test('2026年度の採点データ: 1級・2級と実技A/Bが揃っている',()=>{
  assert.equal(questionData.year,2026);
  assert.deepEqual(Object.keys(questionData.grades).sort(),['1','2']);
  for (const g of Object.values(questionData.grades)) assert.deepEqual(Object.keys(g.variants).sort(),['A','B']);
});
for (const [grade, g] of Object.entries(questionData.grades)) {
  test(grade+'級 学科: 100問・ID重複なし・正誤の形式・満点採点', () => {
    assert.equal(g.academic.length,100);
    assert.equal(new Set(g.academic.map(q=>String(q.id))).size,100);
    assert.ok(g.academic.every(q=>['○','×'].includes(q.answer)));
    const result=score(g.academic,Object.fromEntries(g.academic.map(q=>[q.id,q.answer])));
    assert.equal(result.score,100);
    assert.equal(result.answered,100);
    assert.equal(g.officialWeights,false,'配点の公式根拠が確認されるまで参考値');
  });
  for (const [variant, v] of Object.entries(g.variants)) {
    test(grade+'級 実技'+variant+': 課題と正解IDの対応・選択肢の整合・満点採点',()=>{
      const items=v.tasks.flatMap(t=>t.groups.flatMap(group=>group.questions));
      const answers=new Map(v.questions.map(q=>[q.id,q.answer]));
      assert.equal(v.tasks.length,9);
      assert.equal(items.length,grade==='1'?65:71);
      assert.equal(new Set(items.map(q=>q.id)).size,items.length);
      assert.equal(answers.size,v.questions.length);
      assert.equal(answers.size,items.length);
      for(const q of items) assert.ok(q.options.includes(answers.get(q.id)),grade+':'+variant+':'+q.id);
      assert.equal(score(v.questions,Object.fromEntries(answers)).score,100);
    });
  }
}

test('年度別: ID境界、予約範囲、範囲外',()=>{
  assert.equal(year.academicYearOf({id:301}),2023);
  assert.equal(year.academicYearOf({id:400}),2023);
  assert.equal(year.academicYearOf({id:401}),2024);
  assert.equal(year.academicYearOf({id:600}),2025);
  assert.equal(year.academicYearOf({id:1001}),2019);
  assert.equal(year.academicYearOf({id:0}),null);
});
test('年度別集計: 年度の分離、未学習は正答率なし、重複IDの検出',()=>{
  const q=[{id:301},{id:302},{id:401}];
  const r=year.academicYearResults(q,{'301':{c:3,w:1},'401':{c:0,w:0}});
  assert.deepEqual(r[2023],{questions:2,attempted:1,correct:3,total:4,rate:75});
  assert.equal(r[2024].rate,null);
  assert.equal(r[2022].rate,null);
  assert.deepEqual(year.validateAcademicIds([{id:301},{id:'301'},{id:0}]),{ok:false,duplicates:[301],invalid:[0]});
});
test('学習分析: 少数データを苦手判定の対象外にする',()=>{
  const t=coach.aggregateCats({'生産の基本':{c:1,t:2},'設備保全の基礎':{c:7,t:10}},'academic');
  assert.equal(coach.weakestTheme(t,5).theme,'設備保全');
  assert.equal(coach.weakestTheme(t,11),null);
});

function loadRecent(){
  const window={};
  vm.runInNewContext(read('app/recent-accuracy-v1674.js'),{window},{filename:'recent-accuracy-v1674.js'});
  return window.SKIMARU_RECENT;
}
test('直近正答率: 最大100回答・時刻順・同じ回答の重複除外',()=>{
  const recent=loadRecent();
  const data=Array.from({length:103},(_,i)=>({id:'a'+i,at:i,ok:i>=3}));
  data.push({id:'a102',at:999,ok:false},{id:'bad',at:NaN,ok:true});
  const r=recent.sample(data.reverse());
  assert.equal(r.total,100);
  assert.equal(r.correct,100);
  assert.equal(r.rate,100);
  assert.equal(recent.sample([]).rate,null);
});
test('累計集計: 直前模試とチャレンジの二重加算防止',()=>{
  const recent=loadRecent(),record={finalMock:{totalAnswers:100,correctAnswers:80},suddenDeath:{totalAnswers:20,correctAnswers:18}};
  const r=recent.totals(record,'academic',{total:10,correct:7});
  assert.equal(r.total,130);
  assert.equal(r.correct,105);
  assert.equal(recent.totals(record,'academic',r).total,130);
  assert.equal(recent.totals(record,'practical',{total:10,correct:7}).total,10);
});
test('学習時間: 分・時間表記、負の値を0に補正',()=>{
  const recent=loadRecent();
  assert.equal(recent.duration(59),'59秒');
  assert.equal(recent.duration(3660),'1時間1分');
  assert.equal(recent.duration(-1),'0秒');
});

// Self-check cloud: fake storage, fake clock, fake registration and fake RPC.
// No real fetch, credentials, browser account or Supabase data are used.
function cloud({registered=true, failOnce=false}={}){
  const owner='fixture-user', grade='2', recordKey='skimaru-self-check-2026:'+owner+':'+grade;
  const outboxKey='skimaru-self-check-outbox-2026:'+owner+':'+grade;
  const storage=new Map(), timers=new Map(), docEvents={}, winEvents={}, requests=[];
  const notice={textContent:''}, navigator={onLine:true};
  let timerId=0, callsToSave=0, saved={academic:{},practical:{}};
  if(registered)storage.set('skimaru-registration-v13',JSON.stringify({playerNo:owner,token:'0'.repeat(64)}));
  const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const document={getElementById:id=>id==='grade'?{value:grade}:notice,addEventListener:(type,fn)=>{docEvents[type]=fn;}};
  const window={SKIMARU_SELF_CHECK_UI:{owner,applyCloud:()=>{}},SKIMARU_SELF_CHECK:selfCheck,SKIMARU_SUPABASE:{url:'https://fixture.invalid',publishableKey:'fixture-only'},addEventListener:(type,fn)=>{winEvents[type]=fn;}};
  const fetch=async (url,init)=>{
    assert.ok(url.startsWith('https://fixture.invalid/rest/v1/rpc/'));
    const name=url.split('/').pop(),body=JSON.parse(init.body);
    requests.push({name,body});
    if(name==='skimaru_self_check_read')return {ok:true,json:async()=>({state:'ready',...saved})};
    assert.equal(name,'skimaru_self_check_save');
    callsToSave++;
    if(failOnce&&callsToSave===1)return {ok:false,json:async()=>({error:'fixture_failure'})};
    saved={academic:{...saved.academic,...body.p_academic},practical:{...saved.practical,...body.p_practical}};
    return {ok:true,json:async()=>({state:'saved',changeId:body.p_change_id,...saved})};
  };
  const ctx={window,document,navigator,localStorage,fetch,crypto:{randomUUID:()=> '00000000-0000-4000-8000-000000000001'},AbortController,
    setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id)};
  vm.runInNewContext(read('app/self-check-cloud.js'),ctx,{filename:'self-check-cloud.js'});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  async function tick(ms){ const timer=[...timers].find(([,t])=>t.ms===ms);assert.ok(timer,'expected retry timer '+ms);timers.delete(timer[0]);timer[1].fn();await settle(); }
  const edit=(who=owner)=>docEvents['self-check-local-saved']({detail:{owner:who,grade,record:{academic:'1 ○',practical:''}}});
  return {settle,tick,edit,requests,storage,notice,navigator,outboxKey,recordKey,online:()=>winEvents.online()};
}
test('同期: 未登録時は実サーバーへの書き込みを始めない',async()=>{
  const c=cloud({registered:false});
  await c.settle();
  c.edit();
  await c.tick(800);
  assert.equal(c.requests.length,0);
  assert.match(c.notice.textContent,/プレイヤー登録/);
});
test('同期: オフラインで回答を保持し再接続時に送信する',async()=>{
  const c=cloud();
  await c.settle();
  c.navigator.onLine=false;
  c.edit();
  await c.tick(800);
  assert.equal(c.requests.length,1,'read only during offline save');
  assert.equal(JSON.parse(c.storage.get(c.outboxKey)).pending.academic['1'],'○');
  c.navigator.onLine=true;
  c.online();
  await c.tick(0);
  assert.equal(c.requests.filter(r=>r.name==='skimaru_self_check_save').length,1);
  assert.equal(c.storage.has(c.outboxKey),false);
  assert.match(JSON.parse(c.storage.get(c.recordKey)).academic,/1 ○/);
  assert.match(c.notice.textContent,/データベースに保存しました/);
});
test('同期: 保存失敗後の再試行は同じ変更IDを使用する',async()=>{
  const c=cloud({failOnce:true});
  await c.settle();
  c.edit();
  await c.tick(800);
  const first=c.requests.find(r=>r.name==='skimaru_self_check_save').body.p_change_id;
  assert.ok(JSON.parse(c.storage.get(c.outboxKey)).inflight);
  await c.tick(4000);
  const saves=c.requests.filter(r=>r.name==='skimaru_self_check_save');
  assert.equal(saves.length,2);
  assert.equal(saves[1].body.p_change_id,first);
  assert.equal(c.storage.has(c.outboxKey),false);
});
test('同期: 異なる利用者のイベントを無視する',async()=>{
  const c=cloud();
  await c.settle();
  c.edit('another-fixture');
  assert.equal(c.storage.has(c.outboxKey),false);
  assert.equal(c.requests.length,1);
});
