/* Local imports of the version 1 genshin.py ZZZ export. */
const HoYoLABImport = ((Equipment, ScannerImport) => {
  const skillNames = {
    0: 'Basic Attack', 1: 'Special Attack', 2: 'Dodge', 3: 'Chain / Ultimate',
    5: 'Core Skill (raw)', 6: 'Assist'
  };
  const maxDiscLevel = {S: 15, A: 12, B: 9};
  const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
  const integer = (value, min = 1, max = Number.MAX_SAFE_INTEGER) =>
    Number.isSafeInteger(value) && value >= min && value <= max;
  const name = value => typeof value === 'string' ? value.trim() : '';

  function optionalArray(value, label) {
    if (value == null) return [];
    if (!Array.isArray(value)) throw Error(label + ' must be an array.');
    return value;
  }

  function timestamp(value, now) {
    if (typeof value !== 'string') return null;
    const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
    if (!parts) return null;
    const [, year, month, day, hour, minute, second] = parts.map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (month < 1 || month > 12 || day < 1 || day > lastDay || hour > 23 || minute > 59 || second > 59) return null;
    const at = Date.parse(value);
    return at > 0 && at <= now ? at : null;
  }

  function stat(property, lookup, subValues, sub = false) {
    if (!object(property) || !integer(property.type) || !name(property.name) ||
        !['number', 'string'].includes(typeof property.value)) throw Error('Invalid equipment stat.');
    const parsed = ScannerImport.parseStat({
      name: property.name, value: property.value, propertyId: property.type
    }, lookup.properties, subValues, sub);
    if (!Number.isFinite(parsed.value) || parsed.value < 0) throw Error('Invalid equipment stat value.');
    return parsed;
  }

  function agentStat(property) {
    if (!object(property) || !integer(property.type) || !name(property.name)) throw Error('Invalid agent stat.');
    const read = value => {
      if (value == null || value === '') return null;
      if (!['number', 'string'].includes(typeof value)) throw Error('Invalid agent stat value.');
      const number = ScannerImport.normalizeNumber(value);
      if (!Number.isFinite(number)) throw Error('Invalid agent stat value.');
      return number;
    };
    return {type: property.type, stat: name(property.name).normalize('NFKC'),
      kind: String(property.final ?? '').includes('%') ? 'pct' : 'flat',
      value: read(property.final), base: read(property.value), added: read(property.add)};
  }

  function driveDisc(row, lookup, subValues) {
    if (!object(row) || !integer(row.id) || !Equipment.slots.includes(row.position) ||
        !Object.hasOwn(maxDiscLevel, row.rarity) || !integer(row.level, 0, maxDiscLevel[row.rarity]) ||
        !integer(row.set_effect?.id) || !name(row.set_effect?.name)) throw Error('Invalid Drive Disc details.');
    const main = optionalArray(row.main_properties, 'Drive Disc main properties').map(p => stat(p, lookup, subValues));
    const substats = optionalArray(row.properties, 'Drive Disc substats').map(p => stat(p, lookup, subValues, true));
    if (main.length !== 1 || substats.length > 4 ||
        new Set([...main, ...substats].map(s => s.property_id)).size !== main.length + substats.length) {
      throw Error('Invalid Drive Disc stats.');
    }
    const setId = row.set_effect.id;
    // The export's disc ID describes a set/rarity/slot type and repeats across equipped agents.
    return {id: row.id, uid: null, set_id: setId, set: lookup.discs[setId] || name(row.set_effect.name),
      slot: row.position, rarity: row.rarity, level: row.level, maxLevel: maxDiscLevel[row.rarity],
      main, substats, locked: null, trash: null};
  }

  function engine(row, lookup, subValues) {
    if (row == null) return null;
    if (!object(row) || !integer(row.id) || !name(row.name) || !integer(row.level, 1, 60) ||
        !integer(row.refinement, 1, 5) || !Object.hasOwn(maxDiscLevel, row.rarity)) throw Error('Invalid W-Engine.');
    const stats = [
      ...optionalArray(row.main_properties, 'W-Engine main properties'),
      ...optionalArray(row.properties, 'W-Engine properties')
    ].map(p => stat(p, lookup, subValues));
    return {id: row.id, name: name(row.name), level: row.level, refinement: row.refinement,
      rarity: row.rarity, break_level: null, uid: null, locked: null, stats};
  }

  function avatar(row, at, lookup, subValues) {
    if (!object(row) || !integer(row.id) || !name(row.name) || !integer(row.level, 1, 60) ||
        !integer(row.rank, 0, 6)) throw Error('Invalid agent ID, name, level or Mindscape rank.');
    const skills = {};
    for (const skill of optionalArray(row.skills, 'Skills')) {
      if (!object(skill) || !integer(skill.type, 0) || !integer(skill.level, 1, 16)) throw Error('Invalid skill level.');
      const label = skillNames[skill.type];
      if (!label) continue;
      if (Object.hasOwn(skills, label)) throw Error('Duplicate skill type.');
      skills[label] = skill.level;
    }
    const equipmentVisible = Array.isArray(row.discs);
    const discs = optionalArray(row.discs, 'Drive Discs').map(disc => driveDisc(disc, lookup, subValues));
    if (new Set(discs.map(disc => disc.slot)).size !== discs.length) throw Error('Duplicate equipped Drive Disc slot.');
    const observedStats = optionalArray(row.properties, 'Agent properties').map(agentStat).filter(s => s.value !== null);
    const core = skills[skillNames[5]];
    if (core > 7) throw Error('Invalid Core Skill level.');
    return {agent_id: row.id, agent: lookup.agents[row.id] || name(row.name),
      build_id: 'hoyolab-' + row.id + '-' + at, snapshot: 'HoYoLAB · ' + new Date(at).toISOString().slice(0, 10),
      source: 'HoYoLAB', origin: 'hoyolab', observedAt: at, hoyolabObservations: [at], live: false,
      agent_level: row.level, promotion: null, mindscape: row.rank, core_enhancement: core == null ? null : core - 1,
      equipmentVisible, skills, discs, observedStats, weapon: engine(row.w_engine, lookup, subValues), other: {}};
  }

  function read(json, {lookup, subValues, expectedUid = '', now = Date.now()}) {
    const errors = [];
    const uid = typeof json?.uid === 'string' || Number.isSafeInteger(json?.uid) ? String(json.uid) : '';
    const agents = Array.isArray(json?.agents) ? json.agents : [];
    const at = timestamp(json?.fetched_at, now);
    if (!object(json) || json.source !== 'hoyolab') errors.push('Expected a HoYoLAB export with source "hoyolab".');
    if (json?.schema_version !== 1) errors.push('Unsupported HoYoLAB schema version. Expected version 1.');
    if (!/^\d{8,12}$/.test(uid) || Number(uid) === 0) errors.push('The export must contain a valid 8–12 digit ZZZ UID.');
    else if (expectedUid && uid !== expectedUid) errors.push('The export UID differs from the selected account.');
    if (!at) errors.push('Invalid fetched_at. Use an ISO 8601 timestamp with a timezone that is no later than now.');
    if (!agents.length) errors.push('The export must contain at least one agent.');
    const builds = [];
    const ids = new Set();
    const importReady = typeof ScannerImport?.parseStat === 'function' &&
      typeof ScannerImport?.normalizeNumber === 'function' && typeof Equipment?.observeHoYoLAB === 'function';
    if (!importReady) {
      errors.push('The HoYoLAB import scripts are out of date. Press Ctrl+F5 (Windows) or Cmd+Shift+R (Mac) to reload, then try again.');
    } else if (at && json?.schema_version === 1) {
      for (const [index, row] of agents.entries()) {
        try {
          const build = avatar(row, at, lookup, subValues);
          if (ids.has(build.agent_id)) throw Error('Duplicate agent ID.');
          ids.add(build.agent_id);
          builds.push(build);
        } catch (error) {
          errors.push('Agent row ' + (index + 1) + ' · ' + error.message);
        }
      }
    }
    return {uid, at, agentsFound: agents.length, builds, errors};
  }

  function payloadKey(build) {
    const stats = (rows = []) => rows.map(s => [s.type || s.property_id, s.kind, s.value, s.base, s.added])
      .sort((a, b) => a[0] - b[0]);
    const w = build.weapon;
    return JSON.stringify([build.agent_level, build.mindscape, build.core_enhancement, build.equipmentVisible,
      Object.entries(build.skills || {}).sort(), stats(build.observedStats),
      w && [w.id, w.level, w.refinement, stats(w.stats)],
      build.discs.slice().sort((a, b) => a.slot - b.slot).map(Equipment.fingerprint)]);
  }

  function sameBuild(state, a, b) {
    return a.origin === 'hoyolab' && a.agent_id === b.agent_id && payloadKey(a) === payloadKey(b) &&
      Equipment.buildSnapshotKey(state, a) === Equipment.buildSnapshotKey(state, b);
  }

  function mergeBuilds(state, previous, incoming) {
    const result = structuredClone(previous || []);
    for (const build of incoming) {
      const match = result.find(entry => sameBuild(state, entry, build));
      if (match) {
        match.observedAt = Math.max(match.observedAt, build.observedAt);
        match.hoyolabObservations = [...new Set([
          ...(match.hoyolabObservations || [match.observedAt]), ...(build.hoyolabObservations || [build.observedAt])
        ])].sort((a, b) => a - b);
        if (build.observedAt === match.observedAt) match.snapshot = build.snapshot;
      } else {
        const copy = structuredClone(build);
        if (result.some(entry => String(entry.build_id) === String(copy.build_id))) copy.build_id = Equipment.newId();
        result.push(copy);
      }
    }
    return result;
  }

  function plan(parsed, account = {}, derive = () => {}) {
    const summary = {newBuilds: 0, updatedBuilds: 0, historicalBuilds: 0, unchanged: 0,
      matched: 0, added: 0, ambiguous: [], transfers: []};
    const errors = parsed.errors.slice();
    const current = account.builds || [];
    const incoming = structuredClone(parsed.builds);
    const equipment = Equipment.hydrate(structuredClone(account.equipment || {}));
    if (!errors.length) {
      for (const build of incoming) {
        const prior = current.find(entry => entry.origin === 'hoyolab' && entry.agent_id === build.agent_id &&
          (entry.hoyolabObservations || [entry.observedAt]).includes(parsed.at));
        if (!prior) continue;
        if (payloadKey(prior) !== payloadKey(build)) {
          errors.push('Agent ' + build.agent_id + ' has different data at an already imported timestamp.');
          continue;
        }
        for (const disc of build.discs) {
          disc.inventoryRef = prior.discs.find(item => item.slot === disc.slot)?.inventoryRef;
        }
      }
    }
    if (errors.length) return {errors, summary};
    Object.assign(summary, Equipment.observeHoYoLAB(equipment, incoming, parsed.at));
    for (const build of incoming) {
      derive(build);
      const entries = current.filter(previous => previous.agent_id === build.agent_id);
      const same = entries.find(entry => sameBuild(equipment, entry, build));
      const newer = entries.some(entry => entry.observedAt > parsed.at && (entry.origin === 'hoyolab' ||
        (entry.origin === 'showcase' && entry.equipmentVisible !== false)));
      if (same?.observedAt >= parsed.at) summary.unchanged++;
      else if (!entries.length) summary.newBuilds++;
      else if (newer) summary.historicalBuilds++;
      else summary.updatedBuilds++;
    }
    const builds = mergeBuilds(equipment, current, incoming);
    const baseline = mergeBuilds(equipment, account.baseline || current, incoming);
    return {errors, summary, account: {...account, builds, baseline, equipment}};
  }

  return {read, plan, mergeBuilds};
})(typeof module === 'undefined' ? Equipment : require('./equipment'),
  typeof module === 'undefined' ? ScannerImport : require('./scanner'));
if (typeof module !== 'undefined') module.exports = HoYoLABImport;
