const test = require('node:test');
const assert = require('node:assert/strict');
const Equipment = require('../equipment.js');
const ScannerImport = require('../scanner.js');

function item(uid, level = 15, slot = 1) {
  return {
    uid, level, slot, rarity: 'S', set: 'Woodpecker Electro', set_id: 31000,
    main: [{stat: 'HP', property_id: 11103, kind: 'flat', value: level === 15 ? 2200 : 2090}],
    substats: [{stat: 'CRIT Rate', property_id: 20103, kind: 'pct', value: 4.8, rolls: 2},
      {stat: 'CRIT DMG', property_id: 21103, kind: 'pct', value: 9.6, rolls: 2}],
    locked: false, trash: false
  };
}

function build(agent, discs, own = {}) {
  return {agent_id: agent, agent: 'Agent ' + agent, equipmentVisible: true, discs, ...own};
}

const summarize = () => ({stats: [['HP', 12000]], bonuses: []});

function savedBuild(agent, discs, id, savedAt = null, extra = {}) {
  return build(agent, discs, {origin: 'enka-saved', build_id: String(id), savedAt, ...extra});
}

test('only live showcase observations confirm ownership and missing items become last known', () => {
  const state = Equipment.hydrate();
  Equipment.observeShowcase(state, [build(1, [item(123, 14)])], 100);
  assert.equal(Equipment.ownership(state, 'enka:123').agentId, 1);
  assert.equal(Equipment.ownership(state, 'enka:123').status, 'occupied');

  Equipment.observeShowcase(state, [build(2, [item(123)])], 200);
  const moved = Equipment.ownership(state, 'enka:123');
  assert.equal(moved.agentId, 2);
  assert.equal(moved.previousAgentId, 1);
  assert.equal(moved.transferredAt, 200);
  assert.equal(state.discs['enka:123'].level, 15);
  assert.equal(Object.keys(state.discs).length, 1);

  Equipment.seedSnapshots(state, [build(1, [item(123, 14), item(789)])], 300);
  Equipment.observeShowcase(state, [build(1, [item(123, 14)])], 150);
  Equipment.observeShowcase(state, [build(2, [])], 310);
  assert.equal(state.discs['enka:123'].level, 15);
  assert.equal(Equipment.ownership(state, 'enka:123').status, 'last-known');
  assert.equal(Equipment.ownership(state, 'enka:123').agentId, 2);
  assert.equal(Equipment.ownership(state, 'enka:789').status, 'unknown');
});

test('explicit in-game verification is separate from Enka and later equipment supersedes it', () => {
  const state = Equipment.hydrate();
  Equipment.observeShowcase(state, [build(1, [item(123)])], 100);
  Equipment.verifyUnequipped(state, 'enka:123', 200, true);
  assert.deepEqual(Equipment.ownership(state, 'enka:123'), {status: 'available', lastAgentId: 1, at: 200});
  assert.equal(Equipment.borrowingCandidates(state, 1).length, 1);
  Equipment.reserve(state, 'enka:123', 1, 205);
  assert.equal(Equipment.borrowingCandidates(state, 1).length, 0);
  assert.equal(state.discs['enka:123'].locked, false);
  Equipment.observeShowcase(state, [build(2, [item(123)])], 210);
  assert.equal(Equipment.ownership(state, 'enka:123').status, 'occupied');
  assert.equal(Equipment.reservation(state, 'enka:123'), 1);
});

test('normalizes Chinese and English scanner exports with consistent stat identities', () => {
  const lookup = {
    discs: {31000: 'Woodpecker Electro'},
    properties: {
      11103: {name: 'HP', unit: 'flat'},
      20103: {name: 'CRIT Rate', unit: 'pct'},
      21103: {name: 'CRIT DMG', unit: 'pct'}
    }
  };
  const sub = {20103: 240, 21103: 480};
  const zh = {'序号': 20, '名称': '啄木鸟电音', '槽位': 1, '品质': 'S', '等级': 15, '最大等级': 15,
    '主属性': {'生命值': '２，２００'}, '副属性': [{'暴击伤害': '9,60％'}, {'暴击率': '4.80%'}]};
  const en = {scanNumber: 20, set: 'Woodpecker Electro', slot: 'I', rarity: 'S', level: '+15',
    mainStat: {HP: 2200}, subStats: [{'CRIT Rate': '4.8%'}, {'CRIT DMG': '9.6%'}]};
  const {rows, invalid} = ScannerImport.read({discs: [zh, en, {}]}, lookup, sub);
  assert.deepEqual(invalid, [3]);
  assert.equal(rows[0].scanNumber, '20');
  assert.equal(rows[0].maxLevel, 15);
  assert.equal(rows[0].substats[0].rolls, 2);
  assert.equal(rows[0].uid, null);
  assert.equal(Equipment.fingerprint(rows[0]), Equipment.fingerprint(rows[1]));
  assert.equal(Equipment.fingerprint(rows[0]), Equipment.fingerprint(item(123)));
});

