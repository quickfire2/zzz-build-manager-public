/* Account-local equipment, independent of the DOM and the build editor. */
const Equipment = (() => {
  const slots = [1, 2, 3, 4, 5, 6];
  const copy = value => structuredClone(value);
  const map = value => Object.assign(Object.create(null), value);
  const newId = () => globalThis.crypto?.randomUUID?.() ??
    Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const localId = () => 'local:' + newId();
  const enkaId = uid => /^[1-9]\d*$/.test(String(uid ?? '')) ? 'enka:' + uid : null;
  const textKey = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s’'_-]/g, '');
  const savedClaims = new WeakMap();

  function hydrate(data = {}) {
    data = data || {};
    const state = {
      version: 2,
      discs: map(data.discs),
      aliases: map(data.aliases),
      owners: map(data.owners),
      reservations: map(data.reservations),
      showcaseAt: Number(data.showcaseAt) || 0,
      layouts: map(data.layouts),
      showcasedAgents: Array.isArray(data.showcasedAgents) ? data.showcasedAgents.map(Number) : null,
      savedBuildsAt: Number.isFinite(data.savedBuildsAt) ? data.savedBuildsAt : null,
      savedLayouts: map(data.savedLayouts),
      includeSavedBorrowing: data.includeSavedBorrowing,
      scannerImports: map(data.scannerImports),
      loadouts: map(data.loadouts),
      plans: map(data.plans)
    };
    if (!Array.isArray(state.showcasedAgents)) {
      state.showcasedAgents = Object.entries(state.layouts)
        .filter(([, layout]) => layout.at === state.showcaseAt).map(([id]) => Number(id));
    }
    indexSavedClaims(state);
    return state;
  }

  function resolve(state, id) {
    if (!id) return null;
    const seen = new Set();
    while (state.aliases[id] && !seen.has(id)) {
      seen.add(id);
      id = state.aliases[id];
    }
    return id;
  }

  function reference(state, disc) {
    const id = resolve(state, disc?.inventoryRef || enkaId(disc?.uid));
    return state.discs[id] ? id : null;
  }

  function fingerprint(disc) {
    function statKey(stat) {
      const value = Number(stat.value);
      return [Number(stat.property_id) || textKey(stat.stat), stat.kind,
        Number.isFinite(value) ? Math.round(value * 100) / 100 : null];
    }
    if (!disc?.main?.length || !Array.isArray(disc.substats)) return null;
    return JSON.stringify([
      Number(disc.set_id) || textKey(disc.set), Number(disc.slot), disc.rarity, Number(disc.level),
      disc.main.map(statKey).sort(), disc.substats.map(statKey).sort()
    ]);
  }

  function indexByStats(discs) {
    const index = new Map();
    for (const disc of discs) {
      const key = fingerprint(disc);
      if (!key) continue;
      const group = index.get(key) || [];
      group.push(disc);
      index.set(key, group);
    }
    return index;
  }

  function addDisc(state, id, disc, source, at) {
    state.discs[id] = {...copy(disc), key: id, inventoryRef: id, source, updatedAt: at,
      uid: enkaId(disc.uid) ? String(disc.uid) : null};
    return id;
  }

  function seedSnapshots(state, builds, at) {
    for (const build of builds) {
      // Older editor versions could leave a real UID on hypothetical disc edits.
      if (!build.origin && build.source && build.source !== 'Enka public data') continue;
      if (build.origin === 'editor') continue;
      for (const disc of build.discs) {
        const id = enkaId(disc.uid);
        if (id && !state.discs[id]) addDisc(state, id, disc, 'Enka snapshot', at);
      }
    }
  }

  function ownership(state, id) {
    id = resolve(state, id);
    const record = state.owners[id] || {};
    if (record.unequippedAt && record.unequippedAt > (record.at || 0)) {
      return {status: 'available', lastAgentId: record.agentId, at: record.unequippedAt};
    }
    if (record.agentId && record.at === state.showcaseAt) return {...record, status: 'occupied'};
    const claims = (savedClaims.get(state)?.[id] || [])
      .filter(claim => !record.at || !claim.savedAt || claim.savedAt > record.at);
    if (claims.length) {
      const sorted = claims.slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      const latest = sorted[0];
      const history = {lastAgentId: record.agentId, lastConfirmedAt: record.at};
      if (sorted.length > 1 && (sorted.some(claim => !claim.savedAt) || latest.savedAt === sorted[1].savedAt)) {
        return {status: 'ownership-conflict', candidates: sorted, ...history};
      }
      // An undated snapshot cannot displace a confirmed observation.
      if (!record.agentId || latest.savedAt > record.at) return {status: 'saved-build', ...latest, ...history};
    }
    return record.agentId ? {...record, status: 'last-known'} : {status: 'unknown'};
  }

  function verifyUnequipped(state, id, at, verified) {
    id = resolve(state, id);
    const record = state.owners[id] ||= {};
    record.unequippedAt = verified ? at : 0;
    record.verificationEditedAt = at;
  }

  function reservation(state, id) {
    return state.reservations[resolve(state, id)]?.agentId || null;
  }

  function reserve(state, id, agentId, at) {
    state.reservations[resolve(state, id)] = {agentId: Number(agentId) || null, at};
  }

  function mergeOwnerRecords(a = {}, b = {}) {
    const recent = (a.at || 0) >= (b.at || 0) ? a : b;
    const verification = (a.verificationEditedAt || 0) >= (b.verificationEditedAt || 0) ? a : b;
    return {...recent, unequippedAt: verification.unequippedAt,
      verificationEditedAt: verification.verificationEditedAt};
  }

  function shareScan(a, b) {
    return (a.scanBatches || []).some(batch => b.scanBatches?.includes(batch));
  }

  function mergeDisc(state, from, to) {
    from = resolve(state, from);
    to = resolve(state, to);
    const item = state.discs[from];
    const kept = state.discs[to];
    if (!item || !kept || from === to || item.uid) throw Error('Choose a scanner copy and a different disc.');
    if (shareScan(item, kept)) throw Error('These discs were separate rows in the same scan.');
    const fromReservation = reservation(state, from);
    const toReservation = reservation(state, to);
    if (fromReservation && toReservation && fromReservation !== toReservation) {
      throw Error('These discs have different reservations. Clear one before matching them.');
    }
    if (fromReservation && !toReservation) state.reservations[to] = state.reservations[from];
    state.owners[to] = mergeOwnerRecords(state.owners[to], state.owners[from]);
    kept.scanBatches = [...new Set([...(kept.scanBatches || []), ...(item.scanBatches || [])])];
    if ((item.scannedAt || 0) > (kept.scannedAt || 0)) {
      kept.scannedAt = item.scannedAt;
      kept.scanNumber = item.scanNumber;
    }
    kept.locked ??= item.locked;
    kept.trash ??= item.trash;
    state.aliases[from] = to;
    delete state.discs[from];
    delete state.reservations[from];
    delete state.owners[from];
    return to;
  }

  function matchingChoices(state, id, index = indexByStats(Object.values(state.discs))) {
    const disc = state.discs[id];
    if (!disc || disc.uid || disc.source !== 'Scanner') return [];
    return (index.get(fingerprint(disc)) || []).filter(candidate =>
      candidate.key !== id && candidate.source !== 'Build editor' && !shareScan(disc, candidate));
  }

  function reconcile(state, id, target) {
    if (target && !matchingChoices(state, id).some(candidate => candidate.key === target)) {
      throw Error('This match is no longer available.');
    }
    if (target) return mergeDisc(state, id, target);
    if (!state.discs[id] || state.discs[id].uid) throw Error('This scanner disc is no longer available.');
    state.discs[id].match = 'separate';
    return id;
  }

  function autoMatchShowcase(state, observed) {
    const index = indexByStats(Object.values(state.discs).filter(disc => disc.source !== 'Build editor'));
    for (const group of index.values()) {
      if (group.length !== 2) continue;
      const confirmed = group.find(disc => disc.uid && observed.has(disc.key));
      const scanned = group.find(disc => disc.source === 'Scanner' && !disc.uid && disc.match !== 'separate');
      if (!confirmed || !scanned || shareScan(confirmed, scanned)) continue;
      const a = reservation(state, scanned.key);
      const b = reservation(state, confirmed.key);
      if (a && b && a !== b) continue;
      mergeDisc(state, scanned.key, confirmed.key);
    }
  }

  function observeShowcase(state, builds, at) {
    if (at <= state.showcaseAt) return;
    const observed = new Map();
    for (const build of builds) {
      if (!build.equipmentVisible) continue;
      const agentId = Number(build.agent_id);
      const previous = state.layouts[agentId];
      const layout = slots.map(() => null);
      for (const disc of build.discs) {
        const previousId = resolve(state, previous?.slots[disc.slot - 1]);
        const sameAnonymous = previousId && !state.discs[previousId]?.uid &&
          fingerprint(state.discs[previousId]) === fingerprint(disc);
        const id = enkaId(disc.uid) || (sameAnonymous ? previousId : localId());
        disc.inventoryRef = id;
        layout[disc.slot - 1] = id;
        if (!observed.has(id)) observed.set(id, []);
        observed.get(id).push({disc, agentId});
      }
      state.layouts[agentId] = {at, slots: layout};
    }
    state.showcaseAt = at;
    state.showcasedAgents = builds.map(build => Number(build.agent_id));
    const uniqueObservations = new Set();
    for (const [id, entries] of observed) {
      // A duplicated UID with contradictory placements is unusable as ownership evidence.
      if (entries.length !== 1) continue;
      const [{disc, agentId}] = entries;
      const prior = state.discs[id];
      addDisc(state, id, {...prior, ...disc, locked: disc.locked ?? prior?.locked,
        trash: disc.trash ?? prior?.trash}, 'Enka showcase', at);
      const record = state.owners[id] || {};
      if (record.at && record.at >= at) continue;
      const transferred = record.agentId && record.agentId !== agentId;
      state.owners[id] = {...record, agentId, at,
        previousAgentId: transferred ? record.agentId : record.previousAgentId,
        transferredAt: transferred ? at : record.transferredAt};
      uniqueObservations.add(id);
    }
    autoMatchShowcase(state, uniqueObservations);
    indexSavedClaims(state);
  }

  function savedBuildTimestamp(entry, now = Date.now()) {
    for (const raw of [entry.snapshot_at, entry.snapshotAt, entry.captured_at, entry.capturedAt,
      entry.created_at, entry.createdAt]) {
      let at = null;
      if (typeof raw === 'number' || /^\d{10}(?:\d{3})?$/.test(String(raw))) {
        const number = Number(raw);
        at = number < 1e12 ? number * 1000 : number;
      } else if (typeof raw === 'string' &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) {
        at = Date.parse(raw);
      }
      if (Number.isFinite(at) && at > 0 && at <= now) return at;
    }
    return null;
  }

  function latestSavedBuild(builds) {
    const dated = builds.every(build => build.savedAt);
    return builds.slice().sort((a, b) => (dated ? b.savedAt - a.savedAt : 0) ||
      enkaBuildId(b) - enkaBuildId(a))[0];
  }

  function observeSavedBuilds(state, builds, checkedAt) {
    if (state.savedBuildsAt !== null && checkedAt <= state.savedBuildsAt) return false;
    const byAgent = new Map();
    for (const build of builds) {
      if (build.origin !== 'enka-saved' || build.enkaArchived || cachedShowcase(build)) continue;
      const agentId = Number(build.agent_id);
      if (!agentId) continue;
      if (!byAgent.has(agentId)) byAgent.set(agentId, []);
      byAgent.get(agentId).push(build);
    }
    if (!checkedAt && !byAgent.size) return false;
    const layouts = map();
    for (const [agentId, entries] of byAgent) {
      const latest = latestSavedBuild(entries);
      if (latest.equipmentVisible === false) continue;
      const layout = slots.map(slot => enkaId(latest.discs.find(disc => disc.slot === slot)?.uid));
      const savedAt = latest.savedAt > 0 && (!checkedAt || latest.savedAt <= checkedAt) ? latest.savedAt : null;
      layouts[agentId] = {slots: layout, savedAt, buildId: enkaBuildId(latest) || null, weapon: copy(latest.weapon)};
      seedSnapshots(state, [latest], checkedAt);
    }
    state.savedLayouts = layouts;
    state.savedBuildsAt = checkedAt;
    indexSavedClaims(state);
    return true;
  }

  function indexSavedClaims(state) {
    const index = map();
    const showcased = new Set(state.showcasedAgents);
    for (const [id, layout] of Object.entries(state.savedLayouts)) {
      const agentId = Number(id);
      if (showcased.has(agentId)) continue;
      for (const discId of new Set(layout.slots)) {
        if (!/^enka:[1-9]\d*$/.test(discId || '')) continue;
        (index[discId] ||= []).push({agentId, savedAt: layout.savedAt, buildId: layout.buildId});
      }
    }
    savedClaims.set(state, index);
  }

  function equipmentLayout(state, agentId) {
    const live = state.layouts[agentId];
    if (state.showcasedAgents.includes(Number(agentId))) {
      return live && {...live, status: live.at === state.showcaseAt ? 'occupied' : 'last-known'};
    }
    const saved = state.savedLayouts[agentId];
    if (saved && (!live || saved.savedAt > live.at)) return {...saved, status: 'saved-build'};
    return live && {...live, status: 'last-known'};
  }

  function attachScan(disc, row, batch, at) {
    disc.scanBatches = [...new Set([...(disc.scanBatches || []), batch])];
    if ((disc.scannedAt || 0) <= at) {
      disc.scannedAt = at;
      disc.scanNumber = row.scanNumber;
      disc.maxLevel ??= row.maxLevel;
    }
    disc.locked ??= row.locked;
    disc.trash ??= row.trash;
  }

  function importScan(state, rows, batch, at) {
    if (state.scannerImports[batch]) return {duplicate: true};
    const existing = indexByStats(Object.values(state.discs).filter(disc => disc.source !== 'Build editor'));
    const grouped = indexByStats(rows);
    const result = {matched: 0, added: 0, ambiguous: 0};
    for (const [key, group] of grouped) {
      const candidates = existing.get(key) || [];
      if (group.length === 1 && candidates.length === 1 && candidates[0].match !== 'pending') {
        attachScan(candidates[0], group[0], batch, at);
        result.matched++;
        continue;
      }
      for (const row of group) {
        const id = addDisc(state, localId(), row, 'Scanner', at);
        const disc = state.discs[id];
        attachScan(disc, row, batch, at);
        if (candidates.length) {
          disc.match = 'pending';
          result.ambiguous++;
        } else {
          result.added++;
        }
      }
    }
    state.scannerImports[batch] = at;
    return result;
  }

  function saveLoadout(state, build, details, summarize, at, id = newId()) {
    const buildSnapshot = copy(build);
    const discRefs = slots.map(slot => {
      const disc = buildSnapshot.discs.find(item => item.slot === slot);
      if (!disc) return null;
      let key = reference(state, disc);
      if (!disc.inventoryRef && key && build.origin === 'editor' &&
          fingerprint(state.discs[key]) !== fingerprint(disc)) key = null;
      if (!key) {
        // A speculative disc in a manual build has its own identity.
        disc.uid = null;
        key = addDisc(state, localId(), disc, 'Build editor', at);
      }
      disc.inventoryRef = key;
      build.discs.find(item => item.slot === slot).inventoryRef = key;
      return key;
    });
    const original = state.loadouts[id];
    const {stats, bonuses} = summarize(buildSnapshot);
    const loadout = {id, agentId: Number(build.agent_id), name: details.name || defaultLoadoutName(buildSnapshot),
      autoName: details.autoName ?? !details.name, notes: details.notes, discRefs, build: buildSnapshot, stats, bonuses,
      createdAt: original?.createdAt || at, modifiedAt: at, preferred: original?.preferred || false};
    if (original?.alternateNames) loadout.alternateNames = copy(original.alternateNames);
    const key = buildSnapshotKey(state, buildSnapshot, discRefs);
    const match = Object.values(state.loadouts).find(entry => entry.id !== id &&
      buildSnapshotKey(state, entry.build, entry.discRefs) === key);
    if (match) {
      mergeLoadouts(match, loadout);
      if (original) delete state.loadouts[id];
      return match;
    }
    state.loadouts[id] = loadout;
    return loadout;
  }

  function buildSnapshotKey(state, build, discRefs) {
    const weapon = build.weapon;
    return JSON.stringify([
      Number(build.agent_id), Number(build.agent_level), Number(build.promotion),
      Number(build.mindscape), Number(build.core_enhancement), Number(build.other?.UpgradeId) || 0,
      Boolean(build.other?.IsUpgradeUnlocked),
      Object.entries(build.skills || {}).map(([skill, value]) => [skill, Number(value)]).sort(),
      weapon ? [Number(weapon.id), enkaId(weapon.uid), Number(weapon.level), Number(weapon.break_level),
        Number(weapon.refinement)] : null,
      slots.map(slot => {
        const disc = build.discs.find(item => item.slot === slot);
        if (!disc) return null;
        let id = resolve(state, discRefs?.[slot - 1] || disc.inventoryRef || enkaId(disc.uid));
        if (!discRefs && !disc.inventoryRef && build.origin === 'editor' && state.discs[id] &&
            fingerprint(state.discs[id]) !== fingerprint(disc)) id = null;
        return [id || ['untracked', String(build.build_id ?? '')], fingerprint(disc)];
      })
    ]);
  }

  function enkaBuildId(build) {
    return Number(build.syncKey?.split(':').at(-1) ?? build.build_id) || 0;
  }

  function cachedShowcase(build) {
    return build.enkaShowcase ?? build.snapshot === 'Saved showcase';
  }

  function buildEntries(state, builds) {
    const entries = [];
    const byBuild = new Map();
    const rank = build => {
      if (build.origin === 'enka-saved' && !build.enkaArchived && !cachedShowcase(build)) return 3;
      if (build.origin === 'showcase' && build.live) return 2;
      return build.enkaArchived ? 0 : 1;
    };
    for (const build of builds) {
      const current = build.origin === 'showcase' && !!build.live;
      const fromEnka = build.origin === 'showcase' || build.origin === 'enka-saved' ||
        (build.origin !== 'editor' && build.source === 'Enka public data');
      const key = fromEnka ? buildSnapshotKey(state, build) : null;
      const entry = key && byBuild.get(key);
      if (entry) {
        entry.ids.add(String(build.build_id));
        entry.live ||= current;
        if (rank(build) > rank(entry.build) ||
            (rank(build) === rank(entry.build) && enkaBuildId(build) > enkaBuildId(entry.build))) entry.build = build;
        continue;
      }
      const listed = {build, live: current, ids: new Set([String(build.build_id)])};
      entries.push(listed);
      if (key) byBuild.set(key, listed);
    }
    return entries;
  }

  function snapshotDate(value) {
    return String(value ?? '').match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  }

  function defaultLoadoutName(build) {
    const date = snapshotDate(build.snapshot);
    const suffix = date ? ' · ' + date : '';
    return String(build.agent || 'Loadout').slice(0, 100 - suffix.length) + suffix;
  }

  function normalizeLoadoutName(loadout) {
    if (typeof loadout.autoName === 'boolean') return false;
    const currentName = String(loadout.name ?? '').trim();
    const snapshot = String(loadout.build.snapshot || 'Saved build').trim();
    loadout.autoName = !currentName || currentName === snapshot ||
      currentName.replace(/ \((?:\d+|copy)\)$/, '') === snapshot;
    if (loadout.autoName) loadout.name = defaultLoadoutName(loadout.build);
    return true;
  }

  function mergeLoadouts(kept, other) {
    normalizeLoadoutName(kept);
    normalizeLoadoutName(other);
    const otherNameWins = kept.autoName && (!other.autoName ||
      (snapshotDate(other.name) && !snapshotDate(kept.name)));
    const customNames = [!kept.autoName && kept.name, !other.autoName && other.name,
      ...(kept.alternateNames || []), ...(other.alternateNames || [])].filter(Boolean);
    if (otherNameWins) {
      kept.name = other.name;
      kept.autoName = other.autoName;
    }
    const alternateNames = [...new Set(customNames)].filter(name => name !== kept.name && name !== kept.name + ' (copy)');
    if (alternateNames.length) kept.alternateNames = alternateNames;
    else delete kept.alternateNames;
    const notes = [kept.notes, other.notes].filter(Boolean).flatMap(note => note.split('\n\n'));
    kept.notes = [...new Set(notes)].join('\n\n');
    kept.preferred ||= other.preferred;
    kept.createdAt = Math.min(kept.createdAt || other.createdAt, other.createdAt || kept.createdAt);
    kept.modifiedAt = Math.max(kept.modifiedAt || 0, other.modifiedAt || 0);
    if (!kept.stats && other.stats) {
      kept.stats = other.stats;
      kept.bonuses = other.bonuses;
    }
  }

  function deduplicateLoadouts(state) {
    const byBuild = new Map();
    const removed = new Map();
    let changed = false;
    const loadouts = Object.values(state.loadouts).sort((a, b) =>
      Number(Boolean(b.preferred)) - Number(Boolean(a.preferred)) || a.createdAt - b.createdAt);
    for (const loadout of loadouts) {
      changed = normalizeLoadoutName(loadout) || changed;
      const key = buildSnapshotKey(state, loadout.build, loadout.discRefs);
      const match = byBuild.get(key);
      if (match) {
        mergeLoadouts(match, loadout);
        removed.set(loadout.id, match.id);
        delete state.loadouts[loadout.id];
      } else {
        byBuild.set(key, loadout);
      }
    }
    return {removed, changed: changed || removed.size > 0};
  }

  function saveMissingLoadouts(state, builds, summarize, at) {
    const savedSnapshots = new Set(Object.values(state.loadouts).map(loadout =>
      buildSnapshotKey(state, loadout.build, loadout.discRefs)));
    const created = [];
    for (const build of builds) {
      const key = buildSnapshotKey(state, build);
      if (savedSnapshots.has(key)) continue;
      const loadout = saveLoadout(state, build, {notes: ''}, summarize, at);
      savedSnapshots.add(buildSnapshotKey(state, loadout.build, loadout.discRefs));
      created.push(loadout);
    }
    return created;
  }

  function preferLoadout(state, id, at) {
    const chosen = state.loadouts[id];
    for (const loadout of Object.values(state.loadouts)) {
      if (loadout.agentId !== chosen.agentId) continue;
      const preferred = loadout.id === id ? !chosen.preferred : false;
      if (loadout.preferred !== preferred) {
        loadout.preferred = preferred;
        loadout.modifiedAt = at;
      }
    }
  }

  function canBorrow(state, disc, owner = ownership(state, disc.key)) {
    return !disc.trash && disc.match !== 'pending' && !reservation(state, disc.key) &&
      (owner.status === 'available' || (state.includeSavedBorrowing === true && owner.status === 'saved-build'));
  }

  function borrowingCandidates(state, slot) {
    return Object.values(state.discs).filter(disc => disc.slot === slot && canBorrow(state, disc));
  }

  function loadoutReferences(state, loadout) {
    return loadout.discRefs.map(id => resolve(state, id));
  }

  function findConflicts(state, selections) {
    const discs = new Map();
    const agents = new Map();
    const engines = new Map();
    function add(map, id, selection) {
      if (!id) return;
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(selection);
    }
    for (const selection of selections) {
      add(agents, selection.agentId, selection);
      add(engines, enkaId(selection.weapon?.uid), selection);
      for (const id of new Set(loadoutReferences(state, selection))) add(discs, id, selection);
    }
    return {discs, agents, engines};
  }

  function checklistRows(plan) {
    const removes = [];
    const equips = [];
    for (const slot of slots) {
      const original = plan.originals[slot - 1];
      const target = plan.targets[slot - 1];
      if (original && target && original.discId === target.discId) {
        if (original.status !== 'occupied' && original.status !== 'reported') {
          equips.push({...target, id: 'check-' + slot, from: plan.agentId,
            to: plan.agentId, fromStatus: original.status, verifyOnly: true});
        }
        continue;
      }
      if (original) removes.push({...original, id: 'remove-' + slot,
        from: plan.agentId, to: null, fromStatus: original.status, remove: true});
      if (target) equips.push({...target, id: 'equip-' + slot, to: plan.agentId});
    }
    plan.forward = [...removes, ...equips];
    plan.restore = plan.forward.slice().reverse().filter(step => !step.verifyOnly).map(step => ({
      discId: step.discId, from: step.to, to: step.from, fromStatus: 'planned',
      disc: step.disc, id: 'restore-' + step.id, forwardId: step.id,
      destinationStatus: step.fromStatus, unknownDestination: step.unknownOrigin
    }));
  }

  function createPlan(state, loadout, at) {
    const agentId = loadout.agentId;
    const layout = equipmentLayout(state, agentId);
    const originals = slots.map(slot => {
      const discId = resolve(state, layout?.slots[slot - 1]);
      const owner = ownership(state, discId);
      if (!discId || owner.status === 'available' || owner.status === 'ownership-conflict' ||
          (owner.agentId && owner.agentId !== agentId)) return null;
      return {discId, disc: copy(state.discs[discId]), status: owner.status};
    });
    const targets = slots.map(slot => {
      const discId = resolve(state, loadout.discRefs[slot - 1]);
      if (!discId) return null;
      const owner = ownership(state, discId);
      const disc = copy(state.discs[discId] || loadout.build.discs.find(d => d.slot === slot));
      if (owner.status === 'occupied' && owner.agentId === agentId) {
        originals[slot - 1] = {discId, disc, status: 'occupied'};
      }
      return {discId, disc, from: owner.agentId || null, fromStatus: owner.status,
        unknownOrigin: owner.status === 'unknown' || owner.status === 'ownership-conflict',
        candidateAgents: owner.candidates?.map(claim => claim.agentId)};
    });
    const plan = {id: newId(), at, loadoutName: loadout.name, agentId, originals, targets,
      layoutStatus: layout?.status || 'unknown',
      completed: {}};
    checklistRows(plan);
    state.plans[plan.id] = plan;
    return plan;
  }

  function recordOrigin(plan, stepId, value) {
    const step = plan.forward.find(row => row.id === stepId);
    const target = plan.targets.find(row => row?.discId === step?.discId);
    if (!step || !target || plan.completed[stepId]) return;
    target.from = Number(value) || null;
    target.fromStatus = target.from ? 'reported' : value === 'available' ? 'reported-available' : 'unknown';
    target.unknownOrigin = !value;
    checklistRows(plan);
  }

  function recordOriginalDisc(state, plan, slot, discId) {
    if (Object.keys(plan.completed).length) throw Error('Clear completed steps before changing the original equipment.');
    const disc = state.discs[resolve(state, discId)];
    if (discId && (!disc || disc.slot !== slot)) throw Error('Choose a disc that fits this slot.');
    if (disc && plan.targets[slot - 1] && resolve(state, plan.targets[slot - 1].discId) === disc.key) {
      // Keep the canonical identity if it was reconciled after the plan was created.
      plan.targets[slot - 1].discId = disc.key;
    }
    plan.originals[slot - 1] = disc ? {discId: disc.key, disc: copy(disc), status: 'reported'} : null;
    checklistRows(plan);
  }

  function mergeBackup(state, backup) {
    const incoming = hydrate(copy(backup));
    for (const [id, disc] of Object.entries(incoming.discs)) {
      const existing = state.discs[resolve(state, id)];
      if (!existing) {
        state.discs[id] = disc;
        continue;
      }
      const newer = (disc.updatedAt || 0) > (existing.updatedAt || 0);
      const updateStats = newer && (existing.source !== 'Enka showcase' || disc.source === 'Enka showcase');
      if (updateStats && existing.key === id) Object.assign(existing, disc, {
        scanBatches: [...new Set([...(existing.scanBatches || []), ...(disc.scanBatches || [])])]
      });
      else existing.scanBatches = [...new Set([...(existing.scanBatches || []), ...(disc.scanBatches || [])])];
    }
    for (const [id, target] of Object.entries(incoming.aliases)) {
      const to = resolve(state, resolve(incoming, target));
      if (id === to || state.aliases[id] || !state.discs[to]) continue;
      if (state.discs[id]) {
        try { mergeDisc(state, id, to); } catch { /* Keep both when a prior match conflicts with local data. */ }
      } else {
        state.aliases[id] = to;
      }
    }
    for (const [id, owner] of Object.entries(incoming.owners)) {
      const key = resolve(state, id);
      state.owners[key] = mergeOwnerRecords(state.owners[key], owner);
    }
    for (const [id, record] of Object.entries(incoming.reservations)) {
      const key = resolve(state, id);
      if (record.at > (state.reservations[key]?.at || 0)) state.reservations[key] = record;
    }
    for (const [id, layout] of Object.entries(incoming.layouts)) {
      if (layout.at > (state.layouts[id]?.at || 0)) state.layouts[id] = layout;
    }
    if (incoming.showcaseAt > state.showcaseAt) {
      state.showcaseAt = incoming.showcaseAt;
      state.showcasedAgents = incoming.showcasedAgents;
    }
    if (incoming.savedBuildsAt !== null &&
        (state.savedBuildsAt === null || incoming.savedBuildsAt > state.savedBuildsAt)) {
      state.savedBuildsAt = incoming.savedBuildsAt;
      state.savedLayouts = incoming.savedLayouts;
    }
    state.includeSavedBorrowing ??= incoming.includeSavedBorrowing;
    indexSavedClaims(state);
    Object.assign(state.scannerImports, incoming.scannerImports);
    for (const [id, loadout] of Object.entries(incoming.loadouts)) {
      if (loadout.modifiedAt > (state.loadouts[id]?.modifiedAt || 0)) state.loadouts[id] = loadout;
    }
    const preferred = new Set();
    for (const loadout of Object.values(state.loadouts).sort((a, b) => b.modifiedAt - a.modifiedAt)) {
      if (!loadout.preferred) continue;
      if (preferred.has(loadout.agentId)) loadout.preferred = false;
      preferred.add(loadout.agentId);
    }
    for (const [id, plan] of Object.entries(incoming.plans)) {
      if (!state.plans[id] || (plan.modifiedAt || plan.at) > (state.plans[id].modifiedAt || state.plans[id].at)) {
        state.plans[id] = plan;
      }
    }
  }

  return {slots, newId, enkaId, textKey, hydrate, resolve, reference, fingerprint, indexByStats,
    seedSnapshots, ownership, verifyUnequipped, reservation, reserve, observeShowcase,
    savedBuildTimestamp, latestSavedBuild, observeSavedBuilds, equipmentLayout,
    importScan, matchingChoices, reconcile, saveLoadout, saveMissingLoadouts, preferLoadout,
    buildEntries, enkaBuildId, cachedShowcase, defaultLoadoutName, deduplicateLoadouts,
    canBorrow, borrowingCandidates, loadoutReferences, findConflicts, createPlan, recordOrigin, recordOriginalDisc, mergeBackup};
})();
if (typeof module !== 'undefined') module.exports = Equipment;
