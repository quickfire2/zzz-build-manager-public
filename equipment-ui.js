/* Equipment workspace and its connection to the existing agent build editor. */
const equipmentRoot = $('equipmentWorkspace');
const statusNames = {
  available: 'Available · verified in game',
  occupied: 'Equipped · Live showcase',
  hoyolab: 'Equipped · HoYoLAB',
  'saved-build': 'Equipped · Saved build',
  'ownership-conflict': 'Ownership conflict',
  'last-known': 'Last known owner',
  unknown: 'Unknown ownership',
  reserved: 'Reserved',
  conflict: 'Conflict',
  pending: 'Match needs review',
  reported: 'Reported in game'
};
const emptyInventoryFilters = () => ({
  query: '', set: '', slot: '', min: '', max: '', stat: '', owner: '', status: '', sort: 'level-desc', page: 0
});
let equipmentView = 'agents';
let inventoryFilters = emptyInventoryFilters();
let loadoutAgent = '';
let loadoutId = '';
let compareId = '';
let editingLoadout = null;
let teamSelections = [];
let planId = '';
let planDirection = 'forward';

function resetEquipmentView() {
  inventoryFilters = emptyInventoryFilters();
  loadoutAgent = loadoutId = compareId = planId = '';
  planDirection = 'forward';
  editingLoadout = null;
  teamSelections = [];
  if (loadoutDialog.open) loadoutDialog.close();
  showEquipmentView('agents', false);
}

function showEquipmentView(view, focus = true) {
  if (view !== equipmentView) $('message').hidden = true;
  equipmentView = view;
  $('buildWorkspace').hidden = view !== 'agents';
  equipmentRoot.hidden = view === 'agents';
  $('workspace').classList.toggle('equipment-mode', view !== 'agents');
  for (const button of document.querySelectorAll('[data-equipment-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset.equipmentView === view));
  }
  renderEquipmentView();
  if (focus && view !== 'agents') equipmentRoot.querySelector('h2')?.focus();
}

function renderEquipmentView() {
  const views = {
    inventory: renderInventory, loadouts: renderLoadouts,
    conflicts: renderConflicts, checklist: renderChecklist
  };
  if (equipmentView !== 'agents') views[equipmentView]();
}

function badge(status, text = statusNames[status]) {
  return `<span class="equipment-badge status-${status}">${esc(text)}</span>`;
}

function equipmentLegend() {
  return `<div class="equipment-legend" aria-label="Equipment status legend">
    ${['available', 'occupied', 'hoyolab', 'saved-build', 'last-known', 'ownership-conflict', 'reserved', 'conflict', 'unknown'].map(status => badge(status)).join('')}
  </div>`;
}

function agentName(id) {
  return id ? builds.find(build => String(build.agent_id) === String(id))?.agent ||
    DATA.lookup.agents[id] || resolveAgent(id) || `Agent #${id}` : '';
}

function agentOptions() {
  const agents = new Map(Object.entries(DATA.lookup.agents));
  for (const build of builds) agents.set(String(build.agent_id), build.agent);
  for (const loadout of Object.values(equipment.loadouts)) agents.set(String(loadout.agentId), loadout.build.agent);
  return [...agents].sort((a, b) => a[1].localeCompare(b[1]));
}

function dateText(at) {
  return at ? new Date(at).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}) : 'Date unknown';
}

function kindLabel(disc) {
  return serverName('set', disc.set_id, disc.set);
}

function statsLine(stats, rolls = false) {
  return (stats || []).map(s => `${s.stat} ${s.display}${rolls && s.rolls ? ` (×${s.rolls})` : ''}`).join(' · ');
}

function itemName(disc) {
  return `${kindLabel(disc)} · Slot ${disc.slot} · ${disc.rarity} +${disc.level}`;
}

function discTitle(disc) {
  return `${itemName(disc)} · ${statsLine(disc.main)}${disc.substats.length ? ' · ' + statsLine(disc.substats) : ''}`;
}

function discLabel(disc) {
  return disc.uid ? `UID ${disc.uid}` : `Local ${disc.key.split(':').at(-1).slice(-8)}`;
}

function ownerAgents(owner) {
  return [owner.agentId, owner.lastAgentId, ...(owner.candidates || []).map(claim => claim.agentId)].filter(Boolean);
}

function ownerText(id, owner = Equipment.ownership(equipment, id)) {
  if (owner.status === 'available') return owner.lastAgentId ? `Last on ${agentName(owner.lastAgentId)}` : 'Verified unequipped';
  if (owner.candidates) return owner.candidates.map(claim => agentName(claim.agentId)).join(', ');
  return owner.agentId ? agentName(owner.agentId) : 'Owner unknown';
}

function ownerBadges(id, recipient, conflict = false, references = []) {
  const owner = Equipment.ownership(equipment, id);
  const reserved = Equipment.reservation(equipment, id);
  const item = equipment.discs[id];
  return `<div class="equipment-ownership flex">
    ${badge(owner.status)}
    ${ownerAgents(owner).length ? `<span>${esc(ownerText(id, owner))}</span>` : ''}
    ${reserved ? badge('reserved', 'Reserved for ' + agentName(reserved)) : ''}
    ${recipient && reserved && recipient !== reserved ? badge('conflict', 'Reserved for another agent') : ''}
    ${conflict ? badge('conflict') : ''}
    ${item?.match === 'pending' || equipment.hoyolabMatches[id] ? badge('pending') : ''}
  </div>${references.length ? `<p class="hint equipment-ref">In loadouts for ${esc(references.join(', '))}</p>` : ''}`;
}

function allLoadoutReferences() {
  const references = new Map();
  for (const loadout of Object.values(equipment.loadouts)) {
    for (const id of new Set(Equipment.loadoutReferences(equipment, loadout))) {
      if (!id) continue;
      if (!references.has(id)) references.set(id, new Set());
      references.get(id).add(loadout.agentId);
    }
  }
  return references;
}

function buildDiscOwnership(disc, agentId) {
  const id = Equipment.reference(equipment, disc);
  const otherAgents = id ? [...(allLoadoutReferences().get(id) || [])].filter(other => other !== +agentId).map(agentName) : [];
  return ownerBadges(id, +agentId, false, otherAgents);
}

function borrowingOption() {
  return `<label class="borrowing-option"><input type="checkbox" data-include-saved-borrowing
    ${equipment.includeSavedBorrowing ? 'checked' : ''}> Include saved-build discs in borrowing suggestions</label>`;
}

function updateBorrowingOption(input) {
  equipment.includeSavedBorrowing = input.checked;
  store();
  if (equipmentView === 'inventory') {
    inventoryFilters.page = 0;
    renderInventoryResults();
  } else {
    render();
    $('editor').querySelector('[data-include-saved-borrowing]')?.focus({preventScroll:true});
  }
}