test('repeated scan imports are idempotent and identical discs stay distinct', () => {
  const state = Equipment.hydrate();
  const scanned = [item(null), item(null)];
  assert.equal(Equipment.importScan(state, scanned, 'scan-a', 100).added, 2);
  assert.deepEqual(Equipment.importScan(state, scanned, 'scan-a', 110), {duplicate: true});
  const [first, second] = Object.keys(state.discs);
  assert.notEqual(first, second);
  assert.throws(() => Equipment.reconcile(state, first, second));
  Equipment.observeShowcase(state, [build(1, [item(456)])], 120);
  assert.equal(Object.keys(state.discs).length, 3);
  assert.equal(Equipment.matchingChoices(state, first).length, 1);
  Equipment.reconcile(state, first, 'enka:456');
  assert.equal(Equipment.resolve(state, first), 'enka:456');
  assert.equal(Object.keys(state.discs).length, 2);
  assert.equal(Equipment.matchingChoices(state, second).length, 0);
});

test('exact scan matches keep Enka identity, and late UID assignment keeps saved references', () => {
  const state = Equipment.hydrate();
  Equipment.importScan(state, [item(null)], 'scan-a', 100);
  const [id] = Object.keys(state.discs);
  const loadout = Equipment.saveLoadout(state, build(2, [{...item(null), inventoryRef: id}]),
    {name: 'Borrowed'}, summarize, 110);
  Equipment.reserve(state, id, 2, 115);
  Equipment.observeShowcase(state, [build(1, [item(456)])], 120);
  assert.equal(Equipment.resolve(state, loadout.discRefs[0]), 'enka:456');
  assert.equal(Equipment.reservation(state, 'enka:456'), 2);
  const result = Equipment.importScan(state, [item(null)], 'scan-b', 125);
  assert.equal(result.matched, 1);
  assert.equal(Object.keys(state.discs).length, 1);
});

test('ambiguous overlapping scans are staged for one-to-one reconciliation', () => {
  const state = Equipment.hydrate();
  Equipment.observeShowcase(state, [build(1, [item(111)]), build(2, [item(222)])], 100);
  const result = Equipment.importScan(state, [item(null), item(null)], 'scan-a', 110);
  assert.equal(result.ambiguous, 2);
  const [first, second] = Object.keys(state.discs).filter(id => id.startsWith('local:'));
  Equipment.reconcile(state, first, 'enka:111');
  assert.deepEqual(Equipment.matchingChoices(state, second).map(disc => disc.key), ['enka:222']);
  Equipment.reconcile(state, second, 'enka:222');
  assert.equal(Object.keys(state.discs).length, 2);
});

test('a refresh cannot merge a second scanner copy from the same scan', () => {
  const state = Equipment.hydrate();
  Equipment.observeShowcase(state, [build(1, [item(456)])], 50);
  Equipment.importScan(state, [item(null), item(null)], 'scan-a', 100);
  const [first, second] = Object.keys(state.discs).filter(id => id.startsWith('local:'));
  Equipment.reconcile(state, first, 'enka:456');
  Equipment.observeShowcase(state, [build(1, [item(456)])], 120);
  assert.ok(state.discs[second]);
  assert.equal(Object.keys(state.discs).length, 2);
});

