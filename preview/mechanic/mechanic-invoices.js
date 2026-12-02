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

  function invoiceVisibility(form) {
    const group=form.querySelector('[data-invoice-visibility]');
    const inputs=mechanicWorkspace.invoiceVisibilityChoices.map(([key,caption])=>{
      const label=document.createElement('label'), input=document.createElement('input');
      input.type='checkbox';
      input.value=key;
      input.checked=input.defaultChecked=true;
      label.append(input,caption);
      group.append(label);
      return input;
    });
    return {
      hiddenFields:()=>inputs.filter(input=>!input.checked).map(input=>input.value),
      setHiddenFields:(hidden)=>{
        for(const input of inputs)input.checked=!Array.isArray(hidden)||!hidden.includes(input.value);
      },
    };
  }

  const reviewVisibility=invoiceVisibility(form);

  function updateLines() {
    const rows = [...items.children];
    for (const [index, row] of rows.entries()) {
      row.querySelector('legend').textContent = 'Line ' + (index + 1);
      row.querySelector('button').disabled = rows.length === 1;
    }
    addButton.disabled = rows.length >= (sourceOrder ? 52 : 50);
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
    row.dataset.kind = line.kind || (line.description ? mechanicWorkspace.invoiceLineKind(line) : '');
    row.querySelector('[name=description]').value = line.description ?? '';
    row.querySelector('[name=quantity]').value = line.quantity ?? 1;
    const rate = row.querySelector('[name=rate]');
    if (sourceOrder) rate.max = '9999999';
    rate.value = line.rate == null ? '' : line.rate / 100;
    items.append(row);
  }

  function invoiceLines() {
    const lines = [...items.children].map(row => {
      const description = row.querySelector('[name=description]').value.trim();
      const quantity = Number(row.querySelector('[name=quantity]').value);
      const rate = Math.round(Number(row.querySelector('[name=rate]').value) * 100);
      const kind = row.dataset.kind || mechanicWorkspace.invoiceLineKind({description});
      return { description, kind, quantity, rate, total:mechanicWorkspace.lineTotal(quantity,rate) };
    });
    return [...lines,...mechanicWorkspace.taxLines(lines,sourceOrder?.taxRules)];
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
      kind: 'part',
      quantity: part.quantity ?? 1, rate: Number(part.price) || 0
    }));
    const shopService = Number(order.shop_service) || 0;
    if (shopService > 0) lines.push({ description:'Shop service', kind:'service', quantity:1, rate:shopService });
    const labor = order.labor || {};
    const hourly = labor.mode === 'By time';
    if (hourly && Number(labor.hours) > 0) lines.push({ description:'Labor (hours)', kind:'labor', quantity:Number(labor.hours), rate:Number(labor.rate) || 0 });
    else if (!hourly && (labor.rate != null || !lines.length)) lines.push({ description:'Labor', kind:'labor', quantity:1, rate:Number(labor.rate) || 0 });
    return lines;
  }

  function fromWorkOrder(order, number, business) {
    const data = {
      business, customer:order.data.company, email:order.data.email || '',
      issued:todayForZone('America/New_York'), notes:order.data.description, work_order_id:order.id, work_order_number:number,
      work_details:mechanicWorkspace.invoiceWorkDetails(order.data),
      tax_rules:order.data.tax_exempt ? [] : order.data.tax_rules || [],
    };
    data.lines = workOrderLines(order.data);
    return data;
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
    const workDetails = record?.data.work_details ?? mechanicWorkspace.invoiceWorkDetails(order.data);
    const saved = record?.data;
    const fields = saved || fromWorkOrder(order,number,branding.name || '');
    sourceOrder = { id: order.id, number, onBack, record, branding, workDetails, taxRules:fields.tax_rules || [] };
    reviewVisibility.setHiddenFields(saved ? saved.hidden_invoice_fields : branding.template?.hidden_invoice_fields);
    form.elements.number.readOnly = !saved || /^INV-[0-9]{9}$/.test(saved.number);
    form.elements.number.required = !form.elements.number.readOnly;
    for (const name of ['business','number','customer','email','issued','due','notes']) {
      const field = form.elements[name];
      const value = String(fields[name] ?? '');
      field.value = field.maxLength > 0 ? value.slice(0, field.maxLength) : value;
    }
    items.replaceChildren();
    const lines = fields.lines.filter(line => mechanicWorkspace.invoiceLineKind(line) !== 'tax');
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
    Object.assign(fields,{work_order_id:source.id,work_order_number:source.number,work_details:source.workDetails,
      hidden_invoice_fields:reviewVisibility.hiddenFields(),tax_rules:source.taxRules});
    const lines = invoiceLines();
    if (!fields.business || !fields.customer || lines.some(line=>!line.description)) {
      status.textContent = 'Enter a business name, customer name, and description for each line.';
      return;
    }
    if (fields.due && fields.due < fields.issued) {
      status.textContent = 'The due date must be on or after the invoice date.';
      return;
    }
    const doc = { kind:'invoice', data:{...fields,lines} };
    preview.replaceChildren(mechanicWorkspace.documentView(doc,source.branding));
    output.classList.remove('hidden');
    const prepared = {email:fields.email,subject:mechanicWorkspace.documentTitle(doc,source.branding),body:'Please see the attached invoice.', data:doc.data,source};
    invoice = prepared;
    if (!source.record) {
      status.textContent = 'Save the invoice to assign its number and finish this work order.';
      recordButton.disabled = false;
      return;
    }
    status.textContent = 'Preparing PDF…';
    try {
      prepared.file = await reportPdf.makeFile(preview,prepared.subject);
      if (currentUser !== user || invoice !== prepared) return;
      status.textContent = '';
      saveButton.disabled = recordButton.disabled = emailButton.disabled = false;
    } catch {
      if (currentUser === user && invoice === prepared) status.textContent = 'Could not prepare the invoice PDF. Please try again.';
    }
  });

  saveButton.addEventListener('click', () => {
    if (invoice?.file) reportPdf.download(invoice.file);
  });
  recordButton.addEventListener('click', async () => {
    const prepared=invoice, user=currentUser;
    if (!prepared || recordButton.disabled) return;
    recordButton.disabled=true;
    try {
      const saved = await mechanicWorkspace.saveInvoice(prepared.data,prepared.source?.record);
      if (sourceOrder && sourceOrder===prepared.source) sourceOrder.record = saved;
      if (invoice===prepared && currentUser===user) {
        form.elements.number.value = saved.data.number;
        mechanicWorkspace.open('Invoices',saved);
      }
    } catch (error) {
      if (invoice===prepared && currentUser===user) { status.textContent=error.message||'Could not save the invoice.';recordButton.disabled=false; }
    }
  });
  emailButton.addEventListener('click', () => {
    if (invoice?.file) void mechanicEmail.open({ label:'Email invoice', ...invoice });
  });

  return { openFromWorkOrder, reset, invoiceVisibility };
})();
