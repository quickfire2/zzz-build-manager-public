/* Preview the complete account merge before writing any imported data. */
(() => {
  const fileInput = $('hoyolabFile');
  const dialog = $('hoyolabPreview');
  const confirmButton = $('confirmHoYoLABBtn');
  let pending = null;

  $('landingHoYoLABBtn').onclick = $('importHoYoLABBtn').onclick = () => fileInput.click();
  dialog.addEventListener('close', () => { pending = null; });

  function localAccount(uid, useStored) {
    return (!useStored && activeUid === uid && $('welcome').hidden ? accountData() : savedFor(uid)) || {};
  }

  function savedVersion(uid) {
    try { return localStorage.getItem(localKey(uid)); } catch { return null; }
  }

  function preview(parsed, request, changed = false, useStored = false) {
    const version = savedVersion(parsed.uid);
    const local = localAccount(parsed.uid, useStored);
    const plan = HoYoLABImport.plan(parsed, local, refreshDerived);
    const {summary: result, errors} = plan;
    pending = {parsed, request, plan, local: JSON.stringify(local), version, useStored};
    const counts = [
      ['Agents found', parsed.agentsFound], ['New builds', result.newBuilds],
      ['Updated builds', result.updatedBuilds], ['Historical observations', result.historicalBuilds],
      ['Unchanged builds', result.unchanged], ['Matched discs', result.matched],
      ['New discs discovered', result.added], ['Equipment transfers', result.transfers.length],
      ['Ambiguous disc matches', result.ambiguous.length], ['Validation errors', errors.length]
    ];
    const agent = id => parsed.builds.find(build => build.agent_id === id)?.agent || agentName(id);
    const renderList = (title, items) => items.length ?
      `<details ${title === 'Validation errors' ? 'open' : ''}><summary>${esc(title)}</summary><ul>${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></details>` : '';
    $('hoyolabPreviewDetails').innerHTML = `
      ${parsed.uid && /^\d{8,12}$/.test(parsed.uid) ? `<p class="muted">UID ${esc(parsed.uid)}${parsed.at ?
        ` · Fetched <time datetime="${new Date(parsed.at).toISOString()}">${esc(dateText(parsed.at))}</time>` : ''}</p>` : ''}
      ${changed ? '<p class="note">The account changed while this preview was open. Review the updated results.</p>' : ''}
      <dl class="import-counts">${counts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>
      ${renderList('Validation errors', errors)}
      ${renderList('Equipment transfers', result.transfers.map(item => `Slot ${item.slot} · ${agent(item.from)} → ${agent(item.to)}`))}
      ${renderList('Review in Drive Disc Inventory', result.ambiguous.map(item =>
        `${agent(item.agentId)} · Slot ${item.slot} · ${item.candidates.length} possible inventory matches`))}
      <p class="hint">This file is processed in your browser.</p>`;
    confirmButton.disabled = Boolean(errors.length);
    if (!dialog.open) dialog.showModal();
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    const request = ++activeRequest;
    const expectedUid = $('welcome').hidden ? activeUid : $('uidInput').value.trim();
    let parsed;
    try {
      const json = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      parsed = HoYoLABImport.read(json, {lookup: DATA.lookup, subValues: SUB_VALUES, expectedUid});
    } catch {
      parsed = {uid: '', agentsFound: 0, builds: [], errors: ['The selected file could not be read as JSON.']};
    } finally {
      fileInput.value = '';
    }
    if (request === activeRequest) preview(parsed, request);
  });

  confirmButton.onclick = () => {
    if (!pending?.plan.account) return;
    const {parsed, request, plan, local, version, useStored} = pending;
    if (request !== activeRequest) {
      dialog.close();
      return;
    }
    const changed = savedVersion(parsed.uid) !== version;
    if (changed || local !== JSON.stringify(localAccount(parsed.uid, useStored))) {
      return preview(parsed, request, true, useStored || changed);
    }
    dialog.close();
    openAccount(parsed.uid, plan.account, {keepView: $('welcome').hidden});
    const {summary} = plan;
    const saved = store();
    notify(`Imported ${parsed.agentsFound} HoYoLAB agents · ${summary.added} new discs · ${summary.transfers.length} transfers.` +
      (summary.ambiguous.length ? ` Review ${summary.ambiguous.length} disc matches in Drive Disc Inventory.` : '') +
      (saved ? '' : ' Export a JSON backup to keep these changes.'));
  };
})();