function inventoryPicker(build, slot) {
  const discs = Object.values(equipment.discs).filter(disc => disc.slot === slot);
  const suggested = new Set(Equipment.borrowingCandidates(equipment, slot).map(disc => disc.key));
  const currentDisc = build.discs.find(disc => disc.slot === slot);
  const owners = new Map(discs.map(disc => [disc.key, Equipment.ownership(equipment, disc.key)]));
  const options = discs.sort((a, b) => kindLabel(a).localeCompare(kindLabel(b)) || b.level - a.level)
    .map(disc => {
      const owner = owners.get(disc.key);
      const reservation = Equipment.reservation(equipment, disc.key);
      const source = ['hoyolab', 'saved-build', 'ownership-conflict'].includes(owner.status) ? ' · ' + statusNames[owner.status] : '';
      return [disc.key, `${discTitle(disc)} · ${ownerText(disc.key, owner)}${source}${reservation ?
        ' · Reserved for ' + agentName(reservation) : ''} · ${discLabel(disc)}`];
    });
  function group(name, entries) {
    return entries.length ? `<optgroup label="${name}">${selectOptions(entries, '')}</optgroup>` : '';
  }
  return `<div class="inventory-picker">
    <label>Inventory disc for slot ${slot}<select data-inventory-slot="${slot}">
      <option value="">${currentDisc ? 'Keep build disc' : 'Choose an inventory disc'}</option>
      ${group('Available to borrow', options.filter(([id]) => suggested.has(id) && owners.get(id).status === 'available'))}
      ${group('Saved-build suggestions · verify before borrowing',
        options.filter(([id]) => suggested.has(id) && owners.get(id).status === 'saved-build'))}
      ${group('Other inventory discs', options.filter(([id]) => !suggested.has(id)))}
    </select></label>
    ${currentDisc ? `<button type="button" class="btn alt small" data-empty-slot="${slot}">Empty slot</button>` : ''}
  </div>`;
}

function applyInventoryDisc(input) {
  const b = current();
  const item = equipment.discs[input.value];
  if (!b || !item || item.slot !== Number(input.dataset.inventorySlot)) return;
  if (Equipment.reference(equipment, b.discs.find(disc => disc.slot === item.slot)) === item.key &&
      Equipment.fingerprint(item) === Equipment.fingerprint(b.discs.find(disc => disc.slot === item.slot))) return;
  const {key, uid, set, set_id, slot, rarity, level, main, substats, locked, trash, maxLevel} = item;
  const disc = structuredClone({inventoryRef: key, uid, set, set_id, slot, rarity, level, main, substats, locked, trash, maxLevel});
  b.discs = [...b.discs.filter(old => old.slot !== slot), disc];
  editedBuild(b);
  refreshDerived(b);
  store();
  render();
  const reserved = Equipment.reservation(equipment, key);
  const owner = Equipment.ownership(equipment, key);
  if (reserved && reserved !== Number(b.agent_id)) notify(`Slot ${slot} uses a disc reserved for ${agentName(reserved)}.`);
  else if (['saved-build', 'ownership-conflict'].includes(owner.status)) notify(`Slot ${slot} · Verify this disc’s owner in game before borrowing.`);
}

function heading(title, detail = '', actions = '') {
  return `<div class="equipment-heading"><div><h2 tabindex="-1">${title}</h2>
    ${detail ? `<p class="hint">${detail}</p>` : ''}</div>${actions}</div>`;
}

function selectField(label, id, values, value) {
  return `<label><span id="${id}Label">${label}</span><select id="${id}" aria-labelledby="${id}Label">${selectOptions(values, value)}</select></label>`;
}

const inventoryPageSize = 36;
function renderInventory() {
  const discs = Object.values(equipment.discs);
  const sets = [...new Set(discs.map(kindLabel))].sort();
  const owners = [...new Set(discs.flatMap(disc => ownerAgents(Equipment.ownership(equipment, disc.key))))]
    .map(id => [id, agentName(id)]).sort((a, b) => a[1].localeCompare(b[1]));
  const stats = [...new Set(discs.flatMap(disc => [...disc.main, ...disc.substats].map(s => s.stat)))].sort();
  const f = inventoryFilters;
  equipmentRoot.innerHTML = heading('Drive Disc Inventory',
    equipment.showcaseAt ? `Latest Enka showcase · ${esc(dateText(equipment.showcaseAt))}` : '',
    '<button type="button" class="btn" data-eq-action="pick-scan">Import scanner JSON</button>') +
    equipmentLegend() + `<div class="panel equipment-filters">
      <label>Search discs<input id="inventoryQuery" type="search" value="${esc(f.query)}" placeholder="Set, stat, owner or UID"></label>
      ${selectField('Set','inventorySet',[['','All sets'],...sets.map(set => [set, set])],f.set)}
      ${selectField('Slot','inventorySlot',[['','All slots'],...Equipment.slots.map(slot => [slot, slot])],f.slot)}
      <label>Minimum level<input id="inventoryMin" type="number" min="0" max="15" value="${esc(f.min)}"></label>
      <label>Maximum level<input id="inventoryMax" type="number" min="0" max="15" value="${esc(f.max)}"></label>
      ${selectField('Stat','inventoryStat',[['','Any stat'],...stats.map(stat => [stat, stat])],f.stat)}
      ${selectField('Owner','inventoryOwner',[['','All agents'],...owners],f.owner)}
      ${selectField('Status','inventoryStatus',[['','All discs'], ['borrowable','Borrowing candidates'],
        ...Object.entries(statusNames).filter(([key])=>key!=='reported')],f.status)}
      ${selectField('Sort by','inventorySort', [['level-desc','Level ↓'],['level-asc','Level ↑'],['set','Set'],['slot','Slot'],
        ['stat','Selected stat value ↓'],['owner','Owner'],['status','Status'],['updated','Recently updated']], f.sort)}
      <button class="btn alt small" type="button" data-eq-action="clear-inventory">Clear filters</button>
      ${borrowingOption()}
    </div><div id="inventoryResults"></div>`;
  renderInventoryResults();
}

