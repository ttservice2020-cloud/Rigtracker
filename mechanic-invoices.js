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
  const money = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD' });
  let invoice;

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
    addButton.disabled = rows.length >= 50;
  }

  function clearPreview() {
    invoice = null;
    output.classList.add('hidden');
    preview.replaceChildren();
    saveButton.disabled = emailButton.disabled = recordButton.disabled = true;
    status.textContent = '';
  }

  function addLine() {
    items.append(template.content.cloneNode(true));
    updateLines();
    clearPreview();
  }

  function reset() {
    form.reset();
    items.replaceChildren();
    addLine();
  }

  function open() {
    if (!currentUser || accountTypeFor(currentUser) !== 'mechanic') return;
    if (!items.children.length) addLine();
    if (!form.elements.issued.value) form.elements.issued.value = todayForZone(preferredZone);
    showPage('mechanicInvoicePage');
  }

  form.addEventListener('input', clearPreview);
  addButton.addEventListener('click', () => {
    addLine();
    items.lastElementChild.querySelector('input').focus();
  });
  items.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-invoice-line]');
    if (!remove || items.children.length === 1) return;
    remove.closest('fieldset').remove();
    updateLines();
    clearPreview();
    addButton.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const user = currentUser;
    if (!user || accountTypeFor(user) !== 'mechanic') return;
    clearPreview();
    const fields = Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,value.trim()]));
    const lines = [...items.children].map(row => {
      const description = row.querySelector('[name=description]').value.trim();
      const quantity = Number(row.querySelector('[name=quantity]').value);
      const rate = Math.round(Number(row.querySelector('[name=rate]').value)*100);
      return {description,quantity,rate,total:Math.round(Math.round(quantity*100)*rate/100)};
    });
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
    const total = money.format(lines.reduce((sum,line)=>sum+line.total,0)/100);
    preview.replaceChildren(node('h2','Invoice '+fields.number),node('p','From: '+fields.business),
      node('p','Bill to: '+fields.customer),node('p','Invoice date: '+fields.issued),
      ...(fields.due?[node('p','Due date: '+fields.due)]:[]),table,node('h3','Total due: '+total),
      ...(fields.notes?[node('p',fields.notes)]:[]));
    output.classList.remove('hidden');
    const prepared = {email:fields.email,subject:'Invoice '+fields.number,body:'Please see the attached invoice.', data:{...fields,lines}};
    invoice = prepared;
    status.textContent = 'Preparing PDF…';
    try {
      const header = await mechanicWorkspace.brand();
      if (currentUser !== user || invoice !== prepared) return;
      const branding = mechanicWorkspace.documentHeader(header);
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
      await mechanicWorkspace.saveInvoice(prepared.data);
      if (invoice===prepared && currentUser===user) status.textContent='Invoice saved to Records.';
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

  return { open, reset };
})();
