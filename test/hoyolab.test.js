const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const Equipment = require('../equipment');
const HoYoLABImport = require('../hoyolab');

const uid = '123456789';
const options = {
  now: Date.parse('2026-03-01T00:00:00Z'), expectedUid: uid,
  lookup: {agents: {}, discs: {}, properties: {11103: {name: 'HP'}, 12102: {name: 'ATK%', unit: 'pct'}}},
  subValues: {12102: 300}
};
const date = day => '2026-02-' + String(day).padStart(2, '0') + 'T12:00:00.123456+00:00';
const at = day => Date.parse(date(day));
const disk = (atk = '3%', level = 15) => ({
  id: 33141, position: 1, rarity: 'S', level,
  set_effect: {id: 33100, name: 'Yunkui Tales'},
  main_properties: [{name: 'HP', type: 11103, value: '2200'}],
  properties: [{name: 'ATK', type: 12102, value: atk}]
});
const avatar = (id, discs, extra = {}) => ({id, name: 'Agent ' + id, level: 60, rank: 2, discs, ...extra});
const input = (day, agents, extra = {}) =>
  ({source: 'hoyolab', schema_version: 1, uid: Number(uid), fetched_at: date(day), agents, ...extra});
const plan = (day, agents, account) => {
  const result = HoYoLABImport.plan(HoYoLABImport.read(input(day, agents), options), account);
  assert.equal(result.errors.length, 0, result.errors.join('\n'));
  return result;
};
const current = (account, agentId) => Equipment.latestConfirmedEntry(Equipment.buildEntries(account.equipment,
  account.builds.filter(build => build.agent_id === agentId)))?.observation;
const ref = (account, agentId) => current(account, agentId).discs[0].inventoryRef;
const showcase = (build, item, uid, observedAt) => ({
  ...build, build_id: 'showcase-' + build.agent_id, origin: 'showcase', live: true,
  observedAt, discs: [{...item, uid, inventoryRef: null}]
});

test('an older cached scanner script produces one reload error for the whole import', () => {
  const source = fs.readFileSync(require.resolve('../hoyolab'), 'utf8');
  const scanner = {read() {}};
  const importer = vm.runInNewContext(source + '\nHoYoLABImport', {Equipment, ScannerImport: scanner});
  const parsed = importer.read(input(5, [avatar(1, [disk()]), avatar(2, [])]), options);
  assert.equal(parsed.agentsFound, 2);
  assert.equal(parsed.builds.length, 0);
  assert.equal(parsed.errors.length, 1);
  assert.match(parsed.errors[0], /scripts are out of date.*reload/);
});

test('validates headers and rows and normalizes the genshin.py version 1 schema', () => {
  const engine = {id: 14161, level: 60, refinement: 2, rarity: 'S', name: 'Crimson Thirst',
    main_properties: [{name: 'Base ATK', type: 12101, value: '713'}]};
  const agent = avatar(1, [disk()], {w_engine: engine, skills: [{type: 5, level: 7}, {type: 1, level: 12}],
    properties: [{type: 5, name: 'CRIT Rate', final: '19.4%', value: '', add: ''}]});
  const parsed = HoYoLABImport.read(input(5, [agent]), options);
  assert.equal(parsed.errors.length, 0);
  const [build] = parsed.builds;
  assert.equal(parsed.uid, uid);
  assert.equal(build.observedAt, at(5));
  assert.equal(build.mindscape, 2);
  assert.equal(build.core_enhancement, 6);
  assert.equal(build.skills['Special Attack'], 12);
  assert.equal(build.observedStats[0].value, 19.4);
  assert.equal(build.observedStats[0].kind, 'pct');
  assert.equal(build.weapon.stats[0].value, 713);
  assert.equal(build.weapon.break_level, null);
  assert.equal(build.discs[0].substats[0].rolls, 1);
  assert.equal(build.discs[0].uid, null);
  for (const extra of [
    {source: 'different'}, {schema_version: 2}, {uid: '987654321'}, {uid: '00000000'},
    {fetched_at: '2026-02-30T12:00:00Z'}, {fetched_at: '2026-03-01T01:00:00Z'},
    {fetched_at: '2026-02-05T12:00:00'}, {agents: [agent, agent]}, {agents: [avatar(1, [disk(), disk()])]}
  ]) {
    const result = HoYoLABImport.plan(HoYoLABImport.read(input(5, [agent], extra), options));
    assert.ok(result.errors.length);
    assert.equal(result.account, undefined);
  }
});