test('two agents can save the same disc and detect a simultaneous conflict', () => {
  const state = Equipment.hydrate();
  const original = build(1, [item(456, 14)]);
  Equipment.observeShowcase(state, [original], 100);
  const a = Equipment.saveLoadout(state, original, {name: 'Original'}, summarize, 110);
  Equipment.preferLoadout(state, a.id, 111);
  const duplicate = Equipment.saveLoadout(state, original, {name: 'Original'}, summarize, 112);
  assert.equal(duplicate.id, a.id);
  assert.equal(duplicate.preferred, true);
  const b = Equipment.saveLoadout(state, build(2, [item(456, 14)]), {name: 'Borrowed'}, summarize, 120);
  assert.equal(Equipment.findConflicts(state, [a,b]).discs.get('enka:456').length, 2);

  Equipment.observeShowcase(state, [build(2, [item(456)])], 150);
  assert.equal(Equipment.ownership(state, 'enka:456').agentId, 2);
  assert.equal(a.build.discs[0].level, 14);
  assert.equal(b.discRefs.length, 6);
  assert.deepEqual(a.stats, [['HP', 12000]]);
  assert.equal(a.preferred, true);
});

test('checklists preserve donor and receiver originals and keep reports separate', () => {
  const state = Equipment.hydrate();
  Equipment.observeShowcase(state, [build(1,[item(111)]), build(2,[item(222)])], 100);
  const loadout = Equipment.saveLoadout(state, build(1,[item(222)]), {name: 'Trial'}, summarize, 200);
  const plan = Equipment.createPlan(state, loadout, 210);
  const moves = steps => steps.map(step => [step.discId, step.from, step.to]);
  assert.deepEqual(moves(plan.forward), [['enka:111',1,null],['enka:222',2,1]]);
  assert.deepEqual(moves(plan.restore), [['enka:222',1,2],['enka:111',null,1]]);
  plan.completed[plan.forward[1].id] = 220;
  assert.equal(Equipment.ownership(state, 'enka:222').agentId, 2);
  Equipment.observeShowcase(state, [build(1, [item(222)])], 230);
  assert.equal(Equipment.ownership(state, 'enka:222').agentId, 1);
  assert.deepEqual(moves(plan.restore), [['enka:222',1,2],['enka:111',null,1]]);
});

test('bulk save preserves distinct agent builds and skips snapshots already saved', () => {
  const state = Equipment.hydrate();
  const first = build(1, [item(111)], {build_id: 'one', agent_level: 40, snapshot: 'Daily'});
  const second = build(1, [item(null, 14)], {build_id: 'two', agent_level: 50, snapshot: '2026-12-04'});
  const third = build(2, [item(222)], {build_id: 'three', agent_level: 60, snapshot: 'Daily'});
  Equipment.observeShowcase(state, [first, third], 100);
  const saved = Equipment.saveLoadout(state, first, {name: 'Daily', notes: 'Keep my notes'}, summarize, 110);
  Equipment.preferLoadout(state, saved.id, 120);
  const owners = structuredClone(state.owners);

  const created = Equipment.saveMissingLoadouts(state, [first, second, third], summarize, 130);
  assert.deepEqual(created.map(loadout => [loadout.agentId, loadout.name]), [[1, 'Agent 1 · 2026-12-04'], [2, 'Agent 2']]);
  assert.deepEqual(Equipment.saveMissingLoadouts(state, [first, second, third], summarize, 140), []);
  assert.equal(state.loadouts[saved.id].notes, 'Keep my notes');
  assert.equal(state.loadouts[saved.id].preferred, true);
  assert.deepEqual(structuredClone(state.owners), owners);
  assert.equal(Object.keys(state.discs).length, 3);

  first.agent_level = 60;
  const updated = Equipment.saveMissingLoadouts(state, [first, second, third], summarize, 150);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].name, 'Agent 1');
  assert.equal(updated[0].build.agent_level, 60);
  assert.equal(state.loadouts[saved.id].build.agent_level, 40);
});

test('an exact showcase build is listed under its saved profile entry', () => {
  const state = Equipment.hydrate();
  const live = build(1, [item(111)], {build_id: 'showcase-1', origin: 'showcase', live: true});
  const cached = build(1, [item(111)], {build_id: '10', origin: 'enka-saved', enkaShowcase: true});
  const named = build(1, [item(111)], {build_id: '20', origin: 'enka-saved', snapshot: '2026-12-04'});
  const old = build(1, [item(111, 14)], {build_id: '15', origin: 'enka-saved', snapshot: '2026-10-05'});
  const choices = Equipment.buildEntries(state, [live, cached, named, old]);
  assert.equal(choices.length, 2);
  assert.equal(choices[0].build, named);
  assert.equal(choices[0].live, true);
  assert.deepEqual([...choices[0].ids], ['showcase-1', '10', '20']);
  assert.equal(choices[1].build, old);
  assert.equal(choices[1].live, false);
  assert.equal(Equipment.buildEntries(state, [live,cached,{...named,enkaArchived:true}])[0].build, live);
});

