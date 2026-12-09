/* ZZZ-Scanner.Next JSON exports, including Simplified Chinese. */
const ScannerImport = (() => {
  const chineseSets = {
    啄木鸟电音: 31000, 河豚电音: 31100, 震星迪斯科: 31200, 自由蓝调: 31300,
    激素朋克: 31400, 灵魂摇滚: 31500, 摇摆爵士: 31600, 混沌爵士: 31800,
    原始朋克: 31900, 炎狱重金属: 32200, 混沌重金属: 32300, 雷暴重金属: 32400,
    极地重金属: 32500, 獠牙重金属: 32600, 折枝剑歌: 32700, 静听嘉音: 32800,
    如影相随: 32900, 法厄同之歌: 33000, 云岿如我: 33100, 山大王: 33200,
    拂晓生花: 33300, 月光骑士颂: 33400, 沧浪行歌: 33500, 流光咏叹: 33600,
    雪兔梦游仙境: 33700, 囚徒手记: 33800, 呼啸沙龙: 33900, 拂晓行纪: 34000,
    谶羽之誓: 34100, 荆棘玫瑰: 34200, 星之碑: 34300, 赤翼夜曲: 34400
  };
  // Pairs are [flat property ID, percentage property ID].
  const statAliases = [
    [[11103, 11102], ['生命值', '生命', 'hp', 'health']],
    [[12103, 12102], ['攻击力', '攻击', 'atk', 'attack']],
    [[13103, 13102], ['防御力', '防御', 'def', 'defense', 'defence']],
    [[12201, 12202], ['冲击力', 'impact']],
    [[20103, 20103], ['暴击率', 'crit rate', 'critical rate', 'critical hit rate']],
    [[21103, 21103], ['暴击伤害', 'crit dmg', 'crit damage', 'critical damage']],
    [[23103, 23103], ['穿透率', 'pen ratio', 'penetration ratio']],
    [[23203, 23103], ['穿透值', '穿透', 'pen', 'penetration']],
    [[30503, 30502], ['能量自动回复', '能量回复', '能量恢复', 'energy regen', 'energy regeneration']],
    [[31203, 31203], ['异常精通', 'anomaly proficiency']],
    [[31403, 31402], ['异常掌控', 'anomaly mastery']],
    [[31503, 31503], ['物理伤害加成', '物理属性伤害加成', '物理伤害', 'physical dmg bonus', 'physical damage bonus']],
    [[31603, 31603], ['火属性伤害加成', '火属性伤害', '火伤加成', 'fire dmg bonus', 'fire damage bonus']],
    [[31703, 31703], ['冰属性伤害加成', '冰属性伤害', '冰伤加成', 'ice dmg bonus', 'ice damage bonus']],
    [[31803, 31803], ['电属性伤害加成', '电属性伤害', '电伤加成', 'electric dmg bonus', 'electric damage bonus']],
    [[31903, 31903], ['以太属性伤害加成', '以太伤害加成', '以太伤害', 'ether dmg bonus', 'ether damage bonus']],
    [[32303, 32303], ['风属性伤害加成', '风属性伤害', '风伤加成', 'wind dmg bonus', 'wind damage bonus']]
  ];
  const asString = val => String(val ?? '').normalize('NFKC').trim();
  const aliasKey = val => asString(val).toLowerCase().replace(/[\s.’'_-]/g, '');
  const pairs = new Map(statAliases.flatMap(([ids, names]) => names.map(name => [aliasKey(name), ids])));
  const rarityNames = {2: 'B', 3: 'A', 4: 'S', B: 'B', A: 'A', S: 'S'};
  const slotNames = {I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6};
  const numeric = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});

  function normalizeNumber(raw) {
    let value = asString(raw).replace(/[\s%]/g, '').replace(/\+$/, '');
    // Localized decimals, grouping separators and fullwidth input.
    if (/^[+-]?\d+,\d{1,2}$/.test(value)) value = value.replace(',', '.');
    else value = value.replace(/,/g, '');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) throw Error('Invalid numeric stat value.');
    return Number(value);
  }

  function entries(raw) {
    if (Array.isArray(raw)) return raw.flatMap(entries);
    if (!raw || typeof raw !== 'object') return [];
    const name = raw.stat ?? raw.name ?? raw['属性'] ?? raw['名称'];
    const value = raw.value ?? raw['值'] ?? raw['数值'];
    return name != null && value != null
      ? [{name, value, rolls: raw.rolls, propertyId: raw.property_id, kind: raw.kind}]
      : Object.entries(raw).map(([name, value]) => ({name, value}));
  }

  function parseStat(entry, properties, subValues, sub) {
    const raw = asString(entry.value);
    const indicatedPercent = entry.kind === 'pct' || raw.includes('%') || asString(entry.name).includes('%');
    const byName = pairs.get(aliasKey(entry.name).replace(/%$/, ''));
    const id = Number(entry.propertyId) || byName?.[indicatedPercent ? 1 : 0] || null;
    const info = properties[id];
    const kind = indicatedPercent || info?.unit === 'pct' ? 'pct' : 'flat';
    const value = normalizeNumber(raw);
    const base = subValues[id] || null;
    const inferredRolls = base && value * (kind === 'pct' ? 100 : 1) / base;
    const canInfer = inferredRolls > 0 && Math.abs(inferredRolls - Math.round(inferredRolls)) < 0.001;
    const rolls = sub ? (Number(entry.rolls) || (canInfer ? Math.round(inferredRolls) : null)) : undefined;
    return {stat: info?.name || asString(entry.name), property_id: id, kind, value,
      display: '+' + numeric.format(value) + (kind === 'pct' ? '%' : ''), rolls, per_roll: sub ? base : undefined};
  }

  function optionalBoolean(value) {
    if (typeof value === 'boolean') return value;
    if ([0, 1, '0', '1', 'true', 'false'].includes(value)) return value === 1 || value === '1' || value === 'true';
    return null;
  }

  function read(json, lookup, subValues, refs) {
    const rows = Array.isArray(json) ? json :
      json?.discs ?? json?.drive_discs ?? json?.driveDiscs ?? json?.items ?? json?.['驱动盘'] ?? json?.data;
    if (!Array.isArray(rows) || !rows.length) throw Error('Choose a ZZZ-Scanner.Next export with at least one disc.');

    const setNames = new Map(Object.entries(chineseSets).map(([name, id]) => [aliasKey(name), id]));
    for (const [id, name] of Object.entries(lookup.discs)) setNames.set(aliasKey(name), Number(id));
    for (const [id, suit] of Object.entries(refs?.equipments?.Suits || {})) {
      for (const locale of ['en', 'zh-cn']) {
        const name = refs.locs?.[locale]?.[suit.Name];
        if (name) setNames.set(aliasKey(name), Number(id));
      }
    }
    const normalized = [];
    const invalid = [];
    for (const [index, row] of rows.entries()) {
      try {
        const name = asString(row['名称'] ?? row.set ?? row.setName ?? row.name);
        const setId = Number(row.set_id) || setNames.get(aliasKey(name)) || null;
        const slotName = asString(row['槽位'] ?? row.slot).toUpperCase().replace(/号位$/, '');
        const slot = slotNames[slotName] || Number(slotName);
        const rarityName = asString(row['品质'] ?? row.rarity ?? row.rank).toUpperCase().replace(/级$/, '');
        const rarity = rarityNames[rarityName];
        const levelName = asString(row['等级'] ?? row.level);
        const level = Number(levelName);
        const maxLevel = Number(row['最大等级'] ?? row.maxLevel ?? row.max_level) || {S: 15, A: 12, B: 9}[rarity];
        if (!name && !setId || !Number.isInteger(slot) || slot < 1 || slot > 6 ||
            !rarity || !levelName || !Number.isInteger(level) || level < 0 || level > 15) throw Error('Invalid disc details.');
        const main = entries(row['主属性'] ?? row.mainStat ?? row.main_stat ?? row.main)
          .map(stat => parseStat(stat, lookup.properties, subValues, false));
        const substats = entries(row['副属性'] ?? row.subStats ?? row.substats ?? row.sub_stats)
          .map(stat => parseStat(stat, lookup.properties, subValues, true));
        if (main.length !== 1 || substats.length > 4) throw Error('Invalid number of stats.');
        const set = lookup.discs[setId] || refs?.locs?.en?.[refs?.equipments?.Suits?.[setId]?.Name] || name || `Disc set #${setId}`;
        normalized.push({uid: null, set, set_id: setId, slot, rarity, level, maxLevel, main, substats,
          scanNumber: asString(row['序号'] ?? row.scanNumber ?? row.scan_number ?? row.index) || String(index + 1),
          locked: optionalBoolean(row['锁定'] ?? row.locked),
          trash: optionalBoolean(row['废弃'] ?? row.trash)});
      } catch {
        invalid.push(index + 1);
      }
    }
    if (!normalized.length) throw Error('No valid Drive Disc rows were found.');
    return {rows: normalized, invalid};
  }

  return {read, parseStat, normalizeNumber};
})();
if (typeof module !== 'undefined') module.exports = ScannerImport;