test('preview leaves the account untouched and repeated observations reuse builds and distinct identical discs', () => {
  const agents = [avatar(1, [disk()]), avatar(2, [disk()])];
  const first = plan(5, agents);
  assert.equal(first.summary.newBuilds, 2);
  assert.equal(first.summary.added, 2);
  const a = ref(first.account, 1), b = ref(first.account, 2);
  assert.notEqual(a, b);
  assert.equal(Equipment.ownership(first.account.equipment, a).status, 'hoyolab');
  assert.equal(Equipment.ownership(first.account.equipment, b).agentId, 2);
  const original = JSON.stringify(first.account);
  const repeat = plan(5, agents.slice().reverse(), first.account);
  assert.equal(repeat.summary.unchanged, 2);
  assert.equal(JSON.stringify(repeat.account), original);
  const newer = plan(7, agents, first.account);
  assert.equal(newer.account.builds.length, 2);
  assert.equal(Object.keys(newer.account.equipment.discs).length, 2);
  assert.equal(current(newer.account, 1).observedAt, at(7));
  assert.equal(ref(newer.account, 1), a);
  assert.equal(ref(newer.account, 2), b);
  assert.equal(JSON.stringify(first.account), original);
});

test('a transfer reuses identity with a vacated slot and keeps flags, reservations and saved loadouts', () => {
  const first = plan(5, [avatar(1, [disk()]), avatar(2, [])]).account;
  const id = ref(first, 1);
  const item = first.equipment.discs[id];
  item.locked = true;
  item.trash = true;
  Equipment.reserve(first.equipment, id, 2, at(5));
  const loadout = Equipment.saveLoadout(first.equipment, first.builds[0], {name: 'Original'},
    () => ({stats: null, bonuses: []}), at(5), 'saved-loadout');
  const changed = plan(7, [avatar(1, []), avatar(2, [disk()])], first);
  const state = changed.account.equipment;
  assert.equal(changed.summary.transfers.length, 1);
  assert.equal(changed.summary.transfers[0].from, 1);
  assert.equal(changed.summary.transfers[0].to, 2);
  assert.equal(ref(changed.account, 2), id);
  assert.equal(Equipment.ownership(state, id).agentId, 2);
  assert.equal(Equipment.ownership(state, id).previousAgentId, 1);
  assert.equal(state.discs[id].locked, true);
  assert.equal(state.discs[id].trash, true);
  assert.equal(Equipment.reservation(state, id), 2);
  assert.deepEqual(Equipment.loadoutReferences(state, state.loadouts[loadout.id]), [id, null, null, null, null, null]);
  assert.equal(changed.account.builds.length, 4);
});

