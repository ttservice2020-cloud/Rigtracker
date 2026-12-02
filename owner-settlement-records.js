const ownerSettlementRecords = (() => {
  const normalized = value => String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  const reference = value => normalized(value).replace(/^#\s*/, '');
  const cents = value => Math.round((Number(value) || 0) * 100);

  function sameStatement(first, second) {
    if (normalized(first.carrier) !== normalized(second.carrier)) return false;
    const firstRef = reference(first.reference);
    const secondRef = reference(second.reference);
    if (firstRef && secondRef) return firstRef === secondRef;
    return first.payDate === second.payDate && first.periodStart === second.periodStart && first.periodEnd === second.periodEnd &&
      first.loads.length > 0 && loadNumbers(first) === loadNumbers(second);
  }

  function loadNumbers(record) {
    return record.loads.map(load => load.number).sort().join('|');
  }

  function sameAmounts(first, second) {
    const amountRows = record => JSON.stringify([
      record.payDate, record.periodStart, record.periodEnd,
      record.summary.gross, record.summary.driver, record.summary.carrier, record.summary.net,
      record.reserve?.prior, record.reserve?.deposit, record.reserve?.balance,
      record.loads.map(load => [load.number, load.gross, load.pay, load.surcharge ?? 0, load.total].join('|')).sort(),
      record.charges.map(charge => [charge.group, charge.posted, charge.amount].join('|')).sort()
    ]);
    return amountRows(first) === amountRows(second);
  }

  function expenseCategory(description) {
    if (/^Fuel\s*:/i.test(description)) return 'Fuel';
    if (/^Fees\s*:/i.test(description)) return 'Fuel card fees';
    if (/^(?:WVPEDTA|PTC|Toll)\b/i.test(description)) return 'Tolls';
    if (/\b(?:Insurance|Collision)\b/i.test(description)) return 'Insurance';
    if (/\bPlate Fee\b/i.test(description)) return 'Plate fees';
    if (/\bPrePass\b/i.test(description)) return 'PrePass transponder';
    return 'Other settlement charges';
  }

  function quarterIndex(date, year) {
    if (date?.slice(0, 4) !== year) return -1;
    const month = Number(date.slice(5, 7));
    return month >= 1 && month <= 12 ? Math.floor((month - 1) / 3) : -1;
  }

  function emptyTotals() {
    return { gross: 0, expenses: 0, net: 0, reserve: 0, credits: 0,
      imported: 0, duplicates: 0, conflicts: 0, expensesByName: new Map() };
  }

  function taxTotals(manualRows, savedRows, year, manualItems) {
    const totals = emptyTotals();
    const quarters = Array.from({length:4}, emptyTotals);
    const included = [];
    const add = (quarter, key, value) => {
      totals[key] += value;
      quarter[key] += value;
    };
    const addExpense = (quarter, name, value) => {
      add(quarter, 'expenses', value);
      for (const group of [totals, quarter]) {
        group.expensesByName.set(name, (group.expensesByName.get(name) ?? 0) + value);
      }
    };

    for (const { data } of savedRows) {
      if (data.issues?.length || !Number.isSafeInteger(data.summary.net) || data.summary.net !== data.summary.printedNet) continue;
      const quarter = quarters[quarterIndex(data.payDate, year)];
      const previous = included.find(record => sameStatement(record, data));
      if (previous) {
        if (quarter) add(quarter, sameAmounts(previous, data) ? 'duplicates' : 'conflicts', 1);
        continue;
      }
      included.push(data);
      if (!quarter) continue;
      add(quarter, 'imported', 1);
      add(quarter, 'gross', data.summary.gross);
      add(quarter, 'net', data.summary.net);
      for (const charge of data.charges) {
        if (/\bRepair Reserve\b/i.test(charge.description)) add(quarter, 'reserve', -charge.amount);
        else if (charge.amount > 0) add(quarter, 'credits', charge.amount);
        else if (charge.amount < 0) addExpense(quarter, expenseCategory(charge.description), -charge.amount);
      }
    }

    const matchedManually = new Set();
    for (const row of manualRows) {
      const quarter = quarters[quarterIndex(row.date, year)];
      if (!quarter) continue;
      const gross = cents(row.gross);
      const deductions = cents(row.deductions);
      const net = row.net == null ? gross - deductions : cents(row.net);
      const sameMoney = data => data.summary.gross === gross && data.summary.net === net &&
        data.summary.gross - data.summary.net === deductions;
      const matchByNumber = included.find(data => data.reference &&
        reference(row.settlement_number) === reference(data.reference));
      const match = matchByNumber ?? included.find(data => !matchedManually.has(data) &&
        (row.date === data.payDate || row.date === data.periodEnd) && sameMoney(data));
      if (match) {
        matchedManually.add(match);
        add(quarter, sameMoney(match) ? 'duplicates' : 'conflicts', 1);
        continue;
      }

      add(quarter, 'gross', gross);
      add(quarter, 'net', net);
      let itemized = 0;
      for (const item of manualItems(row)) {
        const name = String(item?.name ?? '').trim() || 'Other';
        const amount = cents(item?.amount);
        itemized += amount;
        if (/\bRepair Reserve\b/i.test(name)) add(quarter, 'reserve', amount);
        else if (amount) addExpense(quarter, name, amount);
      }
      if (deductions !== itemized) addExpense(quarter, 'Other recorded expenses', deductions - itemized);
    }
    return { ...totals, quarters };
  }

  return { sameStatement, sameAmounts, expenseCategory, taxTotals, quarterIndex };
})();