function renderInventoryResults() {
  const f = inventoryFilters;
  const discs = Object.values(equipment.discs);
  const index = Equipment.indexByStats(discs);
  const {discs: selectedDiscs} = Equipment.findConflicts(equipment, selectedLoadouts());
  const references = allLoadoutReferences();
  const query = f.query.trim().toLowerCase();
  const owners = new Map(discs.map(disc => [disc.key, Equipment.ownership(equipment, disc.key)]));
  const statValue = disc => {
    const stats = [...disc.main, ...disc.substats];
    return f.stat ? stats.find(stat => stat.stat === f.stat)?.value ?? -Infinity : disc.main[0]?.value ?? -Infinity;
  };
  const isPending = disc => disc.match === 'pending' || equipment.hoyolabMatches[disc.key] ||
    (disc.match !== 'separate' && Equipment.matchingChoices(equipment, disc.key, index).length > 0);
  const statusMatch = disc => {
    if (!f.status) return true;
    if (f.status === 'reserved') return Boolean(Equipment.reservation(equipment, disc.key));
    if (f.status === 'conflict') return (selectedDiscs.get(disc.key)?.length || 0) > 1;
    if (f.status === 'pending') return isPending(disc);
    if (f.status === 'borrowable') return Equipment.canBorrow(equipment, disc, owners.get(disc.key));
    return owners.get(disc.key).status === f.status;
  };
  const filtered = discs.filter(disc => {
    const owner = owners.get(disc.key);
    return (!f.set || kindLabel(disc) === f.set) &&
      (!f.slot || String(disc.slot) === f.slot) &&
      (f.min === '' || disc.level >= Number(f.min)) && (f.max === '' || disc.level <= Number(f.max)) &&
      (!f.stat || statValue(disc) !== -Infinity) &&
      (!f.owner || ownerAgents(owner).some(id => String(id) === f.owner)) &&
      statusMatch(disc) &&
      (!query || `${discTitle(disc)} ${ownerText(disc.key, owner)} ${discLabel(disc)}`.toLowerCase().includes(query));
  });
  const sorts = {
    'level-desc': (a,b) => b.level - a.level,
    'level-asc': (a,b) => a.level - b.level,
    set: (a,b) => kindLabel(a).localeCompare(kindLabel(b)),
    slot: (a,b) => a.slot - b.slot,
    stat: (a,b) => statValue(b) - statValue(a),
    owner: (a,b) => ownerText(a.key, owners.get(a.key)).localeCompare(ownerText(b.key, owners.get(b.key))),
    status: (a,b) => owners.get(a.key).status.localeCompare(owners.get(b.key).status),
    updated: (a,b) => (b.updatedAt || 0) - (a.updatedAt || 0)
  };
  filtered.sort((a,b) => sorts[f.sort](a,b) || kindLabel(a).localeCompare(kindLabel(b)) || a.slot - b.slot);
  const pageCount = Math.max(1, Math.ceil(filtered.length / inventoryPageSize));
  f.page = Math.min(f.page, pageCount - 1);
  const from = f.page * inventoryPageSize;
  const agentChoices = agentOptions();
  const pagination = pageCount > 1 ? `<div class="equipment-pagination flex">
    <button type="button" class="btn alt small" data-eq-action="inventory-prev" ${f.page === 0 ? 'disabled' : ''}>Previous</button>
    <span>Page ${f.page + 1} of ${pageCount}</span>
    <button type="button" class="btn alt small" data-eq-action="inventory-next" ${f.page + 1 === pageCount ? 'disabled' : ''}>Next</button>
  </div>` : '';
  $('inventoryResults').innerHTML = `<div class="equipment-list-heading">
    <p class="hint" role="status">${filtered.length ? `${from + 1}–${Math.min(from + inventoryPageSize, filtered.length)} of ${filtered.length}` : '0'} discs</p>${pagination}</div>` +
    (filtered.length ? `<div class="equipment-grid">${filtered.slice(from, from + inventoryPageSize).map(disc =>
      inventoryCard(disc, agentChoices, references.get(disc.key), index, (selectedDiscs.get(disc.key)?.length || 0) > 1)).join('')}</div>`
      : `<div class="empty">${discs.length ? 'No discs match these filters.' : 'Import HoYoLAB or scanner JSON, or refresh Enka to add discs.'}</div>`);
}

