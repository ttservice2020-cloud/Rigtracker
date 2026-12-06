const mechanicLinkSettings = (() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('mechanicLinkDialog');
  const heading = byId('mechanicLinkHeading');
  const status = byId('mechanicLinkStatus');
  const body = byId('mechanicLinkBody');
  const channels = {dispatch:'Dispatch',maintenance:'Maintenance',safety:'Safety'};
  let view;

  function element(tag,text,className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function label(text,control,className = 'field') {
    const wrapper = element('label',null,className);
    wrapper.append(control,element('span',text));
    return wrapper;
  }

  function choice(text, options, value) {
    const wrapper = element('label',null,'field');
    const select = element('select');
    select.replaceChildren(...options.map(([key,caption]) => new Option(caption,key)));
    select.value = value;
    wrapper.append(element('span',text),select);
    return {wrapper,select};
  }

  function checkbox(text,checked,value) {
    const input = element('input');
    Object.assign(input,{type:'checkbox',checked,value});
    return label(text,input,'office-toggle');
  }

  function active(request) {
    return view === request && dialog.open && currentUser === request.user;
  }

  function start(title) {
    const request = view = {user:currentUser};
    body.replaceChildren();
    heading.textContent = title;
    status.textContent = 'Loading…';
    if (!dialog.open) dialog.showModal();
    return request;
  }

  async function rpc(name, params) {
    const {data,error} = await supabaseClient.rpc(name,params);
    if (error) throw error;
    return data;
  }

  function saveForm(request, form, buttonText, pendingText, onSave, doneText) {
    const button = element('button',buttonText,'primary-btn');
    button.type = 'submit';
    form.append(button);
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (!active(request) || button.disabled || !form.reportValidity()) return;
      button.disabled = true;
      status.textContent = pendingText;
      try {
        await onSave();
        if (!active(request)) return;
        dialog.close();
        showToast(doneText);
      } catch (error) {
        if (active(request)) status.textContent = error.message || 'Could not save. Try again.';
      } finally { button.disabled = false; }
    });
  }

  async function openAccess(fleet, profile, name) {
    const request = start('Mechanic access');
    const args = {target_fleet:fleet,target_profile:profile};
    try {
      const settings = await rpc('mechanic_link_settings',{action:'read',...args});
      if (!active(request)) return;
      const form = element('form',null,'mechanic-link-form');
      form.append(element('p',name));
      const messages = element('fieldset');
      messages.append(element('legend','Fleet conversations'));
      const channelControls = Object.entries(channels).map(([key,caption]) =>
        checkbox(caption,settings.channels.includes(key),key));
      messages.append(...channelControls);
      const inspection = choice('Annual DOT inspection access',[
        ['none','No access'],['view','View reports and repair orders'],['sign','View, sign, and complete repairs']
      ],settings.inspection_access);
      const scope = choice('Equipment access',[['all','All fleet equipment'],['selected','Selected equipment']],settings.equipment_scope);
      const units = element('fieldset');
      units.append(element('legend','Equipment'));
      for (const unit of settings.equipment) units.append(checkbox(unit.type + ' ' + unit.unit_number,
        settings.equipment_ids.includes(unit.id),unit.id));
      if (!settings.equipment.length) units.append(element('p','No equipment is registered to this fleet.'));
      const documents = checkbox('Share documents with this mechanic',settings.share_documents,'documents');
      const update = () => {
        scope.wrapper.hidden = inspection.select.value === 'none';
        units.hidden = scope.wrapper.hidden || scope.select.value !== 'selected';
      };
      inspection.select.addEventListener('change',update);
      scope.select.addEventListener('change',update);
      form.append(messages,inspection.wrapper,scope.wrapper,units,documents);
      saveForm(request,form,'Save Access','Saving access…',() =>
        rpc('mechanic_link_settings',{
          action:'save',...args,expected_revision:settings.revision,settings:{
            channels:[...messages.querySelectorAll('input:checked')].map(control => control.value),
            inspection_access:inspection.select.value,equipment_scope:scope.select.value,
            equipment_ids:scope.select.value === 'selected' ? [...units.querySelectorAll('input:checked')].map(control => control.value) : [],
            share_documents:documents.querySelector('input').checked
          }
        }), 'Mechanic access saved.');
      update();
      body.append(form);
      status.textContent = '';
    } catch (error) {
      if (active(request)) status.textContent = error.message || 'Could not load mechanic access.';
    }
  }

  function orderTitle(order) {
    return (order.test ? 'Test work order #' : 'Work order #') + order.number;
  }

  async function send(fleet, order) {
    const request = start('Send work order PDF');
    try {
      const recipients = await rpc('fleet_mechanic_work_order_transfer',{action:'recipients',target_fleet:fleet});
      if (!active(request)) return;
      if (!recipients.length) {
        status.textContent = 'No linked mechanics have document sharing enabled. Check Link Settings.';
        return;
      }
      const form = element('form',null,'mechanic-link-form');
      const recipient = choice('Mechanic',[['','Choose a linked mechanic'],...recipients.map(item => [item.id,item.name])],'');
      recipient.select.required = true;
      form.append(element('p',orderTitle(order) + ' · Truck ' + order.unit_number),recipient.wrapper);
      saveForm(request,form,'Send PDF','Sending work order…',() =>
        rpc('fleet_mechanic_work_order_transfer',{action:'send',target_fleet:fleet,target_mechanic:recipient.select.value,
          target_equipment:order.equipment_id,target_report:order.report_id}), 'Work order sent to the mechanic.');
      body.append(form);
      status.textContent = '';
    } catch (error) {
      if (active(request)) status.textContent = error.message || 'Could not load linked mechanics.';
    }
  }

  function workOrderCard(document) {
    const order = document.data;
    const title = orderTitle(order);
    const card = element('article',null,'panel');
    const content = element('div');
    const sent = document.sent_at ? new Date(document.sent_at).toLocaleString() : '';
    content.append(element('h2',title),element('p','From Fleet ' + document.fleet + (sent ? ' · ' + sent : '')),
      element('p','Truck ' + order.unit_number),element('p','Inspected ' + order.inspection_date + ' · ' + order.inspector),
      element('p',order.completed_at ? 'Repairs completed' : 'Open for repair'));
    if (order.defects) content.append(element('p',order.defects));
    if (order.failed_items?.length) {
      content.append(element('h3','Items to repair'));
      for (const item of order.failed_items) content.append(element('p',item.group + ' · ' + item.name));
    }
    if (order.repair_notes) content.append(element('p',order.repair_notes));
    const download = element('button','Download PDF','outline');
    download.type = 'button';
    download.addEventListener('click',() => void reportPdf.save(content,title,download));
    card.append(content,download);
    return card;
  }

  function reset() {
    view = null;
    if (dialog.open) dialog.close();
    body.replaceChildren();
    status.textContent = '';
  }

  dialog.addEventListener('close',() => {
    if (!dialog.open) reset();
  });
  return {openAccess,send,workOrderCard,reset};
})();
