const mechanicInvoices = (() => {
  const byId = id => document.getElementById(id);
  const form = byId('mechanicInvoiceForm');
  const items = byId('mechanicInvoiceItems');
  const template = byId('mechanicInvoiceItem');
  const status = byId('mechanicInvoiceStatus');
  const output = byId('mechanicInvoiceOutput');
  const preview = byId('mechanicInvoicePreview');
  const saveButton = byId('mechanicInvoiceSave');
  const emailButton = byId('mechanicInvoiceEmailButton');
  const recordButton = byId('mechanicInvoiceRecord');
  const addButton = byId('mechanicInvoiceAdd');
  const backButton = byId('mechanicInvoiceBack');
  const total = byId('mechanicInvoiceTotal');
  const money = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD' });
  let invoice, sourceOrder;

  function node(tag, text) {
    const item = document.createElement(tag);
    item.textContent = text;
    return item;
  }

  function updateLines() {
    const rows = [...items.children];
    for (const [index, row] of rows.entries()) {
      row.querySelector('legend').textContent = 'Line ' + (index + 1);
      row.querySelector('button').disabled = rows.length === 1;
    }
    addButton.disabled = rows.length >= (sourceOrder ? 51 : 50);
  }

  function clearPreview() {
    invoice = null;
    output.classList.add('hidden');
    preview.replaceChildren();
    saveButton.disabled = emailButton.disabled = recordButton.disabled = true;
    status.textContent = '';
  }

  function appendLine(line = {}) {
    const row = template.content.firstElementChild.cloneNode(true);
    row.querySelector('[name=description]').value = line.description ?? '';
    row.querySelector('[name=quantity]').value = line.quantity ?? 1;
    const rate = row.querySelector('[name=rate]');
    if (sourceOrder) rate.max = '9999999';
    rate.value = line.rate == null ? '' : line.rate / 100;
    items.append(row);
  }

  function invoiceLines() {
    return [...items.children].map(row => {
      const description = row.querySelector('[name=description]').value.trim();
      const quantity = Number(row.querySelector('[name=quantity]').value);
      const rate = Math.round(Number(row.querySelector('[name=rate]').value) * 100);
      return { description, quantity, rate, total:mechanicWorkspace.lineTotal(quantity,rate) };
    });
  }

  function formattedTotal(lines) {
    return money.format(lines.reduce((sum,line)=>sum+line.total,0) / 100);
  }

  function refreshLines() {
    updateLines();
    clearPreview();
    total.textContent = formattedTotal(invoiceLines());
  }

  function reset() {
    sourceOrder = null;
    form.reset();
    items.replaceChildren();
    appendLine();
    refreshLines();
    backButton.textContent = '← Back to Dashboard';
  }

  function workOrderLines(order) {
    const lines = (order.parts || []).map(part => ({
      description: [part.name || 'Part', part.number && 'Part #' + part.number].filter(Boolean).join(' · ').slice(0, 200),
      quantity: part.quantity ?? 1, rate: Number(part.price) || 0
    }));
    const labor = order.labor || {};
    const hourly = labor.mode === 'By time';
    if (hourly && Number(labor.hours) > 0) lines.push({ description:'Labor (hours)', quantity: Number(labor.hours), rate: Number(labor.rate) || 0 });
    else if (!hourly && (labor.rate != null || !lines.length)) lines.push({ description:'Labor', quantity: 1, rate: Number(labor.rate) || 0 });
    return lines;
  }

  async function openFromWorkOrder(order, number, onBack, stillCurrent) {
    const user = currentUser;
    if (!user || accountTypeFor(user) !== 'mechanic' || order.kind !== 'order') return;
    const [record, branding] = await Promise.all([mechanicWorkspace.invoiceForWorkOrder(order.id), mechanicWorkspace.brand()]);
    if (currentUser !== user || !stillCurrent()) return;
    if (record?.data.paid_on) {
      mechanicWorkspace.open('Invoices',record);
      return;
    }
    form.reset();
    sourceOrder = { id: order.id, number, onBack, record, branding };
    const saved = record?.data;
    const fields = saved || {
      business: branding.name || '', number: 'INV-' + number.replace(/^WO-/,''),
      customer: order.data.company, email: order.data.email,
      issued: todayForZone(preferredZone), notes: order.data.description
    };
    for (const name of ['business','number','customer','email','issued','due','notes']) {
      const field = form.elements[name];
      const value = String(fields[name] ?? '');
      field.value = field.maxLength > 0 ? value.slice(0, field.maxLength) : value;
    }
    items.replaceChildren();
    const lines = saved?.lines || workOrderLines(order.data);
    for (const line of lines.length ? lines : [{}]) appendLine(line);
    refreshLines();
    backButton.textContent = '← Back to Work Order';
    showPage('mechanicInvoicePage');
    if (form.checkValidity()) form.requestSubmit();
  }

  backButton.addEventListener('click', () => {
    if (sourceOrder) {
      const back = sourceOrder.onBack;
      reset();
      void back();
    } else void openOwnRigTrackerProfile();
  });
  form.addEventListener('input', () => {
    clearPreview();
    total.textContent = formattedTotal(invoiceLines());
  });
  addButton.addEventListener('click', () => {
    appendLine();
    refreshLines();
    items.lastElementChild.querySelector('input').focus();
  });
  items.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-invoice-line]');
    if (!remove || items.children.length === 1) return;
    remove.closest('fieldset').remove();
    refreshLines();
    addButton.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const user = currentUser;
    const source = sourceOrder;
    if (!user || accountTypeFor(user) !== 'mechanic' || !source) return;
    clearPreview();
    const fields = Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,value.trim()]));
    Object.assign(fields,{work_order_id:source.id,work_order_number:source.number});
    const lines = invoiceLines();
    if (!fields.business || !fields.number || !fields.customer || lines.some(line=>!line.description)) {
      status.textContent = 'Enter a business name, invoice number, customer name, and description for each line.';
      return;
    }
    if (fields.due && fields.due < fields.issued) {
      status.textContent = 'The due date must be on or after the invoice date.';
      return;
    }
    const table = document.createElement('table');
    const header = table.createTHead().insertRow();
    header.append(...['Description','Quantity','Unit price','Amount'].map(value=>node('th',value)));
    const body = table.createTBody();
    for (const line of lines) {
      body.insertRow().append(...[line.description,String(line.quantity),money.format(line.rate/100),
        money.format(line.total/100)].map(value=>node('td',value)));
    }
    preview.replaceChildren(node('h2','Invoice '+fields.number),node('p','From: '+fields.business),
      node('p','Bill to: '+fields.customer),node('p','Invoice date: '+fields.issued),
      ...(fields.due?[node('p','Due date: '+fields.due)]:[]),
      node('p','Work order: '+source.number),table,node('h3','Total due: '+formattedTotal(lines)),
      ...(fields.notes?[node('p',fields.notes)]:[]));
    output.classList.remove('hidden');
    const prepared = {email:fields.email,subject:'Invoice '+fields.number,body:'Please see the attached invoice.', data:{...fields,lines},source};
    invoice = prepared;
    status.textContent = 'Preparing PDF…';
    try {
      const branding = mechanicWorkspace.documentHeader(source.branding);
      preview.prepend(branding);
      prepared.file = await reportPdf.makeFile(preview,prepared.subject);
      if (currentUser !== user || invoice !== prepared) return;
      status.textContent = prepared.email ? '' : 'Enter a customer email to open an addressed email draft.';
      saveButton.disabled = recordButton.disabled = false;
      emailButton.disabled = !prepared.email;
    } catch {
      if (currentUser === user && invoice === prepared) status.textContent = 'Could not prepare the invoice PDF. Please try again.';
    }
  });

  saveButton.addEventListener('click', () => {
    if (invoice?.file) reportPdf.download(invoice.file);
  });
  recordButton.addEventListener('click', async () => {
    const prepared=invoice, user=currentUser;
    if (!prepared?.file || recordButton.disabled) return;
    recordButton.disabled=true;
    try {
      const saved = await mechanicWorkspace.saveInvoice(prepared.data,prepared.source?.record);
      if (sourceOrder && sourceOrder===prepared.source) sourceOrder.record = saved;
      if (invoice===prepared && currentUser===user) status.textContent='Invoice saved to Invoices.';
    } catch (error) {
      if (invoice===prepared && currentUser===user) { status.textContent=error.message||'Could not save the invoice.';recordButton.disabled=false; }
    }
  });
  emailButton.addEventListener('click', () => {
    if (!invoice?.file || !invoice.email) return;
    reportPdf.download(invoice.file);
    status.textContent = 'Attach the downloaded '+invoice.file.name+' to the email draft before sending.';
    const draft = 'mailto:'+encodeURIComponent(invoice.email)+'?subject='+encodeURIComponent(invoice.subject)
      +'&body='+encodeURIComponent(invoice.body);
    window.location.href = draft;
  });

  return { openFromWorkOrder, reset };
})();
