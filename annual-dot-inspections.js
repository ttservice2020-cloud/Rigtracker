const annualDotInspections = (() => {
  const byId = id => document.getElementById(id);
  const views = new WeakMap();
  const dialog = byId('annualDotDialog');
  const content = byId('annualDotDialogContent');
  const title = byId('annualDotDialogTitle');
  const close = byId('annualDotDialogClose');
  const printArea = byId('annualDotPrint');
  const results = { pass:'Pass', repair:'Needs repair', na:'N/A' };
  const readingTypes = {
    tread:{label:'Tire tread depth',unit:'32nds of an inch',section:'Tires'},
    stroke:{label:'Brake pushrod stroke',unit:'inches',section:'Brakes'},
    lining:{label:'Brake lining or pad thickness',unit:'inches',section:'Brakes'},
    play:{label:'Steering wheel free play',unit:'inches',section:'Steering'}
  };
  let pendingSave;
  let dialogRequest;
  let mechanicRequest;

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const label = value => value === 'truck' ? 'Truck' : 'Trailer';

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, handler, primary = false) {
    const node = element('button',text,primary ? 'primary-btn' : 'outline');
    node.type = 'button';
    node.addEventListener('click',handler);
    return node;
  }

  async function request(action,equipment,report,payload) {
    const {data,error} = await supabaseClient.rpc('annual_dot_inspection',{
      action,...(equipment ? {target_equipment:equipment} : {}),
      ...(report ? {target_report:report} : {}),...(payload ? {payload} : {})
    });
    if (error) throw error;
    return data;
  }

  async function workOrderRequest(action,equipment,report,notes) {
    const {data,error} = await supabaseClient.rpc('annual_dot_work_orders',{
      action,target_equipment:equipment,...(report ? {target_report:report} : {}),
      ...(notes ? {notes} : {})
    });
    if (error) throw error;
    return data;
  }

  function active(view) {
    return currentUser === view.user && views.get(view.host) === view;
  }

  function clear(host) {
    views.delete(host);
    host.replaceChildren();
  }

  async function show(equipmentId,host,onSaved) {
    if (!equipmentId || !host || !currentUser) return;
    const view = {equipmentId,host,onSaved,user:currentUser,refresh:() => show(equipmentId,host,onSaved)};
    views.set(host,view);
    host.replaceChildren(element('p','Loading annual DOT inspections…','muted'));
    try {
      const data = await request('history',equipmentId);
      if (!active(view)) return;
      view.equipment = data.equipment;
      const heading = element('h3','Annual DOT inspections');
      const actions = element('div','','dispatch-actions');
      if (data.can_submit) actions.append(button('New inspection',() => openForm(view),true),
        button('Test inspection',() => openForm(view,true)));
      actions.append(button('Print blank form',() => print(blankReport(view.equipment))));
      const list = element('div','','dispatch-load-list');
      for (const report of data.reports) {
        const row = element('article','','dispatch-load-row');
        const details = element('div');
        const order = report.work_order_number;
        details.append(element('strong',(report.test ? 'Test · ' : '')+
          (order ? 'Work order #'+order+' · ' : '')+report.date+' · '+results[report.result]));
        details.append(element('p',report.inspector,'muted'));
        row.append(details,order ? button('View work order',() => void openWorkOrder(view,report.id)) :
          button('View report',() => void openReport(view,report.id)));
        list.append(row);
      }
      if (!data.reports.length) list.append(element('p','No annual DOT reports saved for this unit.','muted'));
      host.replaceChildren(heading,actions,list);
    } catch (error) {
      if (active(view)) host.replaceChildren(element('p',error.message || 'Could not load inspections.','dispatch-form-issues'));
    }
  }

  function openDialog(heading) {
    title.textContent = heading;
    if (!dialog.open) dialog.showModal();
  }

  async function showWorkOrders(equipmentId,host) {
    if (!equipmentId || !host || !currentUser) return;
    const view = {equipmentId,host,user:currentUser,refresh:() => showWorkOrders(equipmentId,host)};
    views.set(host,view);
    host.replaceChildren(element('h3','Inspection work orders'),element('p','Loading work orders…','muted'));
    try {
      const orders = await workOrderRequest('list',equipmentId);
      if (!active(view)) return;
      const list = element('div','','dispatch-load-list');
      for (const order of orders) {
        const row = element('article','','dispatch-load-row');
        const details = element('div');
        details.append(element('strong',(order.test ? 'Test work order #' : 'Work order #')+order.number),
          element('p',(order.completed_at ? 'Repairs completed' : 'Open')+' · '+order.inspection_date,'muted'));
        row.append(details,button('View work order',() => void openWorkOrder(view,order.report_id)));
        list.append(row);
      }
      if (!orders.length) list.append(element('p','No inspection work orders for this unit.','muted'));
      host.replaceChildren(element('h3','Inspection work orders'),list);
    } catch (error) {
      if (active(view)) host.replaceChildren(element('h3','Inspection work orders'),
        element('p',error.message || 'Could not load work orders.','dispatch-form-issues'));
    }
  }

  async function openWorkOrder(view,reportId) {
    if (!active(view) || pendingSave) return;
    const token = dialogRequest = {};
    openDialog('Inspection work order');
    content.replaceChildren(element('p','Loading work order…','muted'));
    try {
      const order = await workOrderRequest('get',view.equipmentId,reportId);
      if (!active(view) || token !== dialogRequest || !dialog.open) return;
      paintWorkOrder(view,order);
    } catch (error) {
      if (active(view) && token === dialogRequest && dialog.open) content.replaceChildren(
        element('p',error.message || 'Could not load this work order.','dispatch-form-issues'));
    }
  }

  function openQueuedWorkOrder(equipmentId,reportId,host,refresh) {
    if (!currentUser) return;
    const view = {equipmentId,host,user:currentUser,refresh};
    views.set(host,view);
    return openWorkOrder(view,reportId);
  }

  function paintWorkOrder(view,order) {
    title.textContent = (order.test ? 'Test work order #' : 'Work order #')+order.number+' · Unit '+order.unit_number;
    const details = element('section');
    details.innerHTML = facts([['Status',order.completed_at ? 'Repairs completed' : 'Open'],
      ['Unit',order.unit_number],['Inspection date',order.inspection_date],['Inspector',order.inspector]]);
    const items = element('ul');
    for (const item of order.failed_items) items.append(element('li',item.group+' · '+item.name));
    details.append(element('h3','Items needing repair'),items,element('h3','Defect notes'),
      element('p',order.defects,'annual-dot-notes'),
      button(order.test ? 'View test inspection' : 'View signed inspection',() => void openReport(view,order.report_id)));
    if (order.repair_notes) details.append(element('h3','Repairs performed'),element('p',order.repair_notes,'annual-dot-notes'));
    content.replaceChildren(details);
    if (!order.can_complete) return;

    const form = element('form','','annual-dot-form annual-dot-work-order-form');
    form.innerHTML = '<div class="field"><label>Repairs performed<textarea name="notes" maxlength="4000" rows="3" required></textarea></label></div>'+
      '<p data-work-order-status class="muted" role="status"></p><button class="primary-btn" type="submit">Mark repairs completed</button>';
    form.addEventListener('submit',event => {
      event.preventDefault();
      void completeWorkOrder(view,order,form);
    });
    content.append(form);
  }

  async function completeWorkOrder(view,order,form) {
    if (!active(view) || pendingSave) return;
    const token = pendingSave = {};
    const status = form.querySelector('[data-work-order-status]');
    const control = form.querySelector('[type="submit"]');
    control.disabled = close.disabled = true;
    status.textContent = 'Saving repairs…';
    try {
      const completed = await workOrderRequest('complete',view.equipmentId,order.report_id,form.elements.notes.value);
      if (!active(view)) return;
      paintWorkOrder(view,completed);
      showToast('Repairs marked completed.');
      dialog.addEventListener('close',() => { if (active(view)) void view.refresh(); },{once:true});
    } catch (error) {
      if (active(view)) status.textContent = error.message || 'Could not complete this work order.';
    } finally {
      if (pendingSave === token) {
        pendingSave = null;
        control.disabled = close.disabled = false;
      }
    }
  }

  function readingSection(section) {
    return Object.entries(readingTypes).filter(([,reading]) => reading.section === section)
      .map(([kind,reading]) => '<div class="annual-dot-readings"><button class="outline" type="button" data-add-reading="'+kind+
       '">Add '+reading.label.toLowerCase()+'</button></div>').join('');
  }

  function formMarkup(unit,test) {
    const options = '<option value="">Select result</option>'+Object.entries(results)
      .map(([value,label]) => '<option value="'+value+'">'+label+'</option>').join('');
    const checklist = annualDotChecklist.map(([group,items], groupIndex) => '<fieldset><legend>'+escape(group)+'</legend>'+
      items.map((item,index) => {
        const key = groupIndex+'-'+index;
        return '<div class="annual-dot-item"><label for="annual-dot-'+key+'">'+escape(item)+'</label>'+
          '<select id="annual-dot-'+key+'" name="'+key+'" required>'+options+'</select></div>';
      }).join('')+readingSection(group)+'</fieldset>').join('');
    const testFields = test ? ' data-test="true"' : '';
    return '<form id="annualDotForm" class="annual-dot-form"'+testFields+'>'+
      (test ? '<p class="annual-dot-test">Test report · Saving it leaves the unit’s official inspection date as is.</p>' : '')+
      '<div class="dispatch-fields"><div class="field"><label>Inspection date<input name="date" type="date" required></label></div>'+
      '<div class="field"><label>Qualified inspector name<input name="inspector" maxlength="120" required></label></div>'+
      '<div class="field"><label>Motor carrier or equipment provider<input name="carrier" maxlength="160" required></label></div>'+
      '<div class="field"><label>Inspection location<input name="location" maxlength="200"></label></div></div>'+
      '<p class="muted">Unit '+escape(unit.unit_number)+' · VIN '+escape(unit.vin)+(unit.plate ? ' · Plate '+escape(unit.plate) : '')+'</p>'+
      (test ? '' : '<label class="annual-dot-attestation"><input name="qualified" type="checkbox" required> I meet the inspector qualifications under 49 CFR 396.19.</label>')+
      '<p><a href="https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-396/appendix-Appendix%20A%20to%20Part%20396" target="_blank" rel="noopener noreferrer">Appendix A inspection standards</a></p>'+
      checklist+
      '<div class="field"><label>Defects and findings<textarea name="defects" maxlength="4000" rows="4" placeholder="Describe each item that needs repair."></textarea></label></div>'+
      '<div class="field"><label>Inspector signature<input name="signature" maxlength="120" required></label></div>'+
      (test ? '' : '<label class="annual-dot-attestation"><input name="certified" type="checkbox" required> I performed the inspection and certify that this report is accurate and complete.</label>')+
      '<p class="muted" role="status" data-inspection-status></p>'+
      '<button class="primary-btn" type="submit">'+(test ? 'Save test report' : 'Sign and save inspection')+'</button></form>';
  }

  function addReading(kind,host) {
    const config = readingTypes[kind];
    const row = element('div','','annual-dot-reading');
    row.dataset.reading = kind;
    const position = kind !== 'play' ? '<div class="field"><label>Wheel or axle position<input name="position" maxlength="60" required></label></div>' : '';
    const axle = kind === 'tread' ? '<div class="field"><label>Tire type<select name="axle" required><option value="">Select</option>'+
      '<option value="steer">Power-unit steering axle</option><option value="other">All other tires</option></select></label></div>' : '';
    const brake = ['stroke','lining'].includes(kind) ?
      '<div class="field"><label>'+(kind==='stroke'?'Brake chamber type and size':'Brake type')+'<input name="brake" maxlength="80" required></label></div>' : '';
    const limit = kind === 'stroke' ? '<div class="field"><label>Applicable stroke limit (inches)<input name="limit" type="number" step="any" min="0" inputmode="decimal" required></label></div>' : '';
    row.innerHTML = position+axle+'<div class="field"><label>'+config.label+' ('+config.unit+
      ')<input name="readingValue" type="number" step="any" min="0" inputmode="decimal" required></label></div>'+brake+limit;
    const remove = button('Remove',() => { row.remove(); host.querySelector('button').focus(); });
    remove.setAttribute('aria-label','Remove '+config.label.toLowerCase()+' reading');
    row.append(remove);
    host.append(row);
    row.querySelector('input').focus();
  }

  function formData(form) {
    const fields = new FormData(form);
    const payload = Object.fromEntries(['date','inspector','carrier','location','signature','defects'].map(name => [name,fields.get(name)]));
    payload.qualified = fields.has('qualified');
    payload.certified = fields.has('certified');
    payload.test = form.dataset.test === 'true';
    payload.results = Object.fromEntries(annualDotChecklist.flatMap(([,items],group) =>
      items.map((_,index) => {const key = group+'-'+index; return [key,fields.get(key)];})));
    payload.measurements = [...form.querySelectorAll('[data-reading]')].map(row => {
      const value = name => row.querySelector('[name="'+name+'"]')?.value;
      return {kind:row.dataset.reading,value:Number(value('readingValue')),position:value('position'),
        axle:value('axle'),brake:value('brake'),limit:row.dataset.reading==='stroke'?Number(value('limit')):undefined};
    });
    return payload;
  }

  function openForm(view,test = false) {
    if (!active(view) || pendingSave) return;
    dialogRequest = null;
    openDialog((test ? 'Test annual DOT inspection' : 'Annual DOT inspection')+' · Unit '+view.equipment.unit_number);
    content.innerHTML = formMarkup(view.equipment,test);
    const form = byId('annualDotForm');
    const report = crypto.randomUUID();
    form.addEventListener('click',event => {
      const add = event.target.closest('[data-add-reading]');
      if (add) addReading(add.dataset.addReading,add.parentElement);
    });
    form.addEventListener('change',event => {
      if (!event.target.matches('.annual-dot-item select')) return;
      const needsRepair = Boolean(form.querySelector('.annual-dot-item option[value="repair"]:checked'));
      form.querySelector('[type="submit"]').textContent = needsRepair
        ? (test ? 'Create test work order' : 'Sign and create work order')
        : (test ? 'Save test report' : 'Sign and save inspection');
    });
    form.addEventListener('submit',event => {
      event.preventDefault();
      void submit(view,form,report);
    });
    form.elements.date.focus();
  }

  async function submit(view,form,report) {
    if (!active(view) || pendingSave) return;
    const status = form.querySelector('[data-inspection-status]');
    const control = form.querySelector('[type="submit"]');
    const saving = {};
    pendingSave = saving;
    control.disabled = close.disabled = true;
    status.textContent = 'Saving inspection…';
    try {
      const data = await request('submit',view.equipmentId,report,formData(form));
      if (!active(view)) return;
      dialog.close();
      view.onSaved?.(data);
      void view.refresh();
      showToast(data.work_order_number
        ? (form.dataset.test === 'true' ? 'Test work order #' : 'Repair work order #')+data.work_order_number+' created.'
        : (form.dataset.test === 'true' ? 'Annual DOT test report saved.' : 'Annual DOT inspection saved.'));
    } catch (error) {
      if (active(view)) status.textContent = error.message || 'Could not save this inspection.';
    } finally {
      if (pendingSave === saving) {
        pendingSave = null;
        control.disabled = close.disabled = false;
      }
    }
  }

  function facts(entries) {
    return '<dl class="dispatch-detail-facts">'+entries.map(([key,value]) =>
      '<div><dt>'+escape(key)+'</dt><dd>'+escape(value || '—')+'</dd></div>').join('')+'</dl>';
  }

  function checklistTable(components,blank = false) {
    const check = '<span class="annual-dot-square" aria-hidden="true"></span>';
    return '<table class="annual-dot-table"><thead><tr><th scope="col">Component</th>'+
      (blank ? '<th scope="col">Pass</th><th scope="col">Needs repair</th><th scope="col">N/A</th>' : '<th scope="col">Result</th>')+
      '</tr></thead><tbody>'+components.map(group =>
        '<tr class="annual-dot-group"><th colspan="'+(blank?4:2)+'">'+escape(group.name)+'</th></tr>'+
        group.items.map(item => '<tr><td>'+escape(item.name)+'</td>'+
          (blank ? ('<td>'+check+'</td>').repeat(3) : '<td>'+escape(results[item.result])+'</td>')+'</tr>').join('')
      ).join('')+'</tbody></table>';
  }

  function blankReport(unit) {
    return '<section class="annual-dot-paper"><h2>Annual DOT Inspection Report</h2>'+
      facts([['Fleet unit number',unit.unit_number],['Vehicle type',label(unit.equipment_type)],['VIN',unit.vin],['Plate',unit.plate],
        ['Inspection date','____________'],['Qualified inspector name','____________'],['Motor carrier or provider','____________'],
        ['Inspection location','____________'],['Overall result','____________']])+
      '<p><span class="annual-dot-square" aria-hidden="true"></span> I meet the inspector qualifications under 49 CFR 396.19.</p>'+
      checklistTable(annualDotChecklist.map(([name,items]) => ({name,items:items.map(item => ({name:item}))})),true)+
      '<h3>Measurements</h3><p>Use 32nds of an inch for tread and inches for brake and steering readings.</p>'+
      '<table class="annual-dot-table"><thead><tr><th>Measurement</th><th>Wheel or axle</th><th>Reading</th><th>Limit or brake type</th></tr></thead><tbody>'+
      '<tr><td>&nbsp;</td><td></td><td></td><td></td></tr>'.repeat(6)+'</tbody></table>'+
      '<h3>Defects and findings</h3><p class="annual-dot-blank-line"></p><p class="annual-dot-blank-line"></p>'+
      '<h3>Inspector certification</h3><p><span class="annual-dot-square" aria-hidden="true"></span> I performed the inspection and certify that this report is accurate and complete.</p>'+
      '<p>Inspector signature ____________________ Date signed ____________________</p></section>';
  }

  function completedReport(report) {
    return '<section class="annual-dot-paper"><h2>Annual DOT Inspection Report</h2>'+
      (report.test ? '<p class="annual-dot-test">TEST REPORT · For practice only</p>' : '')+
      facts([['Inspection date',report.date],['Result',results[report.result]],['Fleet unit number',report.unit],
        ['Vehicle type',label(report.type)],['VIN',report.vin],['Plate',report.plate],['Qualified inspector',report.inspector],
        ['Motor carrier or provider',report.carrier],['Inspection location',report.location]])+checklistTable(report.components)+
      (report.measurements.length ?
        '<h3>Measurements</h3><ul>'+report.measurements.map(entry => {
          const type = readingTypes[entry.kind];
          const axle = entry.kind==='tread' ? (entry.axle==='steer'?'Power-unit steering axle':'Other tire') : '';
          return '<li>'+escape([type.label,entry.position,axle,entry.value+' '+type.unit,entry.brake,
            entry.limit==null?'':'Limit '+entry.limit+' in'].filter(Boolean).join(' · '))+'</li>';
        }).join('')+'</ul>' : '')+
      (report.defects ? '<h3>Defects and findings</h3><p class="annual-dot-notes">'+escape(report.defects)+'</p>' : '')+
      (report.test ? '<h3>Test entry</h3>' :
        '<h3>Inspector certification</h3><p>Inspector affirmed qualification and certified this report as accurate and complete.</p>')+
      '<p>'+(report.test ? 'Test signature: ' : 'Signed by ')+escape(report.signature)+' · '+escape(new Date(report.signed_at).toLocaleString())+'</p></section>';
  }

  function print(markup) {
    printArea.innerHTML = markup;
    document.body.classList.add('printing-annual-dot');
    window.addEventListener('afterprint',clearPrint,{once:true});
    window.print();
  }

  function clearPrint() {
    document.body.classList.remove('printing-annual-dot');
    printArea.replaceChildren();
  }

  async function openReport(view,reportId) {
    if (!active(view) || pendingSave) return;
    const token = dialogRequest = {};
    openDialog('Annual DOT report');
    content.replaceChildren(element('p','Loading report…','muted'));
    try {
      const report = await request('get',view.equipmentId,reportId);
      if (!active(view) || token !== dialogRequest || !dialog.open) return;
      const markup = completedReport(report);
      content.innerHTML = markup;
      content.prepend(button('Print report',() => print(markup),true));
    } catch (error) {
      if (active(view) && token === dialogRequest && dialog.open) content.replaceChildren(
        element('p',error.message || 'Could not load this inspection.','dispatch-form-issues'));
    }
  }

  async function openMechanic() {
    const user = currentUser;
    if (!user || accountTypeFor(user)!=='mechanic') return;
    const token = mechanicRequest = {};
    showPage('mechanicAnnualDotPage');
    mechanicWorkspace.renderNavigation(byId('mechanicAnnualDotNav'),'Annual DOT');
    const status = byId('mechanicAnnualDotStatus');
    const picker = byId('mechanicAnnualDotUnit');
    const host = byId('mechanicAnnualDotHistory');
    views.delete(host);
    picker.replaceChildren(new Option('Select a unit',''));
    picker.disabled = true;
    host.replaceChildren();
    status.textContent = 'Loading equipment…';
    try {
      const units = await request('units');
      if (mechanicRequest !== token || currentUser !== user) return;
      for (const unit of units) picker.append(new Option(label(unit.equipment_type)+' '+unit.unit_number+' · '+unit.fleet,unit.id));
      picker.disabled = !units.length;
      status.textContent = units.length ? '' : 'No equipment found. Link your Mechanic profile to a fleet first.';
    } catch (error) {
      if (mechanicRequest === token && currentUser === user) status.textContent = error.message || 'Could not load equipment.';
    }
  }

  byId('mechanicAnnualDotUnit').addEventListener('change',event => {
    const host = byId('mechanicAnnualDotHistory');
    if (event.target.value) void show(event.target.value,host);
    else clear(host);
  });
  close.addEventListener('click',() => { if (!pendingSave) dialog.close(); });
  dialog.addEventListener('cancel',event => { if (pendingSave) event.preventDefault(); });
  dialog.addEventListener('close',() => { if (!dialog.open) { dialogRequest = null; content.replaceChildren(); } });

  function reset() {
    mechanicRequest = dialogRequest = pendingSave = null;
    close.disabled = false;
    clear(byId('fleetEquipmentAnnualDot'));
    clear(byId('fleetEquipmentWorkOrders'));
    clear(byId('mechanicAnnualDotHistory'));
    if (dialog.open) dialog.close();
    clearPrint();
  }

  return {show,showWorkOrders,openQueuedWorkOrder,openMechanic,clear,reset};
})();
