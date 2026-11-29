const employeeCards = (() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('officeEmployeeCardDialog');
  const form = byId('officeEmployeeCardForm');
  const fields = byId('officeEmployeeCardFields');
  const status = byId('officeEmployeeCardStatus');
  const identity = byId('officeEmployeeCardIdentity');
  const close = byId('officeEmployeeCardClose');
  const save = byId('employeeCardSave');
  const file = byId('employeeCardSignatureFile');
  const preview = byId('employeeCardSignaturePreview');
  const remove = byId('employeeCardSignatureRemove');
  const names = ['first_name','last_name','contact_email','phone','date_of_birth','pay_type'];
  const imageTypes = new Set(['image/jpeg','image/png','image/webp']);
  let editing;

  async function request(action, fleet, change = {}) {
    const {data,error} = await supabaseClient.rpc('office_employee_card', {action,target_fleet:fleet,...change});
    if (error) throw error;
    return data;
  }

  const active = selection => editing === selection && currentUser === selection.user && dialog.open;

  function signatureImage(value) {
    if (value) preview.src = value;
    else preview.removeAttribute('src');
    preview.classList.toggle('hidden',!value);
    remove.classList.toggle('hidden',!value);
  }

  function fill(selection, card) {
    selection.revision = card.revision ?? null;
    selection.signature = card.signature_image ?? null;
    for (const name of names) form.elements[name].value = card[name] ?? '';
    signatureImage(selection.signature);
    const display = [card.first_name,card.last_name].filter(Boolean).join(' ') || 'Office employee';
    identity.textContent = display + ' · ' + selection.fleet + '-' + selection.number;
  }

  function clear() {
    editing = null;
    form.reset();
    form.classList.add('hidden');
    signatureImage(null);
    identity.textContent = status.textContent = '';
    close.disabled = fields.disabled = save.disabled = false;
  }

  function reset() {
    if (dialog.open) dialog.close();
    clear();
  }

  async function open(fleet, row, onSaved) {
    if (!currentUser || dialog.open) return;
    clear();
    const selection = editing = {fleet,number:row.employee_id,user:currentUser,onSaved};
    identity.textContent = fleet + '-' + selection.number;
    form.elements.date_of_birth.max = new Date().toISOString().slice(0,10);
    status.textContent = 'Loading employee card…';
    dialog.showModal();
    try {
      const card = await request('get',fleet,{employee_number:selection.number});
      if (!active(selection)) return;
      fill(selection,card);
      form.classList.remove('hidden');
      status.textContent = '';
    } catch (error) {
      if (active(selection)) status.textContent = error.message || 'Could not open the employee card.';
    }
  }

  async function readSignature(upload) {
    if (!imageTypes.has(upload.type) || upload.size > 15 * 1024 * 1024) {
      throw Error('Choose a JPG, PNG, or WebP image up to 15 MB.');
    }
    const url = URL.createObjectURL(upload);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const factor = Math.min(1,768 / Math.max(image.naturalWidth,image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(image.naturalWidth * factor));
      canvas.height = Math.max(1,Math.round(image.naturalHeight * factor));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const data = canvas.toDataURL('image/jpeg',0.8);
      if (data.length > 180000) throw Error('Choose a smaller signature image.');
      return data;
    } finally { URL.revokeObjectURL(url); }
  }

  file.addEventListener('change', async () => {
    const selection = editing;
    const upload = file.files[0];
    if (!selection || !upload || selection.saving) return;
    const reading = selection.reading = {};
    save.disabled = true;
    status.textContent = 'Preparing signature image…';
    try {
      const image = await readSignature(upload);
      if (!active(selection) || selection.reading !== reading) return;
      selection.signature = image;
      signatureImage(image);
      status.textContent = '';
    } catch (error) {
      if (active(selection) && selection.reading === reading) {
        status.textContent = error.message || 'Could not read the signature.';
      }
    } finally {
      if (active(selection) && selection.reading === reading) {
        selection.reading = null;
        save.disabled = false;
        file.value = '';
      }
    }
  });

  remove.addEventListener('click', () => {
    if (!editing || editing.saving) return;
    editing.reading = editing.signature = null;
    signatureImage(null);
    file.value = '';
    status.textContent = '';
    save.disabled = false;
    file.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const selection = editing;
    if (!selection || !active(selection) || selection.saving || selection.reading || !form.reportValidity()) return;
    const details = Object.fromEntries(names.map(name => [name,form.elements[name].value.trim() || null]));
    details.signature_image = selection.signature;
    selection.saving = close.disabled = fields.disabled = true;
    status.textContent = 'Saving employee card…';
    try {
      const card = await request('save',selection.fleet,{
        employee_number:selection.number,details,expected_revision:selection.revision
      });
      if (!active(selection)) return;
      fill(selection,card);
      status.textContent = 'Employee card saved.';
      void selection.onSaved();
    } catch (error) {
      if (active(selection)) status.textContent = error.message || 'Could not save the employee card.';
    } finally {
      if (active(selection)) selection.saving = close.disabled = fields.disabled = false;
    }
  });

  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (editing?.saving) event.preventDefault(); });
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });

  return {open,reset,list:fleet => request('list',fleet)};
})();