function inventoryCard(disc, agentChoices, references, index, conflict) {
  const id = disc.key;
  const review = equipment.hoyolabMatches[id];
  const choices = Equipment.matchingChoices(equipment, id, index);
  const identical = index.get(Equipment.fingerprint(disc))?.length > 1;
  const owner = Equipment.ownership(equipment, id);
  const status = owner.status === 'available' ? 'Clear unequipped verification' : 'Verify unequipped in game';
  const flags = [disc.locked === true ? 'Locked' : disc.locked === false ? 'Unlocked' : 'Lock unknown',
    disc.trash === true ? 'Marked trash' : disc.trash === false ? 'Unmarked' : 'Trash status unknown'];
  return `<article class="disc equipment-card">
    <h3>${esc(kindLabel(disc))}</h3><p class="hint">Slot ${esc(disc.slot)} · ${esc(disc.rarity)} · +${esc(disc.level)} · ${esc(discLabel(disc))}</p>
    ${ownerBadges(id, null, conflict, [...(references || [])].map(agentName))}
    ${owner.status === 'hoyolab' ? `<p class="hint">Observed ${esc(dateText(owner.at))}</p>` : ''}
    ${owner.status === 'saved-build' ? `<p class="hint">${owner.savedAt ?
      'Build saved ' + esc(dateText(owner.savedAt)) : 'Build capture date unavailable'}</p>` : ''}
    ${owner.lastConfirmedAt ? `<p class="hint">Last confirmed on ${esc(agentName(owner.lastAgentId))} · ${esc(dateText(owner.lastConfirmedAt))}</p>` : ''}
    ${owner.transferredAt ? `<p class="hint">Transfer from ${esc(agentName(owner.previousAgentId))} observed ${esc(dateText(owner.transferredAt))}</p>` : ''}
    <p class="mainstat">${esc(statsLine(disc.main))}</p>
    ${disc.substats.length ? `<ul class="equipment-stats">${disc.substats.map(stat => `<li>${esc(stat.stat)} <strong>${esc(stat.display)}</strong>${stat.rolls ? ` <small>×${esc(stat.rolls)}</small>` : ''}</li>`).join('')}</ul>` : ''}
    <p class="hint">${flags.join(' · ')}${identical ? ' · Identical stats in inventory' : ''}</p>
    <p class="hint">${esc(disc.source)} · Inventory updated ${esc(dateText(disc.updatedAt))}${disc.scannedAt ?
      ` · Scan #${esc(disc.scanNumber)}` : ''}</p>
    <label>Reservation<select data-reserve-disc="${esc(id)}" aria-label="${esc('Reservation for '+discLabel(disc))}">
      ${selectOptions([['','Not reserved'],...agentChoices],Equipment.reservation(equipment,id) || '')}
    </select></label>
    ${review ? '' : `<button type="button" class="btn alt small" data-eq-action="verify" data-id="${esc(id)}">${status}</button>`}
    ${(choices.length || review || disc.match === 'pending') ? `<details class="equipment-reconcile"><summary>Review identical stats</summary>
      ${review ? `<p class="hint">HoYoLAB observed this disc on ${esc(agentName(review.agentId))} · ${esc(dateText(review.at))}.</p>` : ''}
      <label>Match this observation to<select data-match-target>
        ${selectOptions([['','Keep as a separate disc'],...choices.map(item =>
          [item.key, `${discLabel(item)} · ${ownerText(item.key)}${item.scanNumber ? ' · Scan #' + item.scanNumber : ''}`])],'')}
      </select></label>
      <button type="button" class="btn alt small" data-eq-action="reconcile" data-id="${esc(id)}">Apply match decision</button></details>` : ''}
  </article>`;
}

const scannerFile = document.createElement('input');
scannerFile.type = 'file';
scannerFile.accept = '.json,application/json';
scannerFile.hidden = true;
equipmentRoot.after(scannerFile);
scannerFile.addEventListener('change', async () => {
  const file = scannerFile.files[0];
  if (!file) return;
  const uid = activeUid;
  try {
    const text = await file.text();
    const {rows, invalid} = ScannerImport.read(JSON.parse(text.replace(/^\uFEFF/,'')), DATA.lookup, SUB_VALUES, refs);
    const normalized = JSON.stringify(rows.map(row =>
      [row.scanNumber, Equipment.fingerprint(row), row.locked, row.trash]).sort());
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
    const batch = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
    if (uid !== activeUid || !$('welcome').hidden) return;
    const result = Equipment.importScan(equipment, rows, batch, Date.now());
    if (result.duplicate) return notify('This scanner export is already in your inventory.');
    store();
    renderEquipmentView();
    notify(`Scanner import added ${result.added} discs, matched ${result.matched}, and flagged ${result.ambiguous} for review.` +
      (invalid.length ? ` Skipped invalid rows ${invalid.slice(0, 8).join(', ')}${invalid.length > 8 ? ' and others' : ''}.` : ''));
  } catch (error) {
    if (uid === activeUid && $('welcome').hidden) notify('Scanner import failed. ' + error.message);
  } finally {
    scannerFile.value = '';
  }
});

function summarizeLoadout(build) {
  refreshDerived(build);
  const stats = build.observedStats?.length ? build.observedStats.map(s => [s.stat, s.value]) : calculate(build)?.stats || null;
  const bonuses = [];
  for (const [id, count] of Object.entries(build.set_ids)) {
    const name = serverName('set', id, DATA.lookup.discs[id] || id);
    if (count >= 2) bonuses.push({name, pieces: 2, properties: Object.entries(refs?.equipments?.Suits?.[id]?.SetBonusProps || {})});
    if (count >= 4) bonuses.push({name, pieces: 4, properties: []});
  }
  return {stats, bonuses};
}

function backfillLoadoutStats() {
  let changed = false;
  for (const loadout of Object.values(equipment.loadouts)) {
    if (loadout.stats) continue;
    const summary = summarizeLoadout(structuredClone(loadout.build));
    if (!summary.stats) continue;
    Object.assign(loadout, summary);
    changed = true;
  }
  if (changed) store();
}

function retargetLoadouts(removed) {
  if (!removed.size) return;
  loadoutId = removed.get(loadoutId) || loadoutId;
  compareId = removed.get(compareId) || compareId;
  if (editingLoadout) editingLoadout.id = removed.get(editingLoadout.id) || editingLoadout.id;
  if (dialogContext?.id) dialogContext.id = removed.get(dialogContext.id) || dialogContext.id;
  const keys = new Map([...removed].map(([from, to]) => ['loadout:' + from, 'loadout:' + to]));
  teamSelections = [...new Map(teamSelections.map(row => {
    const key = keys.get(row.key) || row.key;
    return [JSON.stringify([key, row.team]), {...row, key}];
  })).values()];
}

function cleanSavedLoadouts() {
  const {changed, removed} = Equipment.deduplicateLoadouts(equipment);
  retargetLoadouts(removed);
  return changed;
}

const loadoutDialog = document.createElement('dialog');
loadoutDialog.className = 'loadout-dialog';
loadoutDialog.innerHTML = `<form id="loadoutForm">
  <h2 id="loadoutDialogTitle">Save loadout</h2>
  <label>Loadout name<input name="loadoutName" maxlength="100" required></label>
  <label>Notes <span class="hint">(optional)</span><textarea name="notes" rows="4" maxlength="2000"></textarea></label>
  <div class="flex"><button class="btn" type="submit">Save loadout</button>
    <button class="btn alt" type="button" id="cancelLoadout">Cancel</button></div>
  </form>`;
loadoutDialog.setAttribute('aria-labelledby','loadoutDialogTitle');
document.body.append(loadoutDialog);
$('cancelLoadout').onclick = () => loadoutDialog.close();
let dialogContext;
function openLoadoutDialog(mode, loadout, build) {
  const defaultName = build ? Equipment.defaultLoadoutName(build) : loadout.name;
  dialogContext = {mode, id: loadout?.id, buildId: build?.build_id, uid: activeUid, defaultName};
  $('loadoutDialogTitle').textContent = mode === 'details' ? 'Edit loadout details' : 'Save loadout';
  const fields = $('loadoutForm').elements;
  fields.loadoutName.value = defaultName;
  fields.notes.value = loadout?.notes || '';
  loadoutDialog.showModal();
  fields.loadoutName.focus();
}

$('loadoutForm').addEventListener('submit', event => {
  event.preventDefault();
  const {mode, id, buildId, uid, defaultName} = dialogContext;
  if (uid !== activeUid) return loadoutDialog.close();
  const fields = event.currentTarget.elements;
  const name = fields.loadoutName.value.trim();
  const notes = fields.notes.value.trim();
  if (!name) {
    fields.loadoutName.setCustomValidity('Enter a loadout name.');
    fields.loadoutName.reportValidity();
    return;
  }
  const at = Date.now();
  let savedName = name;
  if (mode === 'details') {
    const loadout = equipment.loadouts[id];
    Object.assign(loadout, {name, notes, autoName: loadout.autoName && name === defaultName, modifiedAt: at});
  } else {
    const build = builds.find(b => b.build_id === buildId);
    if (!build) return loadoutDialog.close();
    const saved = Equipment.saveLoadout(equipment, build, {name, notes, autoName: name === defaultName}, summarizeLoadout, at);
    savedName = saved.name;
    loadoutId = saved.id;
    loadoutAgent = String(saved.agentId);
  }
  store();
  loadoutDialog.close();
  render();
  renderEquipmentView();
  notify(`Saved loadout “${savedName}”.`);
});
$('loadoutForm').elements.loadoutName.addEventListener('input', event => event.target.setCustomValidity(''));

function renderBuildLoadoutActions(build) {
  $('saveLoadoutBtn').disabled = !build;
  $('openLoadoutsBtn').disabled = !build;
  const updating = editingLoadout?.buildId === build?.build_id ? equipment.loadouts[editingLoadout?.id] : null;
  $('updateLoadoutBtn').hidden = !updating;
  if (updating) $('updateLoadoutBtn').textContent = `Update ${updating.name}`;
}
$('saveLoadoutBtn').onclick = () => { const build = current(); if (build) openLoadoutDialog('create', null, build); };
$('openLoadoutsBtn').onclick = () => {
  loadoutAgent = String(current()?.agent_id || '');
  showEquipmentView('loadouts');
};
$('updateLoadoutBtn').onclick = () => {
  const build = current(), loadout = equipment.loadouts[editingLoadout?.id];
  if (!build || build.build_id !== editingLoadout.buildId || !loadout) return;
  const saved = Equipment.saveLoadout(equipment, build, loadout, summarizeLoadout, Date.now(), loadout.id);
  if (saved.id !== loadout.id) retargetLoadouts(new Map([[loadout.id,saved.id]]));
  editingLoadout = null;
  store();
  render();
  notify(`Updated loadout “${saved.name}”.`);
};

function openLoadoutInEditor(loadout, update) {
  const draft = structuredClone(loadout.build);
  editedBuild(draft);
  draft.build_id = Equipment.newId();
  draft.snapshot = `${update ? 'Editing loadout' : 'Restored loadout'} · ${loadout.name}`;
  for (const disc of draft.discs) disc.inventoryRef = Equipment.resolve(equipment, loadout.discRefs[disc.slot - 1]);
  builds.push(draft);
  editingLoadout = update ? {buildId: draft.build_id, id: loadout.id} : null;
  store();
  openAgentBuild(draft.agent, draft.build_id, true);
}

function sortedLoadouts() {
  return Object.values(equipment.loadouts).sort((a,b) => Number(b.preferred)-Number(a.preferred) || b.modifiedAt-a.modifiedAt);
}

function loadoutButton(action, label, id, kind = 'alt small') {
  return `<button type="button" class="btn ${kind}" data-eq-action="${action}" data-id="${esc(id)}">${label}</button>`;
}

function renderLoadouts() {
  const all = sortedLoadouts();
  const choices = agentOptions().filter(([id]) => all.some(loadout => String(loadout.agentId) === id));
  const filtered = all.filter(loadout => !loadoutAgent || String(loadout.agentId) === loadoutAgent)
    .sort((a, b) => a.build.agent.localeCompare(b.build.agent));
  const selected = filtered.find(loadout => loadout.id === loadoutId) || filtered[0];
  if (selected) loadoutId = selected.id;
  if (compareId === loadoutId) compareId = '';
  const bulkAction = builds.length ? loadoutButton('save-all-loadouts', 'Save all builds as loadouts', '', '') : '';
  equipmentRoot.innerHTML = heading('Saved Loadouts', '', bulkAction) +
    selectField('Agent','loadoutAgent',[['','All agents'],...choices],loadoutAgent) +
    (filtered.length ? `<div class="loadout-layout"><div class="loadout-list" aria-label="Loadouts">
      ${filtered.map(loadout => `<button type="button" class="btn alt loadout-entry" data-eq-action="preview-loadout"
        data-id="${esc(loadout.id)}" aria-pressed="${loadout.id === loadoutId}">
        <strong>${esc(loadout.name)}</strong><span>${esc(loadout.build.agent)}${loadout.preferred ? ' · Preferred' : ''}</span></button>`).join('')}</div>
      <section class="panel loadout-preview">${loadoutPreview(selected, all)}</section></div>`
      : '<div class="empty">Save all builds at once or open an agent build to save it individually.</div>');
}

function saveAllBuildsAsLoadouts() {
  const choices = Equipment.buildEntries(equipment, builds).map(entry => entry.build);
  const created = Equipment.saveMissingLoadouts(equipment, choices, summarizeLoadout, Date.now());
  if (!created.length) {
    notify('All builds for this UID are already saved as loadouts.');
    return;
  }
  const persisted = store();
  render();
  renderLoadouts();
  equipmentRoot.querySelector('[data-eq-action="save-all-loadouts"]')?.focus({preventScroll: true});
  const agents = new Set(created.map(loadout => loadout.agentId)).size;
  const skipped = choices.length - created.length;
  const count = `${created.length} loadout${created.length === 1 ? '' : 's'} for ${agents} agent${agents === 1 ? '' : 's'}`;
  notify((persisted ? 'Saved ' : 'Created ') + count + '.' +
    (skipped ? ` ${skipped} already saved.` : '') +
    (persisted ? '' : ' Export a JSON backup to keep your changes.'));
}

function engineText(engine) {
  return engine ? `${serverName('weapon', engine.id, engine.name)} · Lv. ${engine.level} · S${engine.refinement}` : 'None';
}

function loadoutPreview(loadout, all) {
  const {id, name, build, createdAt, modifiedAt, notes, bonuses, stats} = loadout;
  const slotList = Equipment.slots.map(slot => {
    const disc = build.discs.find(d => d.slot === slot);
    if (!disc) return `<tr><th scope="row">${slot}</th><td>Empty</td><td>—</td></tr>`;
    const itemId = Equipment.resolve(equipment, loadout.discRefs[slot - 1]);
    const live = equipment.discs[itemId];
    const newer = live && Equipment.fingerprint(live) !== Equipment.fingerprint(disc);
    return `<tr><th scope="row">${slot}</th><td><strong>${esc(itemName(disc))}</strong>
      <small>${esc(statsLine([...disc.main,...disc.substats],true))}</small>
      ${newer ? '<small>Inventory stats have changed since this snapshot.</small>' : ''}</td>
      <td>${ownerBadges(itemId, loadout.agentId)}</td></tr>`;
  }).join('');
  const other = equipment.loadouts[compareId];
  return `<div class="equipment-list-heading"><div><h3>${esc(name)}</h3><p class="hint">${esc(build.agent)} · Created ${esc(dateText(createdAt))} · Updated ${esc(dateText(modifiedAt))}</p></div>
    ${loadout.preferred ? badge('reserved', 'Preferred loadout') : ''}</div>
    ${loadout.alternateNames?.length ? `<p class="hint">Also named ${esc(loadout.alternateNames.join(', '))}</p>` : ''}
    ${notes ? `<p class="loadout-notes">${esc(notes)}</p>` : ''}
    <div class="flex loadout-actions">
      ${loadoutButton('editor-restore','Restore in build editor',id,'small')}
      ${loadoutButton('editor-update','Edit equipment',id)}
      ${loadoutButton('edit-details','Rename or edit notes',id)}
      ${loadoutButton('prefer-loadout',loadout.preferred ? 'Clear preferred' : 'Make preferred',id)}
      ${loadoutButton('create-plan','Create swap checklist',id)}
      ${loadoutButton('delete-loadout','Delete',id,'danger small')}
    </div>
    <p><strong>W-Engine</strong> · ${esc(engineText(build.weapon))}</p>
    <h4>Active set bonuses</h4><div class="flex">
      ${bonuses.map(bonus => `<span class="badge">${esc(bonus.pieces + 'pc ' + bonus.name +
        (bonus.properties.length ? ' · '+bonus.properties.map(([id,value])=> label(id)+' +'+fmt(id,value)).join(', ') : ''))}</span>`).join('') || 'None'}</div>
    <h4>Saved character stats</h4>
    ${stats ? `<dl class="loadout-stats">${stats.map(([name,value])=>`<div><dt>${esc(name)}</dt><dd>${esc(statFormat(name,value))}</dd></div>`).join('')}</dl>`
      : '<p class="hint">Full totals require Enka reference data for this agent.</p>'}
    <h4>Drive Disc snapshot</h4>
    <div class="equipment-table"><table><thead><tr><th scope="col">Slot</th><th scope="col">Saved disc</th><th scope="col">Ownership</th></tr></thead><tbody>${slotList}</tbody></table></div>
    ${selectField('Compare with','compareLoadout',[['','Choose another loadout'],...all.filter(other=>other.id!==id).map(other=>[other.id,other.build.agent+' · '+other.name])],compareId)}
    ${other ? compareLoadouts(loadout,other) : ''}`;
}

function compareLoadouts(a, b) {
  const leftStats = new Map(a.stats || []);
  const rightStats = new Map(b.stats || []);
  const names = new Set([...leftStats.keys(),...rightStats.keys()]);
  const rows = [
    ['W-Engine', engineText(a.build.weapon), engineText(b.build.weapon)],
    ['Bonuses', ...[a,b].map(loadout=>loadout.bonuses.map(bonus=>bonus.pieces+'pc '+bonus.name).join(' · ')||'None')],
    ...[...names].map(name=>[name,...[leftStats,rightStats].map(stats=>stats.has(name)?statFormat(name,stats.get(name)):'—')]),
    ...Equipment.slots.map(slot=>[`Slot ${slot}`,...[a,b].map(loadout=>{
      const disc=loadout.build.discs.find(d=>d.slot===slot);
      return disc?discTitle(disc):'Empty';
    })])
  ];
  return `<div class="equipment-table"><table><thead><tr><th scope="col">Equipment or stat</th>
    <th scope="col">${esc(a.name)}</th><th scope="col">${esc(b.name)}</th></tr></thead><tbody>${rows.map(([name,left,right])=>
    `<tr><th scope="row">${esc(name)}</th><td>${esc(left)}</td><td class="${right!==left?'comparison-change':''}">${esc(right)}</td></tr>`).join('')}</tbody></table></div>`;
}

function conflictChoices() {
  const saved = sortedLoadouts().map(loadout => ({
    key: 'loadout:' + loadout.id, agentId: loadout.agentId, name: loadout.name,
    discRefs: loadout.discRefs, weapon: loadout.build.weapon
  }));
  const agents = new Set([...Object.keys(equipment.layouts), ...Object.keys(equipment.savedLayouts), ...Object.keys(equipment.hoyolabLayouts)]);
  const currentBuilds = [...agents].flatMap(id => {
    const layout = Equipment.equipmentLayout(equipment, id);
    if (!layout) return [];
    const inferred = layout.status === 'saved-build';
    const name = layout.status === 'hoyolab' ? 'Latest HoYoLAB build' :
      inferred ? 'Latest Enka saved build' : layout.status === 'occupied' ? 'Current showcase' : 'Last showcased build';
    return [{
      key: (inferred ? 'saved-build:' : 'showcase:') + id, agentId: Number(id),
      name, discRefs: layout.slots, sourceStatus: layout.status,
      weapon: Object.hasOwn(layout,'weapon') ? layout.weapon : builds.find(b => b.origin === 'showcase' && String(b.agent_id) === id)?.weapon
    }];
  });
  return [...saved, ...currentBuilds].sort((a, b) => agentName(a.agentId).localeCompare(agentName(b.agentId)));
}

function selectedLoadouts() {
  const choices = new Map(conflictChoices().map(entry => [entry.key, entry]));
  return teamSelections.filter(row => choices.has(row.key)).map(row => ({...choices.get(row.key), team: row.team}));
}

function renderConflicts() {
  const choices = conflictChoices();
  const selected = selectedLoadouts();
  const findChoice = id => choices.find(choice => choice.key === id);
  const choiceOptions = choices.map(choice => [choice.key, `${agentName(choice.agentId)} · ${choice.name}`]);
  equipmentRoot.innerHTML = heading('Equipment Conflicts', 'Check which builds and loadouts can be equipped together.') +
    equipmentLegend() + (choices.length ? `<form id="teamSelectionForm" class="panel team-selection">
      ${selectField('Agent and build','teamLoadout',[['','Choose an agent build'],...choiceOptions],'')}
      ${selectField('Group','teamNumber',[['','Agents'],[1,'Team 1'],[2,'Team 2'],[3,'Team 3']],'')}
      <button class="btn" type="submit">Add to selection</button></form>` :
      '<div class="empty">Save a loadout or refresh Enka to add an agent build to the conflict check.</div>') +
    (selected.length ? `<ul class="team-list">${teamSelections.map((row,index) => {
      const choice = findChoice(row.key);
      if (!choice) return '';
      return `<li>${row.team ? `<span class="badge">Team ${row.team}</span> ` : ''}
        <strong>${esc(agentName(choice.agentId))}</strong> · ${esc(choice.name)}
        ${loadoutButton('remove-selection','Remove',index)}</li>`;
    }).join('')}</ul>${conflictReport(selected)}` : '');
}

function conflictReport(selected) {
  const {discs, agents, engines} = Equipment.findConflicts(equipment, selected);
  const owners = new Map([...discs.keys()].map(id => [id, Equipment.ownership(equipment, id)]));
  const conflictedDiscs = [...discs].filter(([id,uses]) => uses.length > 1 || owners.get(id).status === 'ownership-conflict');
  const duplicateAgents = [...agents].filter(([,uses]) => uses.length > 1);
  const duplicateEngines = [...engines].filter(([,uses]) => uses.length > 1);
  const count = conflictedDiscs.length + duplicateAgents.length + duplicateEngines.length;
  const statIndex = Equipment.indexByStats(Object.values(equipment.discs));
  let warningCount = 0;
  const rows = [...discs].map(([id, uses]) => {
    const item = equipment.discs[id];
    const user = uses[0].agentId;
    const owner = owners.get(id);
    const reserved = Equipment.reservation(equipment, id);
    const ambiguous = item?.match === 'pending' ||
      Equipment.matchingChoices(equipment,id,statIndex).some(candidate=>discs.has(candidate.key));
    const warnings = [];
    if (reserved && uses.some(use=>use.agentId!==reserved)) warnings.push('Reservation needs review');
    if (owner.agentId && uses.some(use=>use.agentId!==owner.agentId)) {
      warnings.push((['occupied', 'hoyolab'].includes(owner.status) ? 'Borrow from ' : 'Check ') + agentName(owner.agentId));
    }
    if (!item || ['unknown','last-known','saved-build','ownership-conflict'].includes(owner.status)) warnings.push('Verify equipment in game');
    if (ambiguous) warnings.push('Review identical stats');
    warningCount += warnings.length;
    return `<tr><th scope="row">${item ? esc(itemName(item)) : 'Missing disc reference'}
      ${item ? `<small>${esc(discLabel(item))}</small>` : ''}</th>
      <td>${uses.map(use=>`<div>${esc(agentName(use.agentId)+' · '+use.name)}${use.team?' · Team '+use.team:''}</div>`).join('')}</td>
      <td>${ownerBadges(id,user,uses.length>1)}${warnings.map(warning=>`<small>${esc(warning)}</small>`).join('')}</td></tr>`;
  });
  return `<section class="panel">
    <h3>${count ? `${count} conflict${count===1?'':'s'}` : selected.length<2?'One build selected':'No shared equipment conflicts'} </h3>
    ${duplicateAgents.map(([id])=>`<p>${badge('conflict')} ${esc(agentName(id))} is selected more than once.</p>`).join('')}
    ${duplicateEngines.map(([,uses])=>`<p>${badge('conflict')} ${esc(engineText(uses[0].weapon))} is shared by ${esc(uses.map(use=>agentName(use.agentId)).join(', '))}.</p>`).join('')}
    ${selected.some(use=>use.sourceStatus === 'last-known' || use.sourceStatus === 'saved-build') ?
      '<p class="hint">Verify equipment for selections based on saved builds or past showcases.</p>' : ''}
    ${!count && warningCount ? '<p class="hint">Check the reservations, borrowing and ownership details below before equipping.</p>' : ''}
    ${rows.length ? `<div class="equipment-table"><table><thead><tr><th scope="col">Disc</th><th scope="col">Selected builds</th><th scope="col">Ownership and conflicts</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>` : '<p class="hint">These builds have no tracked Drive Discs.</p>'}
    </section>`;
}

function renderChecklist() {
  const loadouts = sortedLoadouts();
  const plans = Object.values(equipment.plans).sort((a,b)=>b.at-a.at);
  const plan = equipment.plans[planId] || plans[0];
  if(plan)planId=plan.id;
  const choices = loadouts.map(loadout=>[loadout.id,agentName(loadout.agentId)+' · '+loadout.name]);
  equipmentRoot.innerHTML = heading('Swap Checklist','Plan manual in-game transfers and track the return trip.') +
    (loadouts.length ? `<form id="planForm" class="panel team-selection">
      ${selectField('Saved loadout','planLoadout',[['','Choose a loadout'],...choices],'')}
      <button class="btn" type="submit">Create checklist</button></form>` : '') +
    (plan ? `<div class="equipment-plan-picker">${selectField('Saved checklist','savedPlan',plans.map(item=>[
      item.id,agentName(item.agentId)+' · '+item.loadoutName+' · '+dateText(item.at)
    ]),plan.id)}</div>${checklist(plan)}` : '<div class="empty">Choose a saved loadout to generate swap and restore steps.</div>');
}

function stepIsConfirmed(id, agentId, after) {
  const owner = Equipment.ownership(equipment, id);
  return ['occupied', 'hoyolab'].includes(owner.status) && owner.agentId === agentId && owner.at > after;
}

function originalEquipment(plan) {
  if (!plan.originals || Object.keys(plan.completed).length) return '';
  const discs = Object.values(equipment.discs);
  return `<details class="equipment-originals"><summary>Record the recipient’s original equipment</summary>
    <div class="equipment-filters">${Equipment.slots.map(slot => {
      const id = 'originalSlot' + slot;
      const entries = discs.filter(disc=>disc.slot===slot).map(disc=>[disc.key,discTitle(disc)+' · '+discLabel(disc)]);
      const original = Equipment.resolve(equipment,plan.originals[slot-1]?.discId);
      return `<label><span id="${id}Label">Original disc in slot ${slot}</span>
        <select id="${id}" aria-labelledby="${id}Label" data-original-slot="${slot}">
          ${selectOptions([['','No recorded disc'],...entries],original || '')}
        </select></label>`;
    }).join('')}</div></details>`;
}

function checklist(plan) {
  const entries = plan[planDirection];
  const restore = planDirection === 'restore';
  const done = entries.filter(step=>plan.completed[step.id]).length;
  const originalStatus = {
    unknown: 'Check the recipient’s original slots in game before borrowing.',
    'last-known': 'The recipient’s equipment comes from a past showcase. Verify original discs in game before borrowing.',
    'saved-build': 'The recipient’s original equipment comes from a saved Enka build. Verify original discs in game before borrowing.'
  }[plan.layoutStatus];
  return `<section class="panel">
    <div class="equipment-list-heading"><div><h3>${esc(agentName(plan.agentId)+' · '+plan.loadoutName)}</h3>
      <p class="hint">${esc(dateText(plan.at))} · ${done} of ${entries.length} marked complete</p></div>
      ${loadoutButton('delete-plan','Delete checklist',plan.id,'danger small')}</div>
    <div class="flex checklist-directions" role="group" aria-label="Checklist direction">
      <button type="button" class="btn alt small" data-eq-action="plan-forward" aria-pressed="${!restore}">Swap to loadout</button>
      <button type="button" class="btn alt small" data-eq-action="plan-restore" aria-pressed="${restore}">Restore original equipment</button></div>
    ${originalStatus ? `<p class="note">${originalStatus}</p>` : ''}
    ${restore ? '' : originalEquipment(plan)}
    ${restore ? '<p class="hint">Follow the return steps for discs you moved during the swap.</p>' :
      '<p class="hint">Clear the recipient’s listed slots before equipping the borrowed discs.</p>'}
    ${entries.length ? `<ol class="checklist-steps">${entries.map(step=>checklistStep(plan,step,restore)).join('')}</ol>`
      : '<div class="empty">No Drive Disc transfers are needed for this direction.</div>'}
  </section>`;
}

function checklistStep(plan, step, restore) {
  const id = Equipment.resolve(equipment, step.discId);
  const disc = step.disc || equipment.discs[id];
  const forward = restore && plan.forward.find(row=>row.id===step.forwardId);
  const owner = Equipment.ownership(equipment,id);
  const forwardReported = forward && (plan.completed[forward.id] ||
    (owner.previousAgentId === forward.to && owner.transferredAt > plan.at));
  const verified = (!restore || forwardReported) && !step.verifyOnly && stepIsConfirmed(id,step.to,plan.at);
  const disputed = step.fromStatus === 'ownership-conflict' || step.destinationStatus === 'ownership-conflict';
  const source = step.from ? agentName(step.from) :
    step.fromStatus==='unknown'||disputed&&!restore ? 'Locate in game' : 'Inventory';
  const destination = step.unknownDestination ? 'Original location · verify in game' :
    step.to ? agentName(step.to) : 'Unequipped inventory';
  const recordedSource = step.fromStatus==='reported' || step.fromStatus==='reported-available';
  const reservingAgent = Equipment.reservation(equipment,id);
  const canRecord = !restore && !step.remove && !step.verifyOnly && !plan.completed[step.id] &&
    (['unknown','last-known','saved-build','ownership-conflict'].includes(step.fromStatus)||recordedSource);
  const suffix = {
    'last-known': ' (last known)',
    'saved-build': ' (saved build · verify in game)',
    reported: ' (reported)',
    'reported-available': ' (reported)'
  };
  return `<li><article class="disc checklist-step">
    <label class="checklist-completion"><input type="checkbox" data-complete-step="${esc(step.id)}" aria-label="${esc((step.verifyOnly ? 'Verify ' : 'Mark complete · ')+(disc ? itemName(disc) : 'Drive Disc'))}" ${plan.completed[step.id]?'checked':''}>
      ${esc(step.verifyOnly?'Verified in game':'Mark complete in game')}</label>
    <h4>${esc(disc?itemName(disc):'Unresolved Drive Disc')}</h4>
    <dl><div><dt>From</dt><dd>${esc(source)}${suffix[step.fromStatus] || ''}</dd></div>
      <div><dt>To</dt><dd>${esc(destination)}${suffix[step.destinationStatus] || ''}</dd></div></dl>
    ${disc ? `<p class="mainstat">${esc(statsLine(disc.main))}</p><p>${esc(statsLine(disc.substats,true)||'No substats')}</p>` : ''}
    <div class="flex">${plan.completed[step.id] ? badge('reported', 'Completed in game · reported') : ''}
      ${verified ? badge(owner.status, 'Transfer confirmed by ' + (owner.status === 'hoyolab' ? 'HoYoLAB' : 'Enka')) : ''}
      ${disputed ? badge('ownership-conflict') : ''}
      ${step.verifyOnly ? badge('last-known','Check if already equipped') : ''}
      ${reservingAgent && step.to && reservingAgent!==step.to ? badge('reserved','Reserved for '+agentName(reservingAgent)) : ''}</div>
    ${step.fromStatus === 'ownership-conflict' && step.candidateAgents?.length ?
      `<p class="hint">Saved builds list ${esc(step.candidateAgents.map(agentName).join(', '))}.</p>` : ''}
    ${canRecord ? `<label>Record original location<select data-step-origin="${esc(step.id)}">
      ${selectOptions([['','Choose after checking in game'],['available','Unequipped inventory'],...agentOptions().filter(([id])=>Number(id)!==plan.agentId)],
          recordedSource?(step.from||'available'):'')}
      </select></label>` : ''}
  </article></li>`;
}

for (const button of document.querySelectorAll('[data-equipment-view]')) {
  button.addEventListener('click',()=>{
    if(button.dataset.equipmentView==='loadouts')loadoutAgent='';
    showEquipmentView(button.dataset.equipmentView);
  });
}

const inventoryFields = {
  inventoryQuery:'query', inventorySet:'set', inventorySlot:'slot', inventoryMin:'min',
  inventoryMax:'max', inventoryStat:'stat', inventoryOwner:'owner', inventoryStatus:'status', inventorySort:'sort'
};
function filterInventory(input) {
  inventoryFilters[inventoryFields[input.id]] = input.value;
  inventoryFilters.page = 0;
  renderInventoryResults();
}
equipmentRoot.addEventListener('input',event=>{
  if (['inventoryQuery','inventoryMin','inventoryMax'].includes(event.target.id)) filterInventory(event.target);
});
equipmentRoot.addEventListener('change',event=>{
  const input = event.target;
  if(input.matches('[data-include-saved-borrowing]'))return updateBorrowingOption(input);
  if(inventoryFields[input.id]) return filterInventory(input);
  if(input.id==='loadoutAgent'){loadoutAgent=input.value;compareId='';return renderLoadouts()}
  if(input.id==='compareLoadout'){compareId=input.value;return renderLoadouts()}
  if(input.id==='savedPlan'){planId=input.value;planDirection='forward';return renderChecklist()}
  if(input.dataset.reserveDisc){
    Equipment.reserve(equipment,input.dataset.reserveDisc,input.value,Date.now());
    store();renderInventoryResults();
  } else if(input.dataset.completeStep){
    const plan=equipment.plans[planId];
    if(input.checked) plan.completed[input.dataset.completeStep]=Date.now();
    else delete plan.completed[input.dataset.completeStep];
    plan.modifiedAt=Date.now();store();renderChecklist();
    equipmentRoot.querySelector(`[data-complete-step="${CSS.escape(input.dataset.completeStep)}"]`)?.focus();
  } else if(input.dataset.stepOrigin){
    const plan=equipment.plans[planId];
    Equipment.recordOrigin(plan,input.dataset.stepOrigin,input.value);
    plan.modifiedAt=Date.now();store();renderChecklist();
  } else if(input.dataset.originalSlot){
    const plan=equipment.plans[planId];
    try {
      Equipment.recordOriginalDisc(equipment,plan,Number(input.dataset.originalSlot),input.value);
      plan.modifiedAt=Date.now();store();renderChecklist();
      const editor=equipmentRoot.querySelector('.equipment-originals');
      editor.open=true;
      $(input.id)?.focus();
    } catch(error) { notify(error.message); }
  }
});

equipmentRoot.addEventListener('submit',event=>{
  event.preventDefault();
  if(event.target.id==='teamSelectionForm'){
    const key=$('teamLoadout').value,team=$('teamNumber').value;
    if(!key)return $('teamLoadout').focus();
    if(teamSelections.some(row=>row.key===key&&row.team===team))return notify('That build is already in this selection.');
    teamSelections.push({key,team});renderConflicts();
  }else if(event.target.id==='planForm'){
    const loadout=equipment.loadouts[$('planLoadout').value];
    if(!loadout)return $('planLoadout').focus();
    beginChecklist(loadout);
  }
});

function beginChecklist(loadout) {
  planId=Equipment.createPlan(equipment,loadout,Date.now()).id;
  planDirection='forward';store();showEquipmentView('checklist');
}

const equipmentActions = {
  'pick-scan': () => scannerFile.click(),
  'clear-inventory': () => {inventoryFilters=emptyInventoryFilters();renderInventory()},
  'inventory-prev': () => {inventoryFilters.page--;renderInventoryResults()},
  'inventory-next': () => {inventoryFilters.page++;renderInventoryResults()},
  verify: id => {
    const available=Equipment.ownership(equipment,id).status==='available';
    if(!available&&!confirm('Have you verified in game that this disc is currently unequipped?'))return;
    Equipment.verifyUnequipped(equipment,id,Date.now(),!available);store();renderInventoryResults();
  },
  reconcile: (id,button) => {
    Equipment.reconcile(equipment,id,button.closest('details').querySelector('[data-match-target]').value);
    store();renderInventoryResults();notify('Saved the scanner match decision.');
  },
  'save-all-loadouts': saveAllBuildsAsLoadouts,
  'preview-loadout': (id, button) => {
    const scrollTop = button.parentElement.scrollTop;
    loadoutId = id;
    compareId = '';
    renderLoadouts();
    const active = equipmentRoot.querySelector('.loadout-entry[aria-pressed="true"]');
    if (active) {
      active.parentElement.scrollTop = scrollTop;
      active.focus({preventScroll: true});
    }
  },
  'editor-restore': id => openLoadoutInEditor(equipment.loadouts[id],false),
  'editor-update': id => openLoadoutInEditor(equipment.loadouts[id],true),
  'edit-details': id => openLoadoutDialog('details',equipment.loadouts[id]),
  'prefer-loadout': id => {Equipment.preferLoadout(equipment,id,Date.now());store();renderLoadouts()},
  'create-plan': id => beginChecklist(equipment.loadouts[id]),
  'delete-loadout': id => {
    if(!confirm(`Delete loadout “${equipment.loadouts[id].name}”?`))return;
    delete equipment.loadouts[id];
    teamSelections=teamSelections.filter(row=>row.key!=='loadout:'+id);
    if(compareId===id)compareId='';
    store();renderLoadouts();
  },
  'remove-selection': index => {teamSelections.splice(Number(index),1);renderConflicts()},
  'plan-forward': () => {planDirection='forward';renderChecklist()},
  'plan-restore': () => {planDirection='restore';renderChecklist()},
  'delete-plan': id => {
    if(!confirm('Delete this swap and restore checklist?'))return;
    delete equipment.plans[id];planId='';store();renderChecklist();
  }
};
equipmentRoot.addEventListener('click',event=>{
  const button=event.target.closest('[data-eq-action]');
  if(!button)return;
  try { equipmentActions[button.dataset.eqAction]?.(button.dataset.id,button); }
  catch(error) { notify(error.message); }
});