test('migration combines exact loadouts, retaining notes, custom names and preferred status', () => {
  const state = Equipment.hydrate();
  const live = build(1, [item(111)], {build_id: 'showcase-1', origin: 'showcase', snapshot: 'Current showcase'});
  const named = build(1, [item(111)], {build_id: '20', origin: 'enka-saved', snapshot: '2026-12-04'});
  const other = build(1, [item(222)], {build_id: 'alt', origin: 'enka-saved'});
  Equipment.observeShowcase(state, [live], 100);
  Equipment.seedSnapshots(state, [named, other], 110);
  const a = Equipment.saveLoadout(state, live, {name: 'Current showcase', notes: 'First note'}, summarize, 120);
  delete a.autoName;
  a.preferred = true;
  state.loadouts.old = {...structuredClone(a), id: 'old', preferred: false, build: named,
    name: '2026-12-04', notes: 'Second note'};
  state.loadouts.custom = {...structuredClone(a), id: 'custom', preferred: false, build: named,
    name: 'Permanent', notes: 'First note'};
  const b = Equipment.saveLoadout(state, other, {name: 'Other disc'}, summarize, 121);

  const {removed} = Equipment.deduplicateLoadouts(state);
  assert.deepEqual([...removed], [['old',a.id],['custom',a.id]]);
  assert.equal(a.name,'Permanent');
  assert.equal(a.notes,'First note\n\nSecond note');
  assert.equal(a.preferred,true);
  assert.ok(state.loadouts[b.id]);
  assert.equal(Equipment.deduplicateLoadouts(state).changed,false);
  assert.equal(Equipment.saveMissingLoadouts(state,[named,live,other],summarize,130).length,0);
});

test('backup merges respect recency and restore equipment, reservations and loadouts', () => {
  const old = Equipment.hydrate();
  Equipment.observeShowcase(old,[build(1,[item(456,14)])],100);
  const loadout = Equipment.saveLoadout(old, build(1,[item(456,14)]), {name: 'Saved'}, summarize, 130);
  Equipment.reserve(old,'enka:456',1,140);
  const current = Equipment.hydrate();
  Equipment.observeShowcase(current,[build(2,[item(456)])],200);
  Equipment.mergeBackup(current, JSON.parse(JSON.stringify(old)));
  assert.equal(Equipment.ownership(current,'enka:456').agentId,2);
  assert.equal(current.discs['enka:456'].level,15);
  assert.equal(Equipment.reservation(current,'enka:456'),1);
  assert.equal(current.loadouts[loadout.id].build.discs[0].level,14);
});

test('a reported original slot and donor produce a reverse checklist when they are outside the showcase', () => {
  const state = Equipment.hydrate();
  Equipment.importScan(state, [item(null, 14), item(null)], 'first', 100);
  const [original, borrowed] = Object.keys(state.discs);
  const loadout = Equipment.saveLoadout(state, build(1,[{...item(null), inventoryRef: borrowed}]),
    {name: 'Trial'}, summarize, 200);
  const plan = Equipment.createPlan(state, loadout, 210);
  assert.equal(plan.restore[0].unknownDestination, true);
  Equipment.recordOrigin(plan,plan.forward[0].id,'available');
  Equipment.recordOriginalDisc(state,plan,1,original);
  assert.deepEqual(plan.restore.map(step=>[step.discId,step.from,step.to,step.unknownDestination]),
    [[borrowed,1,null,false],[original,null,1,undefined]]);
  assert.equal(Equipment.ownership(state,borrowed).status,'unknown');
  assert.equal(Equipment.ownership(state,original).status,'unknown');
});

