const templateMaker = (() => {
  const { destinations, permissions, fieldTypes, operations, numericTypes, number, amount, lineTotal, itemsTotal,
    calculate, duration, display, listValue, validate, money, dateTime } = templateDefinition;
  const page = document.getElementById('fleetTemplateMakerPage');
  const body = document.getElementById('fleetTemplateMakerBody');
  const status = document.getElementById('fleetTemplateMakerStatus');
  const newButton = document.getElementById('fleetTemplateMakerNew');
  const refreshButton = document.getElementById('fleetTemplateMakerRefresh');
  const backButton = document.getElementById('fleetTemplateMakerBack');
  const pageSize = 50;
  let fieldCount = 0;
  let session;

  function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (className) item.className = className;
    return item;
  }

  function button(text, run, primary = false) {
    const control = node('button', text, primary ? 'primary-btn' : 'outline');
    control.type = 'button';
    control.addEventListener('click', run);
    return control;
  }

  function labelled(text, control) {
    const wrapper = node('div', null, 'field tm-field');
    const label = node('label', text);
    control.id = 'template-maker-field-' + (++fieldCount);
    label.htmlFor = control.id;
    wrapper.append(label,control);
    return wrapper;
  }

  function input(text, options, onInput) {
    const control = node('input');
    Object.assign(control, options);
    if (onInput) control.addEventListener('input', () => onInput(control.type === 'checkbox' ? control.checked : control.value));
    return labelled(text, control);
  }

  function select(text, choices, value, onChange) {
    const control = node('select');
    control.replaceChildren(...choices.map(([key, label]) => new Option(label, key)));
    control.value = value ?? '';
    control.addEventListener('change', () => onChange(control.value));
    return labelled(text, control);
  }

  function row(...children) {
    const item = node('div', null, 'tm-actions');
    item.append(...children);
    return item;
  }

  function active(context, view = context.view) {
    return session === context && currentUser === context.user && context.view === view && page.classList.contains('active');
  }

  function message(text = '', error = false) {
    status.textContent = text;
    status.classList.toggle('tm-error', error);
  }

  function canCreate(context, template) {
    return context.manage || template.use_permissions.some(permission => officeTools.has(permission));
  }

  function manageTemplates() {
    return accountTypeFor(currentUser) === 'fleet' || officeTools.has('official');
  }

  function setView(context, view) {
    context.view = view;
    newButton.hidden = !context.manage || view.type !== 'library';
    refreshButton.hidden = view.type !== 'library';
    message();
    body.replaceChildren();
    window.scrollTo(0,0);
    return view;
  }

  function reset() {
    session = null;
    setAddress(null);
    body.replaceChildren();
    message();
  }

  function catalogue(context) {
    setView(context, {type:'library'});
    const nav = node('nav', null, 'tm-destinations');
    nav.setAttribute('aria-label', 'Template destinations');
    for (const [key, label] of [['all','All Templates'], ...Object.entries(destinations)]) {
      const tab = button(label, () => {
        context.destination = key;
        setAddress(key);
        catalogue(context);
        navFocus(key);
      });
      tab.dataset.destination = key;
      tab.setAttribute('aria-pressed', String(key === context.destination));
      nav.append(tab);
    }
    const templates = context.templates.filter(template => context.destination === 'all' || context.destination === template.destination);
    const cards = node('div', null, 'tm-templates');
    for (const template of templates) {
      const card = node('article', null, 'panel tm-card');
      card.append(node('p', destinations[template.destination], 'tm-category'),node('h2',template.title));
      const controls = row(button('Open', () => void openFiles(context, template), true));
      if (context.manage) controls.append(button('Edit template', () => edit(context, template)));
      card.append(controls);
      cards.append(card);
    }
    body.append(nav,cards);
    if (!templates.length && !context.loading) cards.append(node('p', 'No templates in this destination.', 'muted'));
  }

  function navFocus(destination) {
    [...body.querySelectorAll('.tm-destinations button')].find(button => button.dataset.destination === destination)
      ?.focus({preventScroll:true});
  }

  async function reload(context) {
    context.loading = true;
    catalogue(context);
    const view = context.view;
    message('Loading templates…');
    try {
      const {data, error} = await supabaseClient.from('fleet_document_templates').select('*')
        .eq('fleet_id', context.fleet).order('title').order('id');
      if (error) throw error;
      if (!active(context, view)) return;
      context.templates = data;
      context.loading = false;
      catalogue(context);
    } catch (error) {
      if (active(context, view)) message(error.message || 'Could not load templates. Try Refresh.', true);
    } finally { context.loading = false; }
  }

  function setAddress(destination, push = false) {
    const url = new URL(window.location.href);
    if (!['https:', 'http:'].includes(url.protocol)) return;
    const present = url.searchParams.has('templates');
    if (destination === null) url.searchParams.delete('templates');
    else url.searchParams.set('templates',destination);
    if (url.href === window.location.href) return;
    const state = {...window.history.state};
    if (destination === null) delete state.templateMaker;
    if (push && !present) window.history.pushState({...state,templateMaker:true},'',url);
    else window.history.replaceState(state,'',url);
  }

  function open(fleet, destination = 'all') {
    if (!currentUser) return;
    if (!fleet) { showToast('Choose a fleet before opening Template Maker.'); return; }
    const selected = Object.hasOwn(destinations,destination) ? destination : 'all';
    const context = session = {fleet, user:currentUser, manage:manageTemplates(), destination:selected, templates:[]};
    setAddress(selected,true);
    backButton.textContent = accountTypeFor(currentUser) === 'fleet' ? 'Back to Fleet' : 'Back to Office';
    showPage('fleetTemplateMakerPage');
    backButton.focus({preventScroll:true});
    return reload(context);
  }

  function openRequested() {
    const destination = new URLSearchParams(window.location.search).get('templates');
    if (destination === null || !currentUser) return;
    const role = accountTypeFor(currentUser);
    const fleet = role === 'fleet' ? adminFleetId : role === 'employee' ? officeTools.templateFleet() : null;
    if (fleet) return open(fleet,destination);
  }

  function returnToDashboard() {
    const fleet = accountTypeFor(currentUser) === 'fleet';
    reset();
    if (fleet) showFleetSection('dashboard');
    else officeTools.openDashboard();
    document.querySelector(fleet ? '#fleetTemplateMakerMenu summary' : '#officeTemplateMakerMenu summary')
      ?.focus({preventScroll:true});
  }

  backButton.addEventListener('click', () => {
    if (window.history.state?.templateMaker) window.history.back();
    else returnToDashboard();
  });
  window.addEventListener('popstate', () => {
    if (new URLSearchParams(window.location.search).has('templates')) void openRequested();
    else if (session && page.classList.contains('active')) returnToDashboard();
  });

  function move(list, index, offset) {
    const destination = index + offset;
    [list[index], list[destination]] = [list[destination], list[index]];
  }

  function movement(list, index, label, refresh) {
    const up = button('Move up', () => { move(list,index,-1); refresh(); });
    const down = button('Move down', () => { move(list,index,1); refresh(); });
    up.disabled = index === 0;
    down.disabled = index === list.length - 1;
    up.setAttribute('aria-label', 'Move ' + label + ' up');
    down.setAttribute('aria-label', 'Move ' + label + ' down');
    return [up, down];
  }

  function edit(context, template) {
    if (!context.manage) return;
    const draft = template ? JSON.parse(JSON.stringify(template)) : {
      id:crypto.randomUUID(),
      title:'', destination:context.destination === 'all' ? 'forms' : context.destination,
      definition:{fields:[],columns:[],sort:'created_at',group:''},
      view_permissions:[], use_permissions:[]
    };
    const view = setView(context, {type:'edit', draft});
    const done = () => catalogue(context);
    const header = row(button('Back to templates', done));
    const editor = node('form', null, 'tm-stack');
    const submit = node('button', 'Save Template', 'primary-btn');
    submit.type = 'submit';
    submit.setAttribute('form', 'fleetTemplateEditor');
    header.append(submit);
    editor.id = 'fleetTemplateEditor';
    const setup = node('section', null, 'panel tm-stack');
    setup.append(node('h2', template ? 'Edit Template' : 'New Template'),
      row(input('Template name', {value:draft.title, required:true, maxLength:100}, value => { draft.title = value; }),
        select('Destination', Object.entries(destinations), draft.destination, value => { draft.destination = value; })));
    const fieldHost = node('section', null, 'panel tm-stack');
    const columnHost = node('section', null, 'panel tm-stack');
    const sharing = node('fieldset', null, 'panel tm-stack');
    sharing.append(node('legend','File access'),node('p','Fleet Admin and Office Officials can manage the template. These permissions apply to its saved files.', 'muted'));
    const accessGrid = node('div', null, 'tm-access');
    for (const [permission, label] of Object.entries(permissions)) {
      const initial = draft.use_permissions.includes(permission) ? 'use' : draft.view_permissions.includes(permission) ? 'view' : '';
      accessGrid.append(select(label, [['','No access'],['view','View files'],['use','View and create files']], initial, value => {
        draft.use_permissions = draft.use_permissions.filter(item => item !== permission);
        draft.view_permissions = draft.view_permissions.filter(item => item !== permission);
        if (value === 'use') draft.use_permissions.push(permission);
        if (value === 'view') draft.view_permissions.push(permission);
      }));
    }
    sharing.append(accessGrid);
    const {fields,columns} = draft.definition;

    function renderColumns() {
      columnHost.replaceChildren(node('h2','File List'));
      const choices = columns.map(column => [column.id,column.label]);
      const sort = select('Sort by', [['created_at','Recently saved'],['title','File name'],...choices], draft.definition.sort,
        value => { draft.definition.sort = value; });
      const group = select('Group by', [['','No grouping'],...choices], draft.definition.group,
        value => { draft.definition.group = value; });
      for (const [index,column] of columns.entries()) {
        const field = fields.find(item => item.id === column.id);
        if (!field) continue;
        const update = () => renderColumns();
        const label = input('Column label for ' + (field.label || fieldTypes[field.type]), {value:column.label, required:true, maxLength:60},
          value => {
            column.label = value;
            for (const control of [sort,group]) {
              [...control.querySelector('select').options].find(option => option.value === column.id).textContent = value;
            }
          });
        label.querySelector('label').dataset.tmColumnField = field.id;
        columnHost.append(row(label,
          ...movement(columns,index,column.label || 'column',update),
          button('Remove column', () => {
            columns.splice(index,1);
            if (draft.definition.sort === column.id) draft.definition.sort = 'created_at';
            if (draft.definition.group === column.id) draft.definition.group = '';
            update();
          })
        ));
      }
      const remaining = fields.filter(field => field.type !== 'heading' && !columns.some(column => column.id === field.id));
      if (remaining.length) {
        const add = select('Add a list column', [['','Choose a field'],...remaining.map(field =>
          [field.id,field.label || fieldTypes[field.type]])], '', value => {
          const field = remaining.find(item => item.id === value);
          if (field) columns.push({id:field.id,label:(field.label.trim() || fieldTypes[field.type]).slice(0,60)});
          renderColumns();
        });
        add.querySelector('select').dataset.tmAddColumn = '';
        columnHost.append(add);
      }
      columnHost.append(row(sort,group));
    }

    function renderFields() {
      fieldHost.replaceChildren(node('h2','Form Fields'));
      for (const [index,field] of fields.entries()) {
        const block = node('fieldset', null, 'tm-field-block');
        const heading = node('legend',fieldTypes[field.type]);
        block.append(heading,input(field.type === 'heading' ? 'Heading text' : 'Field label',
          {value:field.label, required:true, maxLength:80}, value => {
            field.label = value;
            const text = value || fieldTypes[field.type];
            const choices = [...fieldHost.querySelectorAll('select option'),...columnHost.querySelectorAll('[data-tm-add-column] option')];
            for (const choice of choices) if (choice.value === field.id) choice.textContent = text;
            const label = [...columnHost.querySelectorAll('[data-tm-column-field]')].find(item => item.dataset.tmColumnField === field.id);
            if (label) label.textContent = 'Column label for ' + text;
          }));
        if (field.type !== 'heading') block.append(row(
          select('Width', [['full','Full width'],['half','Half width'],['third','One third']], field.width,
            value => { field.width = value; }),
          ...(field.type === 'calculation' || field.type === 'checkbox' ? [] :
            [input('Required', {type:'checkbox', checked:field.required}, value => { field.required = value; })])
        ));
        if (field.type === 'calculation') {
          const candidates = fields.slice(0,index).filter(item => numericTypes.has(item.type));
          const numeric = candidates.map(item => [item.id,item.label || fieldTypes[item.type]]);
          block.append(row(
            select('First value', [['','Choose a field'],...numeric], field.left, value => { field.left = value; }),
            select('Operation',Object.entries(operations),field.operation,value => { field.operation = value; }),
            select('Second value', [['constant','Fixed number'],...numeric], field.right, value => { field.right = value; renderFields(); })
          ));
          if (field.right === 'constant') block.append(input('Fixed number', {type:'number', step:'any', value:field.constant ?? ''},
            value => { field.constant = value; }));
          block.append(input('Display as money', {type:'checkbox', checked:field.currency}, value => { field.currency = value; }));
        }
        const refresh = () => { renderFields(); renderColumns(); };
        block.append(row(...movement(fields,index,field.label || fieldTypes[field.type],refresh),
          button('Remove field', () => {
            fields.splice(index,1);
            const column = columns.findIndex(item => item.id === field.id);
            if (column >= 0) columns.splice(column,1);
            if (draft.definition.sort === field.id) draft.definition.sort = 'created_at';
            if (draft.definition.group === field.id) draft.definition.group = '';
            refresh();
          })));
        fieldHost.append(block);
      }
      if (fields.length < 40) fieldHost.append(select('Add a field', [['','Choose a field type'],...Object.entries(fieldTypes)], '', type => {
        if (!type) return;
        fields.push({id:crypto.randomUUID(),type,label:'',width:'full',
          ...(type === 'calculation' ? {operation:'multiply',right:'constant',currency:true} : {})});
        renderFields();
        renderColumns();
        [...fieldHost.querySelectorAll('.tm-field-block')].at(-1)?.querySelector('input')?.focus();
      }));
    }

    editor.addEventListener('submit', async event => {
      event.preventDefault();
      if (!active(context,view) || submit.disabled || !editor.reportValidity()) return;
      const title = draft.title.trim();
      try { validate(title,draft.definition); }
      catch (error) { message(error.message,true); return; }
      submit.disabled = true;
      message('Saving template…');
      const changes = {title, destination:draft.destination, definition:draft.definition,
        view_permissions:draft.view_permissions, use_permissions:draft.use_permissions};
      try {
        const table = supabaseClient.from('fleet_document_templates');
        const query = template ? table.update(changes).eq('fleet_id',context.fleet).eq('id',template.id).eq('version',template.version)
          : table.insert({...changes,id:draft.id,fleet_id:context.fleet});
        const {data,error} = await query.select('*').maybeSingle();
        let saved = data;
        if (error && !template) saved = (await supabaseClient.from('fleet_document_templates').select('*')
          .eq('fleet_id',context.fleet).eq('id',draft.id).maybeSingle()).data;
        if (error && !saved) throw error;
        if (!saved) throw Error('This template changed. Go back and refresh the template list.');
        if (!active(context,view)) return;
        context.templates = [...context.templates.filter(item => item.id !== saved.id),saved].sort((a,b) => a.title.localeCompare(b.title));
        await openFiles(context,saved);
      } catch (error) {
        if (active(context,view)) message(error.message || 'Could not save the template.',true);
      } finally { submit.disabled = false; }
    });
    renderFields();
    renderColumns();
    editor.append(setup,fieldHost,columnHost,sharing);
    body.append(header,editor);
  }

  function sharingInfo(template, file) {
    const group = node('details', null, 'panel tm-sharing');
    group.append(node('summary', file ? 'Who can access this file' : 'Template and file access'),
      node('p','Fleet Admin and Office Officials can manage the template and access its files.'));
    const view = Object.keys(permissions).filter(key => template.view_permissions.includes(key) || template.use_permissions.includes(key));
    const use = Object.keys(permissions).filter(key => template.use_permissions.includes(key));
    if (view.length) group.append(node('p','Can view files · ' + view.map(key => permissions[key]).join(', ')));
    if (use.length && !file) group.append(node('p','Can create files · ' + use.map(key => permissions[key]).join(', ')));
    return group;
  }

  async function openFiles(context, template) {
    const view = setView(context, {type:'files',template,files:[]});
    const actions = row(button('Back to templates', () => catalogue(context)));
    if (context.manage) actions.append(button('Edit template', () => edit(context,template)));
    if (canCreate(context,template)) actions.append(button('New File', () => fill(context,template), true));
    const heading = node('div',null,'tm-stack');
    heading.append(node('p',destinations[template.destination],'tm-category'),node('h2',template.title));
    const search = input('Search files', {type:'search', placeholder:'File name or visible field value'}, () => paintFiles());
    const table = node('div',null,'tm-file-list');
    const more = button('Load older files', () => void load());
    more.hidden = true;
    body.append(actions,heading,sharingInfo(template),search,table,more);
    await load();

    function paintFiles() {
      const {columns,fields,sort,group} = template.definition;
      const matched = new Map(fields.map(field => [field.id,field]));
      const validColumns = columns.filter(column => matched.has(column.id));
      const get = (file,key) => listValue(matched.get(key), file.field_values[key]);
      const shown = (file,key) => display(matched.get(key),file.field_values[key]);
      const query = search.querySelector('input').value.toLocaleLowerCase().trim();
      const files = view.files.filter(file => !query || [file.title,...validColumns.map(column => shown(file,column.id))]
        .some(value => value.toLocaleLowerCase().includes(query))).sort((a,b) => {
          if (sort === 'created_at') return b.created_at.localeCompare(a.created_at);
          if (sort === 'title' || !matched.has(sort)) return a.title.localeCompare(b.title);
          const left = get(a,sort), right = get(b,sort);
          const compare = typeof left === 'number' && typeof right === 'number' ? left - right
            : String(left ?? '').localeCompare(String(right ?? ''),undefined,{numeric:true});
          return compare || a.title.localeCompare(b.title);
        });
      if (!files.length) { table.replaceChildren(node('p', query ? 'No loaded files match your search.' : 'No saved files yet.', 'muted')); return; }
      const grid = node('table', null, 'table');
      const caption = node('caption','Files for ' + template.title,'tm-visually-hidden');
      const header = node('tr');
      for (const label of ['File',...validColumns.map(column => column.label),'Saved']) {
        const cell = node('th',label);
        cell.scope = 'col';
        header.append(cell);
      }
      grid.append(caption,node('thead'));
      grid.tHead.append(header);
      const sections = new Map();
      for (const file of files) {
        const key = group && matched.has(group) ? shown(file,group) : '';
        if (!sections.has(key)) sections.set(key,[]);
        sections.get(key).push(file);
      }
      for (const [key,records] of sections) {
        const rows = node('tbody');
        if (key) {
          const title = node('th',key,'tm-file-group');
          title.scope = 'rowgroup';
          title.colSpan = validColumns.length + 2;
          const line = node('tr');
          line.append(title);
          rows.append(line);
        }
        for (const file of records) {
          const line = node('tr');
          const link = node('td');
          link.append(button(file.title, () => void openRecord(context,view,file.id)));
          line.append(link,...validColumns.map(column => node('td',shown(file,column.id))),node('td',dateTime.format(new Date(file.created_at))));
          rows.append(line);
        }
        grid.append(rows);
      }
      table.replaceChildren(grid);
    }

    async function load() {
      if (!active(context,view) || more.disabled) return;
      more.disabled = true;
      message('Loading files…');
      try {
        const {data,error} = await supabaseClient.from('fleet_template_files')
          .select('id,title,field_values,created_at,template_version')
          .eq('fleet_id',context.fleet).eq('template_id',template.id)
          .order('created_at',{ascending:false}).order('id',{ascending:false})
          .range(view.files.length,view.files.length + pageSize - 1);
        if (error) throw error;
        if (!active(context,view)) return;
        view.files.push(...data);
        more.hidden = data.length < pageSize;
        message(more.hidden ? '' : view.files.length + ' files loaded.');
        paintFiles();
      } catch (error) {
        if (active(context,view)) {
          message(error.message || 'Could not load files. Try again.',true);
          more.textContent = 'Retry loading files';
          more.hidden = false;
        }
      } finally { more.disabled = false; }
    }
  }

  function lineItems(onChange) {
    const host = node('div',null,'tm-stack');
    const lines = node('div',null,'tm-stack');
    const total = node('strong');
    const controls = [];
    const add = button('Add line item', () => {
      const line = row();
      const index = controls.length + 1;
      const description = input('Description', {required:true, maxLength:120});
      const quantity = input('Quantity', {type:'number', step:'0.0001', min:'0.0001', max:'1000000', value:'1', required:true});
      const rate = input('Unit price ($)', {type:'number', step:'0.01', min:'-1000000', max:'1000000', required:true});
      const detail = () => ({description:description.querySelector('input').value.trim(),
        quantity:number(quantity.querySelector('input').value), rate:amount(rate.querySelector('input').value)});
      controls.push(detail);
      line.append(description,quantity,rate,button('Remove item ' + index, () => {
        controls.splice(controls.indexOf(detail),1);
        line.remove();
        add.disabled = false;
        onChange();
      }));
      lines.append(line);
      description.querySelector('input').focus();
      add.disabled = controls.length >= 20;
      onChange();
    });
    host.append(lines,row(add,total));
    return {host,read:() => controls.map(read => read()), total};
  }

  function timedField(field, change, tickers) {
    const host = node('div',null,'tm-timed');
    const output = node('output');
    let captured = null;
    if (field.type === 'clock') {
      const tick = () => { output.textContent = captured ? display(field,captured) : new Date().toLocaleTimeString(); };
      host.append(output,button('Capture time', () => { captured = new Date().toISOString(); tick(); change(); }));
      tickers.push(tick);
      return {host,read:() => captured};
    }
    let seconds = 0;
    let started;
    const elapsed = () => seconds + (started === undefined ? 0 : (performance.now() - started) / 1000);
    const tick = () => { output.textContent = duration(elapsed()); };
    const toggle = button('Start timer', () => {
      if (started === undefined) {
        started = performance.now();
        toggle.textContent = 'Stop timer';
      } else {
        seconds = elapsed();
        started = undefined;
        toggle.textContent = 'Resume timer';
      }
      captured = true;
      tick();
      change();
    });
    host.append(output,toggle,button('Reset timer', () => {
      started = undefined;
      seconds = 0;
      captured = null;
      toggle.textContent = 'Start timer';
      tick();
      change();
    }));
    tickers.push(tick);
    return {host,read:() => captured ? Math.floor(elapsed()) : null};
  }

  function fill(context,template) {
    const view = setView(context,{type:'fill'});
    const fileId = crypto.randomUUID();
    const actions = row(button('Back to files', () => void openFiles(context,template)));
    const form = node('form',null,'panel tm-stack');
    form.append(node('h2',template.title),input('File name', {required:true, maxLength:120}));
    const fields = template.definition.fields;
    const layout = node('div',null,'tm-form-grid');
    const readers = new Map();
    const totals = new Map();
    const calculated = new Map();
    const tickers = [];
    const submit = node('button','Save File','primary-btn');
    submit.type = 'submit';
    for (const field of fields) {
      const container = node('div',null,'tm-width-' + (field.type === 'heading' ? 'full' : field.width));
      if (field.type === 'heading') container.append(node('h3',field.label));
      else if (field.type === 'calculation') {
        const value = node('output','—','tm-calculated');
        calculated.set(field.id,value);
        container.append(node('strong',field.label),value);
      } else if (field.type === 'items' || field.type === 'clock' || field.type === 'timer') {
        const widget = field.type === 'items' ? lineItems(update) : timedField(field,update,tickers);
        readers.set(field.id,widget.read);
        if (widget.total) totals.set(field.id,widget.total);
        container.append(node('strong',field.label),widget.host);
      } else {
        const control = node(field.type === 'notes' ? 'textarea' : 'input');
        if (field.type !== 'notes') control.type = ['currency','number'].includes(field.type) ? 'number' : field.type;
        control.required = Boolean(field.required);
        if (control.type === 'number') Object.assign(control, {step:field.type === 'currency' ? '0.01' : 'any',min:'-1000000000000',max:'1000000000000'});
        else control.maxLength = field.type === 'notes' ? 2000 : 200;
        readers.set(field.id,() => control.type === 'checkbox' ? control.checked : control.type === 'number'
          ? (field.type === 'currency' ? amount(control.value) : number(control.value)) : control.value.trim() || null);
        container.append(labelled(field.label,control));
      }
      layout.append(container);
    }
    form.addEventListener('input',update);
    form.append(layout,row(submit));
    body.append(actions,form);
    if (tickers.length) {
      const tick = () => { tickers.forEach(callback => callback()); update(); };
      tick();
      const interval = window.setInterval(() => {
        if (active(context,view)) tick();
        else window.clearInterval(interval);
      },1000);
    }
    function update() {
      const values = calculate(fields,Object.fromEntries([...readers].map(([key,read]) => [key,read()])));
      for (const field of fields) {
        if (calculated.has(field.id)) calculated.get(field.id).textContent = display(field,values[field.id]);
        if (totals.has(field.id)) totals.get(field.id).textContent = 'Total ' + display(field,values[field.id]);
      }
      return values;
    }
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (!active(context,view) || submit.disabled || !form.reportValidity()) return;
      const title = form.querySelector('input').value.trim();
      if (!title) { message('Enter a file name.',true); return; }
      const values = update();
      const missing = fields.find(field => field.required &&
        (values[field.id] == null || field.type === 'items' && !values[field.id].length));
      if (missing) { message('Fill in ' + missing.label + ' before saving.',true); return; }
      if (fields.some(field => field.type === 'items' && values[field.id].some(item => !item.description))) {
        message('Enter a description for each line item.',true);
        return;
      }
      submit.disabled = true;
      message('Saving file…');
      try {
        const {error} = await supabaseClient.from('fleet_template_files').insert({
          id:fileId,fleet_id:context.fleet,template_id:template.id,template_version:template.version,title,field_values:values
        });
        if (error) {
          const {data:saved} = await supabaseClient.from('fleet_template_files').select('id')
            .eq('fleet_id',context.fleet).eq('id',fileId).maybeSingle();
          if (!saved) throw error;
        }
        if (!active(context,view)) return;
        showToast('File saved.');
        await openFiles(context,template);
      } catch (error) {
        if (active(context,view)) message(error.message || 'Could not save the file.',true);
      } finally { submit.disabled = false; }
    });
  }

  async function openRecord(context,list,id) {
    const view = setView(context,{type:'record'});
    const back = () => void openFiles(context,list.template);
    const actions = row(button('Back to files',back));
    body.append(actions);
    message('Loading file…');
    try {
      const [{data:file,error},{data:access,error:accessError}] = await Promise.all([
        supabaseClient.from('fleet_template_files').select('*').eq('fleet_id',context.fleet).eq('id',id).single(),
        supabaseClient.from('fleet_document_templates').select('view_permissions,use_permissions')
          .eq('fleet_id',context.fleet).eq('id',list.template.id).single()
      ]);
      if (error || accessError) throw error || accessError;
      if (!active(context,view)) return;
      const source = node('article',null,'panel tm-stack');
      const snapshot = file.template_snapshot;
      source.append(node('h2',file.title),node('p',snapshot.title + ' · Version ' + file.template_version + ' · ' +
        destinations[snapshot.destination], 'muted'),node('p','Saved ' + dateTime.format(new Date(file.created_at)) +
        (file.created_by === currentUser.id ? ' by you' : ''),'muted'));
      const fields = node('div',null,'tm-form-grid');
      for (const field of snapshot.definition.fields) {
        const block = node('section',null,'tm-width-' + (field.type === 'heading' ? 'full' : field.width));
        if (field.type === 'heading') block.append(node('h3',field.label));
        else {
          const value = file.field_values[field.id];
          block.append(node('h3',field.label));
          if (field.type === 'items' && Array.isArray(value)) {
            for (const item of value) block.append(node('p',
              item.description + ' · ' + item.quantity + ' × ' + money.format(item.rate) + ' · ' + money.format(lineTotal(item))));
          }
          block.append(node('p',display(field,value),'tm-file-value'));
        }
        fields.append(block);
      }
      source.append(fields);
      body.append(source,sharingInfo(access,file));
      const save = button('Download PDF', () => void reportPdf.save(source,file.title,save));
      actions.append(save);
      message();
    } catch (error) {
      if (active(context,view)) message(error.message || 'Could not open the file.',true);
    }
  }

  newButton.addEventListener('click', () => { if (session && active(session)) edit(session); });
  refreshButton.addEventListener('click', () => { if (session && active(session)) void reload(session); });
  return { open, openRequested, reset };
})();