test('partial imports and ambiguous matches never free gear or move an unconfirmed identity', () => {
  const first = plan(5, [avatar(1, [disk()]), avatar(2, [disk()])]).account;
  const a = ref(first, 1), b = ref(first, 2);
  const partial = plan(6, [avatar(3, [disk()]), avatar(1, undefined)], first);
  const state = partial.account.equipment;
  const unresolved = ref(partial.account, 3);
  assert.equal(partial.summary.ambiguous.length, 1);
  assert.equal(partial.summary.transfers.length, 0);
  assert.deepEqual(new Set(Equipment.matchingChoices(state, unresolved).map(item => item.key)), new Set([a, b]));
  assert.equal(Equipment.ownership(state, a).agentId, 1);
  assert.equal(Equipment.ownership(state, b).agentId, 2);
  assert.equal(Equipment.ownership(state, unresolved).status, 'unknown');
  assert.equal(Equipment.borrowingCandidates(state, 1).length, 0);
  Equipment.reconcile(state, unresolved, b);
  assert.equal(Equipment.resolve(state, unresolved), b);
  assert.equal(Equipment.ownership(state, b).agentId, 3);
  assert.equal(Equipment.ownership(state, a).agentId, 1);

  const scanner = Equipment.hydrate();
  const scanRow = first.equipment.discs[a];
  Equipment.importScan(scanner, [scanRow], 'batch', at(2));
  const scannerId = Object.keys(scanner.discs)[0];
  Equipment.verifyUnequipped(scanner, scannerId, at(3), true);
  assert.equal(Equipment.borrowingCandidates(scanner, 1).length, 1);
  const review = plan(6, [avatar(3, [disk()])], {equipment: scanner}).account.equipment;
  assert.equal(Equipment.ownership(review, scannerId).status, 'unknown');
  assert.equal(Equipment.borrowingCandidates(review, 1).length, 0);
});

test('older imports preserve current ownership and build recency, and Enka can supersede HoYoLAB', () => {
  const first = plan(5, [avatar(1, [disk()])]).account;
  const id = ref(first, 1);
  const enka = showcase(first.builds[0], first.builds[0].discs[0], '4321', at(8));
  Equipment.observeShowcase(first.equipment, [enka], at(8));
  first.builds.push(enka);
  assert.equal(current(first, 1).origin, 'showcase');
  assert.equal(Equipment.resolve(first.equipment, id), 'enka:4321');
  assert.equal(Equipment.ownership(first.equipment, id).status, 'occupied');
  const newer = plan(9, [avatar(1, [], {level: 60}), avatar(2, [disk()])], first);
  const state = newer.account.equipment;
  assert.equal(Equipment.ownership(state, id).agentId, 2);
  assert.equal(current(newer.account, 1).origin, 'hoyolab');
  const older = plan(6, [avatar(1, [disk()], {level: 50})], newer.account);
  assert.equal(older.summary.historicalBuilds, 1);
  assert.equal(current(older.account, 1).agent_level, 60);
  assert.equal(Equipment.ownership(older.account.equipment, id).agentId, 2);
  assert.equal(Equipment.ownership(older.account.equipment, id).at, at(9));
  const repeated = plan(5, [avatar(1, [disk()])], older.account);
  assert.equal(repeated.account.builds.length, older.account.builds.length);
  assert.equal(repeated.summary.added, 0);
  const restored = Equipment.hydrate();
  Equipment.mergeBackup(restored, JSON.parse(JSON.stringify(older.account.equipment)));
  assert.equal(Equipment.ownership(restored, id).agentId, 2);
  assert.equal(Equipment.equipmentLayout(restored, 2).status, 'hoyolab');
});

test('a newer showcase without equipment leaves the HoYoLAB build current', () => {
  const account = plan(5, [avatar(1, [disk()])]).account;
  const id = ref(account, 1);
  const partial = {
    ...showcase(account.builds[0], account.builds[0].discs[0], null, at(6)),
    equipmentVisible: false, discs: []
  };
  Equipment.observeShowcase(account.equipment, [partial], at(6));
  account.builds.push(partial);
  assert.equal(current(account, 1).origin, 'hoyolab');
  assert.equal(Equipment.ownership(account.equipment, id).status, 'hoyolab');
  const visible = showcase(account.builds[0], account.builds[0].discs[0], null, at(7));
  Equipment.observeShowcase(account.equipment, [visible], at(7));
  account.builds.push(visible);
  assert.equal(current(account, 1).origin, 'showcase');
  assert.equal(visible.discs[0].inventoryRef, id);
  assert.equal(Object.keys(account.equipment.discs).length, 1);
});
