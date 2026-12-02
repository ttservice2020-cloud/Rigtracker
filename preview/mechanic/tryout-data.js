"use strict";

// A fresh workspace for each visit. All reads and writes stay in this page.
const mechanicTryout = (() => {
  const records = [];
  let serial = 0;
  const taxRules = [
    {name: 'Parts tax', rate: 70000, categories: ['part']},
    {name: 'Labor tax', rate: 70000, categories: ['labor']},
  ];

  function save(kind, data, id) {
    if (id) {
      const record = records.find(row => row.id === id && row.kind === kind);
      if (!record) throw Error('This demo record is no longer available.');
      record.data = structuredClone(data);
      return structuredClone(record);
    }

    const record = {
      id: crypto.randomUUID(), kind, data: structuredClone(data), serial: ++serial,
      created_at: new Date().toISOString(), completed_at: null, work_order_number: null,
    };
    const date = new Date().toISOString().slice(0, 10);
    const number = date.slice(5, 7) + date.slice(8, 10) + date.slice(2, 4) + String(serial).padStart(3, '0');
    if (kind === 'order') record.work_order_number = number;
    if (kind === 'invoice') {
      if (records.some(row => row.kind === 'invoice' && row.data.work_order_id === data.work_order_id)) {
        throw Object.assign(Error('This work order already has an invoice.'), {code: '23505'});
      }
      const order = records.find(row => row.kind === 'order' && row.id === data.work_order_id);
      if (!order) throw Error('Save the work order before generating an invoice.');
      record.data.number = 'INV-' + number;
      order.completed_at = record.created_at;
    }
    records.unshift(record);
    return structuredClone(record);
  }

  function query(kind) {
    let rows = records.filter(row => row.kind === kind);
    const value = (row, key) => key.startsWith('data->>') ? row.data[key.slice(7)] : row[key];
    const request = {
      eq(key, expected) {
        rows = rows.filter(row => value(row, key) === expected);
        return request;
      },
      is(key, expected) {
        rows = rows.filter(row => value(row, key) === expected);
        return request;
      },
      range(first, last) {
        rows = rows.slice(first, last + 1);
        return request;
      },
      async maybeSingle() { return {data: structuredClone(rows[0] ?? null)}; },
      then(onFulfilled, onRejected) {
        return Promise.resolve({data: structuredClone(rows)}).then(onFulfilled, onRejected);
      },
    };
    return request;
  }

  function seed(serviceDate) {
    save('branding', {name: 'Sample Repair Shop', tax_rules: taxRules, template: {}});
    save('order', {
      company: 'Sample Fleet', unit_number: 'DEMO-101',
      make: 'Freightliner', model: 'Cascadia', service_date: serviceDate,
      description: 'Replaced the alternator and tested the charging system.',
      parts: [{name: 'Alternator', number: 'DEMO-ALT-01', quantity: 1, price: 65780}],
      internalPartPricing: {basisPoints: 1000, markedCosts: [59800]},
      labor: {mode: 'By job', rate: 20000, hours: 0},
      tax_rules: taxRules,
    });
  }

  return {query, save, seed};
})();
