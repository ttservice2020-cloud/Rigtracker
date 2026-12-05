const templateDefinition = (() => {
  const destinations = { leasing:'Leasing', invoices:'Invoices', contracts:'Contracts', forms:'Other Forms' };
  const permissions = { assets:'Equipment', dispatch:'Dispatch', hr:'HR', payments:'Payments', payroll:'Payroll', settlements:'Settlements' };
  const fieldTypes = {
    heading:'Section heading', text:'Text', notes:'Long text', number:'Number', currency:'Money',
    date:'Date', checkbox:'Checkbox', clock:'Clock', timer:'Start/stop timer',
    items:'Line items', calculation:'Payment calculator'
  };
  const operations = { add:'Add (+)', subtract:'Subtract (−)', multiply:'Multiply (×)', divide:'Divide (÷)' };
  const numericTypes = new Set(['number', 'currency', 'timer', 'items', 'calculation']);
  const money = new Intl.NumberFormat(undefined, { style:'currency', currency:'USD' });
  const date = new Intl.DateTimeFormat(undefined, { dateStyle:'medium', timeZone:'UTC' });
  const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle:'medium', timeStyle:'short' });
  const maxAmount = 1e12;

  function number(value) {
    if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && Math.abs(parsed) <= maxAmount ? parsed : null;
  }

  function amount(value) {
    const parsed = number(value);
    return parsed === null ? null : Math.sign(parsed) * Math.round((Math.abs(parsed) + Number.EPSILON) * 100) / 100;
  }

  function lineTotal(item) {
    const quantity = number(item.quantity);
    const rate = amount(item.rate);
    return quantity === null || rate === null ? null : amount(quantity * rate);
  }

  function itemsTotal(items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const totals = items.map(lineTotal);
    return totals.includes(null) ? null : amount(totals.reduce((sum, value) => sum + value, 0));
  }

  function calculate(fields, inputs) {
    const values = Object.create(null);
    for (const field of fields) {
      if (field.type === 'heading') continue;
      if (field.type !== 'calculation') {
        values[field.id] = inputs[field.id] ?? null;
        continue;
      }
      const leftField = fields.find(other => other.id === field.left);
      const rightField = fields.find(other => other.id === field.right);
      const left = leftField?.type === 'items' ? itemsTotal(values[field.left]) : number(values[field.left]);
      const right = field.right === 'constant' ? number(field.constant)
        : rightField?.type === 'items' ? itemsTotal(values[field.right]) : number(values[field.right]);
      if (left === null || right === null) {
        values[field.id] = null;
        continue;
      }
      values[field.id] = amount({ add:() => left + right, subtract:() => left - right,
        multiply:() => left * right, divide:() => right === 0 ? null : left / right }[field.operation]?.());
    }
    return values;
  }

  function duration(seconds) {
    const value = Math.max(0, Math.floor(seconds));
    return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
      .map(part => String(part).padStart(2, '0')).join(':');
  }

  function display(field, value) {
    if (value == null || value === '') return '—';
    if (field.type === 'currency' || field.type === 'calculation' && field.currency) return money.format(value);
    if (field.type === 'items') {
      const total = itemsTotal(value);
      return total === null ? '—' : money.format(total);
    }
    if (field.type === 'timer') return Number.isFinite(value) ? duration(value) : '—';
    if (field.type === 'checkbox') return value ? 'Yes' : 'No';
    if (field.type === 'clock' || field.type === 'date') {
      const parsed = new Date(field.type === 'date' ? value + 'T00:00:00Z' : value);
      return Number.isNaN(parsed.getTime()) ? '—' : (field.type === 'date' ? date : dateTime).format(parsed);
    }
    return String(value);
  }

  function listValue(field, value) {
    return field.type === 'items' ? itemsTotal(value) : value;
  }

  function validate(title, definition) {
    if (!title.trim()) throw Error('Enter a template name.');
    const {fields, columns} = definition;
    if (!fields.some(field => field.type !== 'heading')) throw Error('Add at least one field.');
    const available = new Map();
    for (const field of fields) {
      if (!field.label.trim()) throw Error('Enter a label for every field.');
      if (available.has(field.id)) throw Error('The template has duplicate fields.');
      if (field.type === 'calculation') {
        const numeric = id => numericTypes.has(available.get(id)?.type);
        if (!Object.hasOwn(operations, field.operation) || !numeric(field.left) ||
          !(field.right === 'constant' ? number(field.constant) !== null : numeric(field.right))) {
          throw Error('Choose valid inputs for ' + field.label + '. Calculators use earlier fields.');
        }
      }
      available.set(field.id, field);
    }
    if (columns.some(column => !available.has(column.id) || !column.label.trim())) {
      throw Error('Choose valid fields and labels for the file columns.');
    }
  }

  return { destinations, permissions, fieldTypes, operations, numericTypes, number, amount, lineTotal, itemsTotal,
    calculate, duration, display, listValue, validate, money, dateTime };
})();

if (typeof module !== 'undefined') module.exports = templateDefinition;