test('only the latest listed Enka snapshot for an off-showcase agent supplies saved-build ownership', () => {
  const state = Equipment.hydrate();
  Equipment.observeShowcase(state, [build(1, [item(101)])], 100);
  Equipment.observeSavedBuilds(state, [
    savedBuild(1, [item(102)], 20),
    savedBuild(2, [item(201), { ...item(null), slot: 2 }], 19),
    savedBuild(2, [item(202)], 18),
    savedBuild(2, [item(203)], 99, null, {enkaArchived: true}),
    savedBuild(2, [item(204)], 98, null, {enkaShowcase: true}),
    savedBuild(2, [item(205)], 97, null, {origin: 'editor'}),
    savedBuild(2, [item(206)], 96, null, {origin: 'snapshot'})
  ], 150);
  const owner = Equipment.ownership(state, 'enka:201');
  assert.equal(owner.status, 'saved-build');
  assert.equal(owner.agentId, 2);
  assert.equal(owner.savedAt, null);
  assert.equal(owner.at, undefined);
  assert.equal(state.owners['enka:201'], undefined);
  assert.ok(state.discs['enka:201']);
  assert.equal(Equipment.ownership(state, 'enka:101').status, 'occupied');
  for (const id of [102,202,203,204,205,206]) {
    assert.equal(Equipment.ownership(state, 'enka:' + id).status, 'unknown');
  }
  assert.equal(Equipment.equipmentLayout(state, 2).slots[1], null);
  Equipment.observeShowcase(state, [], 160);
  assert.equal(Equipment.ownership(state, 'enka:102').status, 'saved-build');
});

test('uses explicit capture or creation time, independently of lookup time and build names', () => {
  const newer = Date.parse('2026-11-09T19:57:12Z');
  const older = Date.parse('2026-10-21T00:00:00Z');
  const now = newer + 1000;
  assert.equal(Equipment.savedBuildTimestamp({snapshot_at:'2026-11-09T13:57:12-06:00'},now),newer);
  assert.equal(Equipment.savedBuildTimestamp({created_at: older / 1000},now),older);
  assert.equal(Equipment.savedBuildTimestamp({name:'2026-12-07',updated_at: newer,snapshot_at: now+10000},now),null);
  const state = Equipment.hydrate();
  Equipment.observeSavedBuilds(state, [
    savedBuild(2, [item(201)], 10, newer),
    savedBuild(2, [item(202)], 20, older)
  ], now);
  assert.equal(Equipment.ownership(state,'enka:201').savedAt,newer);
  assert.equal(Equipment.ownership(state,'enka:202').status,'unknown');
});

test('live observations, past confirmed transfers and manual verification take precedence over older saved claims', () => {
  const state = Equipment.hydrate();
  Equipment.observeShowcase(state, [build(1, [item(111)])], 100);
  Equipment.observeShowcase(state, [build(2, [item(111)])], 200);
  Equipment.observeSavedBuilds(state, [savedBuild(1, [item(111)], 11, 210)], 220);
  assert.equal(Equipment.ownership(state,'enka:111').agentId,2);
  assert.equal(Equipment.ownership(state,'enka:111').status,'occupied');
  Equipment.observeShowcase(state, [], 230);
  const inferred = Equipment.ownership(state,'enka:111');
  assert.equal(inferred.status,'saved-build');
  assert.equal(inferred.lastAgentId,2);
  assert.equal(inferred.lastConfirmedAt,200);
  assert.equal(state.owners['enka:111'].previousAgentId,1);

  for (const [checkedAt, savedAt] of [[240,150],[250,null]]) {
    Equipment.observeSavedBuilds(state, [savedBuild(1,[item(111)],12,savedAt)], checkedAt);
    assert.equal(Equipment.ownership(state,'enka:111').status,'last-known');
    assert.equal(Equipment.ownership(state,'enka:111').agentId,2);
  }
  Equipment.verifyUnequipped(state,'enka:111',260,true);
  Equipment.observeSavedBuilds(state, [savedBuild(1,[item(111)],15,280)], 300);
  assert.equal(Equipment.ownership(state,'enka:111').status,'available');
  assert.equal(Equipment.ownership(state,'enka:111').lastAgentId,2);
});

test('competing saved claims remain a conflict until all candidates can be ordered reliably', () => {
  const state = Equipment.hydrate();
  Equipment.observeSavedBuilds(state, [
    savedBuild(7,[item(101)],10,100),
    savedBuild(8,[item(101)],40)
  ], 300);
  const conflict = Equipment.ownership(state,'enka:101');
  assert.equal(conflict.status,'ownership-conflict');
  assert.deepEqual(conflict.candidates.map(c=>c.agentId),[7,8]);
  assert.equal(conflict.agentId,undefined);
  Equipment.observeSavedBuilds(state, [
    savedBuild(7,[item(101)],10,200),
    savedBuild(8,[item(101)],40,100)
  ], 400);
  assert.equal(Equipment.ownership(state,'enka:101').agentId,7);
  assert.equal(Equipment.ownership(state,'enka:101').status,'saved-build');
  Equipment.observeSavedBuilds(state, [
    savedBuild(7,[item(101)],10,200),
    savedBuild(8,[item(101)],40,200)
  ], 500);
  assert.equal(Equipment.ownership(state,'enka:101').status,'ownership-conflict');
});

