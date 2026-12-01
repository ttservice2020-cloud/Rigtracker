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
  const submissionDialog = byId('mechanicInvoiceSubmission');
  const deliveryForm = submissionDialog.querySelector('form');
  const deliveryFields = deliveryForm.querySelector('fieldset');
  const deliveryStatus = byId('mechanicInvoiceDeliveryStatus');
  const deliverButton = byId('mechanicInvoiceDeliveryConfirm');
  const closeDelivery = byId('mechanicInvoiceDeliveryClose');
  const money = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD' });
  let invoice, sourceOrder, submission;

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
    return [...items.children].map(row => {
      const description = row.querySelector('[name=description]').value.trim();
      const quantity = Number(row.querySelector('[name=quantity]').value);
      const rate = Math.round(Number(row.querySelector('[name=rate]').value) * 100);
      const kind = row.dataset.kind || mechanicWorkspace.invoiceLineKind({description});
      return { description, kind, quantity, rate, total:mechanicWorkspace.lineTotal(quantity,rate) };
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
    submission = null;
    if (submissionDialog.open) submissionDialog.close();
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

  function fromWorkOrder(order, number, business, email = order.data.email) {
    const data = {
      business, number:'INV-' + number.replace(/^WO-/,''), customer:order.data.company, email:email || '',
      issued:todayForZone(preferredZone), notes:order.data.description, work_order_id:order.id, work_order_number:number,
      work_details:mechanicWorkspace.invoiceWorkDetails(order.data),
    };
    data.lines = workOrderLines(order.data).map(line => ({...line,total:mechanicWorkspace.lineTotal(line.quantity,line.rate)}));
    return data;
  }

  function sameSubmission(request) {
    return submission === request && submissionDialog.open && currentUser === request.user;
  }

  function syncDeliveryMethod() {
    const {method, fleet, email} = deliveryForm.elements;
    const linked = method.value === 'fleet';
    fleet.disabled = !linked;
    email.disabled = linked;
    fleet.closest('label').classList.toggle('hidden', !linked);
    email.closest('label').classList.toggle('hidden', linked);
    deliverButton.textContent = linked ? 'Send invoice to fleet' : 'Confirm email';
  }

  async function submitWorkOrder(order, persist, orderId) {
    const user = currentUser;
    if (!user || accountTypeFor(user) !== 'mechanic' || submissionDialog.open) return;
    const request = submission = { user, persist };
    deliveryForm.reset();
    deliveryFields.disabled = false;
    const {method, fleet, email, business} = deliveryForm.elements;
    email.value = order.email || '';
    business.readOnly = false;
    fleet.replaceChildren(new Option('Select a linked fleet',''));
    method.querySelector('[value=fleet]').disabled = true;
    deliverButton.disabled = true;
    closeDelivery.disabled = false;
    deliveryStatus.textContent = 'Loading invoice options…';
    syncDeliveryMethod();
    submissionDialog.showModal();
    try {
      const [branding, fleets, saved] = await Promise.all([
        mechanicWorkspace.brand(), mechanicWorkspace.invoiceFleets(),
        orderId ? mechanicWorkspace.invoiceForWorkOrder(orderId) : null,
      ]);
      if (!sameSubmission(request)) return;
      request.branding = branding;
      request.invoice = saved;
      business.value = saved?.data.business || branding.name || '';
      business.readOnly = Boolean(saved);
      method.querySelector('[value=fleet]').disabled = !fleets.length;
      fleet.append(...fleets.map(link => new Option(link.label,link.id)));
      deliverButton.disabled = false;
      deliveryStatus.textContent = saved ? 'This work order already has an invoice. Confirm to send the saved invoice.'
        : fleets.length ? '' : 'Link a fleet in My Profile to send invoices directly to it.';
    } catch {
      if (sameSubmission(request)) deliveryStatus.textContent = 'Could not load invoice options. Close this window and try again.';
    }
  }

  deliveryForm.elements.method.addEventListener('change', syncDeliveryMethod);
  closeDelivery.addEventListener('click', () => submissionDialog.close());
  submissionDialog.addEventListener('cancel', event => { if (submission?.busy) event.preventDefault(); });
  submissionDialog.addEventListener('close', () => { if (!submissionDialog.open) submission = null; });
  deliveryForm.addEventListener('submit', async event => {
    event.preventDefault();
    const request = submission;
    if (!request || !sameSubmission(request) || deliverButton.disabled || request.busy) return;
    const fields = Object.fromEntries(new FormData(deliveryForm));
    const business = fields.business.trim();
    if (!business) { deliveryStatus.textContent = 'Enter your business name.'; return; }
    request.busy = true;
    deliveryFields.disabled = closeDelivery.disabled = deliverButton.disabled = true;
    deliveryStatus.textContent = 'Saving invoice…';
    try {
      const order = request.order ??= await request.persist();
      if (!sameSubmission(request)) return;
      const number = 'WO-' + String(order.serial).padStart(6,'0');
      if (!request.invoice) {
        request.invoice = await mechanicWorkspace.invoiceForWorkOrder(order.id);
        if (!sameSubmission(request)) return;
        if (!request.invoice) {
          try { request.invoice = await mechanicWorkspace.saveInvoice(fromWorkOrder(order,number,business,fields.email)); }
          catch(error) {
            request.invoice = await mechanicWorkspace.invoiceForWorkOrder(order.id);
            if (!request.invoice) throw error;
          }
        }
      }
      if (!sameSubmission(request)) return;

      if (fields.method === 'fleet') {
        deliveryStatus.textContent = 'Sending invoice to fleet…';
        const sent = await mechanicWorkspace.sendInvoiceToFleet(request.invoice.id,fields.fleet);
        if (!sent?.sent) throw new Error('The fleet did not receive the invoice.');
      }
      if (!sameSubmission(request)) return;
      const record = request.invoice, branding = request.branding;
      submissionDialog.close();
      mechanicWorkspace.open('Invoices',record);
      if (fields.method === 'email') {
        const subject = mechanicWorkspace.documentTitle(record,branding);
        const document = { ...record, data:{ ...record.data,
          work_details:record.data.work_details ?? mechanicWorkspace.invoiceWorkDetails(order.data) } };
        void mechanicEmail.open({ label:'Email invoice',email:fields.email,subject,body:'Please see the attached invoice.',
          file:()=>reportPdf.makeFile(mechanicWorkspace.documentView(document,branding),subject) });
      } else showToast('Invoice sent to the fleet and saved in Invoices.');
    } catch (error) {
      if (sameSubmission(request)) deliveryStatus.textContent = request.invoice
        ? 'Invoice saved. Try sending it again. ' + (error.message || '') : error.message || 'Could not save the invoice.';
    } finally {
      if (sameSubmission(request)) {
        request.busy = false;
        deliveryFields.disabled = closeDelivery.disabled = deliverButton.disabled = false;
      }
    }
  });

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
    sourceOrder = { id: order.id, number, onBack, record, branding, workDetails };
    const saved = record?.data;
    const fields = saved || fromWorkOrder(order,number,branding.name || '');
    for (const name of ['business','number','customer','email','issued','due','notes']) {
      const field = form.elements[name];
      const value = String(fields[name] ?? '');
      field.value = field.maxLength > 0 ? value.slice(0, field.maxLength) : value;
    }
    items.replaceChildren();
    const lines = fields.lines;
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
    Object.assign(fields,{work_order_id:source.id,work_order_number:source.number,work_details:source.workDetails});
    const lines = invoiceLines();
    if (!fields.business || !fields.number || !fields.customer || lines.some(line=>!line.description)) {
      status.textContent = 'Enter a business name, invoice number, customer name, and description for each line.';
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
    if (invoice?.file) void mechanicEmail.open({ label:'Email invoice', ...invoice });
  });

  return { openFromWorkOrder, submitWorkOrder, reset };
})();