test('a refreshed saved list or newer backup replaces obsolete claims without deleting inventory and local state', () => {
  const state = Equipment.hydrate();
  Equipment.observeSavedBuilds(state, [savedBuild(1,[item(101)],99)], 100);
  Equipment.importScan(state,[item(null)], 'scanned-piece',120);
  Equipment.reserve(state,'enka:101',1,125);
  const loadout = Equipment.saveLoadout(state,build(1,[item(101)]),{notes:'Keep this'},summarize,130);
  const backup = JSON.parse(JSON.stringify(state));
  const restored = Equipment.hydrate();
  Equipment.mergeBackup(restored, backup);
  assert.equal(Equipment.ownership(restored,'enka:101').agentId,1);
  assert.equal(Equipment.ownership(restored,'enka:101').savedAt,null);
  Equipment.observeSavedBuilds(restored, [],150);
  Equipment.mergeBackup(restored, backup);
  assert.equal(Equipment.ownership(restored,'enka:101').status,'unknown');
  assert.equal(Equipment.observeSavedBuilds(restored, [savedBuild(1,[item(101)],99)],140),false);
  assert.deepEqual(restored.discs['enka:101'].scanBatches,['scanned-piece']);
  assert.equal(Equipment.reservation(restored,'enka:101'),1);
  assert.equal(restored.loadouts[loadout.id].notes,'Keep this');
});

test('saved-build discs require opting in to borrowing and conflicts and reservations are excluded', () => {
  const state = Equipment.hydrate();
  Equipment.observeSavedBuilds(state, [
    savedBuild(1,[item(101)],1),savedBuild(2,[item(202)],2),
    savedBuild(3,[item(303)],3),savedBuild(4,[item(303)],4)
  ], 100);
  Equipment.reserve(state,'enka:202',2,120);
  assert.deepEqual(Equipment.borrowingCandidates(state,1),[]);
  state.includeSavedBorrowing = true;
  assert.deepEqual(Equipment.borrowingCandidates(state,1).map(disc=>disc.key),['enka:101']);
  const restored = Equipment.hydrate();
  Equipment.mergeBackup(restored,JSON.parse(JSON.stringify(state)));
  assert.ok(restored.includeSavedBorrowing);
});

test('swap checklists label inferred slots and permit correcting a disputed source in game', () => {
  const state = Equipment.hydrate();
  Equipment.observeSavedBuilds(state, [
    savedBuild(1,[item(101),item(102,15,2)],1),savedBuild(2,[item(202,15,2)],2),
    savedBuild(3,[item(303,15,3)],3),savedBuild(4,[item(303,15,3)],4)
  ], 100);
  const loadout = Equipment.saveLoadout(state,build(1,[item(101),item(202,15,2),item(303,15,3)]),
    {name:'Swap'},summarize,200);
  const plan = Equipment.createPlan(state,loadout,210);
  assert.equal(plan.layoutStatus,'saved-build');
  assert.equal(plan.forward.find(step=>step.id==='check-1').fromStatus,'saved-build');
  assert.equal(plan.forward.find(step=>step.id==='equip-2').from,2);
  assert.equal(plan.restore.find(step=>step.forwardId==='equip-2').destinationStatus,'saved-build');
  const disputed = plan.forward.find(step=>step.id==='equip-3');
  assert.equal(disputed.fromStatus,'ownership-conflict');
  assert.equal(disputed.from,null);
  assert.deepEqual(disputed.candidateAgents,[3,4]);
  assert.equal(plan.restore.find(step=>step.forwardId==='equip-3').unknownDestination,true);
  Equipment.recordOrigin(plan,'equip-3','4');
  assert.equal(plan.restore.find(step=>step.forwardId==='equip-3').to,4);
  assert.equal(Equipment.ownership(state,'enka:303').status,'ownership-conflict');
});
