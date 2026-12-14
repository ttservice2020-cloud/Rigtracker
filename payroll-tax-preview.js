const payrollTaxPreview = (() => {
  'use strict';
  const dialog = document.getElementById('payrollTaxDialog');
  const title = document.getElementById('payrollTaxTitle');
  const body = document.getElementById('payrollTaxBody');
  const status = document.getElementById('payrollTaxStatus');
  const currency = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD' });
  const wageBases = [
    ['federalWages', 'Federal income tax wages'],
    ['stateWages', 'State income tax wages'],
    ['localWages', 'Local income tax wages'],
    ['socialSecurityWages', 'Social Security wages'],
    ['medicareWages', 'Medicare wages']
  ];
  const historyFields = [
    ['gross','Gross pay'],
    ['deductions','Total taxes and deductions'],
    ['federalWages','Federal taxable wages'],
    ['socialSecurityYtd','Social Security wages'],
    ['medicareYtd','Medicare wages'],
    ['supplementalYtd','Federal taxable supplemental pay'],
    ['futaYtd','FUTA covered wages'],
    ['sutaYtd','State UI covered wages']
  ];
  const money = amount => Math.round((amount + Number.EPSILON) * 100) / 100;
  const hasAmount = amount => Number.isFinite(amount);
  const contractorTaxTreatment = '1099_nec';
  let session;

  function element(tag, content, className) {
    const node = document.createElement(tag);
    if (content != null) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function button(label, handler, variant = 'outline') {
    const node = element('button', label, variant);
    node.type = 'button';
    if (handler) node.addEventListener('click', handler);
    return node;
  }

  function field(name, label, options = {}) {
    const wrapper = element('div', '', 'field payroll-tax-field');
    const caption = element('label', label);
    const input = element(options.choices ? 'select' : 'input');
    input.name = name;
    input.id = 'payroll-tax-' + name;
    caption.htmlFor = input.id;
    if (options.choices) {
      input.replaceChildren(...options.choices.map(([value, text]) => new Option(text, value)));
    } else {
      input.type = options.type || 'number';
      if (input.type === 'number') {
        input.min = options.min ?? 0;
        input.max = options.max ?? 100000000;
        input.step = options.step ?? '0.01';
      }
      if (input.type === 'text') input.maxLength = options.maxLength ?? 100;
      if (input.type === 'url') {
        input.maxLength = 400;
        input.pattern = 'https://[^\\s]+';
      }
      if (input.type === 'date') {
        input.min = '2020-01-01';
        input.max = '2100-12-31';
      }
    }
    input.required = options.required ?? input.type !== 'checkbox';
    if (input.type === 'checkbox') input.checked = Boolean(options.value);
    else input.value = options.value ?? '';
    wrapper.append(caption, input);
    return wrapper;
  }

  function grid(...fields) {
    const node = element('div', '', 'payroll-tax-grid');
    node.append(...fields);
    return node;
  }

  function fieldset(label, ...children) {
    const node = element('fieldset', '', 'payroll-tax-group');
    node.append(element('legend', label), ...children);
    return node;
  }

  function message(content, error = false) {
    status.textContent = content;
    status.classList.toggle('dispatch-form-issues', error);
  }

  function today() {
    const date = new Date();
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0,10);
  }

  function active(context) {
    return session === context && dialog.open && currentUser === context.user;
  }

  async function request(context, action, date, options = {}) {
    const { data, error } = await supabaseClient.rpc('payroll_tax_profile', {
      action, target_fleet:context.fleet, target_kind:context.kind, target_reference:context.reference,
      as_of:date, ...options
    });
    if (error) throw error;
    return data;
  }

  async function checkHistory(context, date, parameters = {}) {
    const { data, error } = await supabaseClient.rpc('payroll_paid_check_history', {
      action:'read', target_fleet:context.fleet, target_kind:context.kind, target_reference:context.reference,
      pay_date:date, ...parameters
    });
    if (error) throw error;
    return data;
  }

  function defaults(date) {
    const year = Number(date.slice(0,4));
    return {
      state:'', periods:52, federalForm:'current', filingStatus:'single', multipleJobs:false, legacyAllowances:0,
      credits:0, otherIncome:0, deductions:0, federalExtra:0, federalExemptYear:year,
      stateTreatment:'regular', stateExemptYear:year, stateExtra:0, locality:'unverified',
      localityName:'', localExtra:0, localTaxes:[], elections:{}
    };
  }

  function electionFields(state, elections) {
    const definitions = payrollTaxRules.baseFields[state] || [];
    const makeField = ([key, label, choices, format]) => field(key, label, {
      choices, value:elections[key] ?? (key === 'azRate' ? 2 : choices ? choices[0][0] : 0),
      step:format === 'percent' ? '0.0001' : format === 'money' ? '0.01' : 1,
      max:format === 'percent' ? 100 : format === 'money' ? 100000000 : 99
    });
    if (state !== 'KS') return definitions.map(makeField);

    const personalAndSpouse = elections.ksPersonal ?? 0;
    const spouseAllowance = elections.ksSpouse ?? Math.max(0,personalAndSpouse - 1);
    const [rate, personal, spouse, head, dependents] = definitions.map(definition => {
      if (definition[0] === 'ksPersonal') return field('ksSelfAllowance','K-4 line B · personal allowance',{
        choices:[[0,'0'],[1,'1']],value:personalAndSpouse - spouseAllowance
      });
      const entry = makeField(definition);
      if (definition[0] === 'ksSpouse') entry.querySelector('select').value = spouseAllowance;
      return entry;
    });
    const certificateOnly = field('ksCertificateOnly','Enter total from the signed K-4',{
      type:'checkbox',value:Object.hasOwn(elections,'ksCertificateAllowances') || !Object.hasOwn(elections,'ksPersonal')
    });
    const certificateTotal = field('ksCertificateAllowances','K-4 certificate line 4 · total allowances',{
      value:elections.ksCertificateAllowances ?? personalAndSpouse + (elections.ksHeadOfHousehold ?? 0) + (elections.ksAllowances ?? 0),
      step:1,max:101
    });
    const total = element('output');
    total.id = 'payroll-tax-ksTotalAllowances';
    const label = element('label','K-4 line F / certificate line 4 · total allowances');
    label.htmlFor = total.id;
    const summary = element('div','','field');
    summary.append(label,total);
    const worksheet = fieldset('Personal Allowance Worksheet',grid(personal,spouse,head,dependents,summary));
    const [personalInput, spouseInput, headInput, dependentInput] = worksheet.querySelectorAll('select,input');
    const rateInput = rate.querySelector('select');
    const certificateToggle = certificateOnly.querySelector('input');
    const certificate = fieldset('Kansas K-4',certificateOnly,grid(rate,certificateTotal),worksheet);
    total.setAttribute('for',[personalInput,spouseInput,headInput,dependentInput].map(input => input.id).join(' '));
    function update() {
      const personalClaims = Number(personalInput.value) + Number(spouseInput.value);
      const headClaim = Number(headInput.value);
      total.value = personalClaims + headClaim + Number(dependentInput.value);
      const direct = certificateToggle.checked;
      visible(certificateTotal,direct);
      worksheet.hidden = worksheet.disabled = direct;
      headInput.setCustomValidity(headClaim === 2 && (rateInput.value !== 'single' || personalClaims !== 0)
        ? 'For head of household, select Single on line A and enter 0 on lines B and C.' : '');
    }
    certificate.addEventListener('input',update);
    certificate.addEventListener('change',update);
    update();
    return [certificate];
  }

  function localityOptions(state) {
    const options = [['unverified','Needs review'], ['none','No local income tax applies'],
      ['configured','Use saved local taxes']];
    if (state === 'KY') options.push(...Object.entries(payrollTaxRules.kentuckyLocalities).map(([key,[label]]) => [key,label]));
    if (state === 'NY') options.push(['newYorkCity','New York City · resident'],
      ['yonkersResident','Yonkers · resident'], ['yonkersNonresident','Yonkers · nonresident']);
    if (state === 'MD') options.push(...Object.entries(payrollTaxRules.marylandLocalities)
      .map(([key,[name]]) => [key,name]));
    if (state === 'IN') options.push(...payrollTaxRules.indianaCounties.map(([code, name]) => ['in:' + code, name + ' County']));
    if (state === 'OH') options.push(...Object.entries(payrollTaxRules.ohioDistricts)
      .sort(([first],[second]) => first.localeCompare(second))
      .map(([code,[name]]) => ['oh:' + code, code + ' · ' + name]));
    if (state === 'PA') options.push(['philadelphiaResident','Philadelphia · resident'],
      ['philadelphiaNonresident','Philadelphia · nonresident']);
    return options;
  }

  function visible(row, show) {
    row.hidden = !show;
    row.querySelector('input, select').disabled = !show;
  }

  function localTaxFields(onChange) {
    const container = element('div');
    const list = element('div', '', 'payroll-tax-local-list');
    const add = button('Add Local Tax', () => addRow({}));
    let nextId = 0;

    function addRow(tax) {
      const id = 'localTax' + nextId++;
      const name = field(id + 'Name','Local tax name',{ type:'text',value:tax.name });
      const method = field(id + 'Method','Calculation method',{
        choices:[['rate','Percent of local taxable wages'],['fixed','Fixed amount per check']],value:tax.method || 'rate'
      });
      const amount = field(id + 'Amount','Rate (%)',{
        step:'0.0001',max:100,value:tax.value
      });
      const source = field(id + 'Source','Source URL (optional)',{
        type:'url',required:false,value:tax.source
      });
      const remove = button('Remove',() => {
        row.remove();
        add.disabled = false;
        onChange();
      });
      remove.setAttribute('aria-label','Remove local tax');
      const row = element('div', '', 'payroll-tax-local-item');
      row.append(grid(name,method,amount,source),remove);
      const inputs = Object.fromEntries([name,method,amount,source].map(field => {
        const input = field.querySelector('input,select');
        return [input.name.slice(id.length).toLowerCase(),input];
      }));
      row.read = () => ({
        name:inputs.name.value.trim(), method:inputs.method.value,
        value:inputs.amount.valueAsNumber, source:inputs.source.value.trim()
      });
      function configureAmount() {
        const fixed = inputs.method.value === 'fixed';
        amount.querySelector('label').textContent = fixed ? 'Amount per check ($)' : 'Rate (%)';
        inputs.amount.max = fixed ? '100000000' : '100';
        inputs.amount.step = fixed ? '0.01' : '0.0001';
      }
      inputs.method.addEventListener('change',configureAmount);
      configureAmount();
      list.append(row);
      add.disabled = list.children.length >= 12;
      onChange();
    }

    function set(taxes) {
      list.replaceChildren();
      add.disabled = false;
      taxes.forEach(addRow);
      onChange();
    }
    container.append(list,add);
    return { container, set, read:() => Array.from(list.children,row => row.read()) };
  }

  function showSettings(context, date, saved) {
    const settings = { ...defaults(date), ...saved?.settings };
    const classify = context.kind === 'hr_driver';
    title.textContent = classify ? 'Tax Form & Classification' : 'Withholding Forms & Elections';
    const form = element('form');
    const classification = field('taxTreatment','Tax form for pay',{
      value:settings.taxTreatment || 'w2',choices:[['w2','W-2 Employee (W-4)'],[contractorTaxTreatment,'1099-NEC Contractor (W-9)']]
    });
    const confirmed = field('classificationVerified','I verified this driver is an independent contractor for these payments.',{
      type:'checkbox',required:true,value:settings.classificationVerified
    });
    const effective = field('effective',classify ? 'Tax form effective on' : 'Elections effective on',{ type:'date',value:date });
    const periods = field('periods','Pay frequency',{ choices:Object.entries(payrollTaxRules.periods),value:settings.periods });
    const formMode = field('federalForm', 'Federal withholding form', {
      value:settings.federalForm, choices:[
        ['current','Form W-4 (2020 or later)'], ['legacy','Form W-4 (2019 or earlier)'],
        ['exempt','Exempt from federal income tax withholding'], ['special','Special federal treatment · review required']
      ]
    });
    const federalStatus = field('filingStatus', 'Federal filing status', { value:settings.filingStatus, choices:[
      ['single','Single or married filing separately'], ['married','Married filing jointly'], ['head','Head of household']
    ] });
    const multipleJobs = field('multipleJobs','W-4 Step 2(c) multiple jobs box is checked', { type:'checkbox',value:settings.multipleJobs });
    const federalNumbers = [
      ['credits','W-4 Step 3 annual credits'],
      ['otherIncome','W-4 Step 4(a) other income'],
      ['deductions','W-4 Step 4(b) deductions']
    ].map(([key,label]) => field(key,label,{ value:settings[key] }));
    const legacy = field('legacyAllowances', 'Number of allowances (older W-4)', { value:settings.legacyAllowances, step:1,max:99 });
    const federalExtra = field('federalExtra','Federal extra withholding per check', { value:settings.federalExtra });
    const federalYear = field('federalExemptYear','Federal exemption tax year', { value:settings.federalExemptYear,step:1,min:2020,max:2100 });
    const state = field('state','Withholding state', {
      value:settings.state, choices:[['','Select state'], ...Object.entries(payrollTaxRules.states).map(([code,[name]]) => [code,name])]
    });
    const treatment = field('stateTreatment','State withholding treatment', { value:settings.stateTreatment, choices:[
      ['regular','Regular withholding'], ['exempt','Verified state exemption'], ['review','Special state treatment · review required']
    ] });
    const stateYear = field('stateExemptYear','State exemption tax year', { value:settings.stateExemptYear,step:1,min:2020,max:2100 });
    const stateExtra = field('stateExtra','State extra withholding per check', { value:settings.stateExtra });
    const stateFields = grid(state,treatment,stateYear,stateExtra);
    const dynamic = grid();
    const stateNotice = element('p', '', 'muted');
    const local = field('locality','Applicable local tax', { choices:localityOptions(settings.state),value:settings.locality });
    const localLabel = field('localityName','Local jurisdiction to review (optional)', {
      value:settings.localityName, type:'text', required:false
    });
    const localExtra = field('localExtra','Additional local withholding per check', { value:settings.localExtra });

    const localLookup = element('p','','muted');
    const localTaxes = localTaxFields(() => {
      if (inputs.locality.value === 'none' && localTaxes.read().length) inputs.locality.value = 'configured';
    });
    const save = button('Save Tax Information', null, 'primary-btn');
    save.type = 'submit';
    const actions = element('div', '', 'dispatch-actions');
    actions.append(save);
    const forms = element('section', '', 'payroll-tax-group withholding-forms');

    const wageForms = element('div');
    const contractorForms = element('div');
    forms.append(wageForms,contractorForms);
    const wageFields = element('fieldset');
    wageFields.style.cssText = 'margin:0;padding:0;border:0;min-width:0';
    wageFields.append(...(classify ? [periods] : []),
      fieldset('Federal', grid(formMode,federalStatus), multipleJobs, grid(...federalNumbers,legacy,federalExtra,federalYear)),
      fieldset('State', stateFields, dynamic, stateNotice),
      fieldset('County and city', grid(local,localLabel,localExtra),
        localLookup,
        localTaxes.container)
    );
    form.append(grid(...(classify ? [classification,effective] : [effective,periods])),
      ...(classify ? [confirmed] : []),wageFields,actions);
    body.replaceChildren(
      element('p',context.name,'payroll-tax-person'),
      element('p',saved ? 'Loaded elections effective ' + saved.effective_on + '. Choose the date these settings take effect.'
        : classify ? 'Choose the tax form that applies to this driver’s payments.' : 'Copy the withholding elections from the employee’s current forms.', 'muted'),
      ...(classify ? [form,forms] : [forms,form])
    );
    if (context.kind !== 'office') {
      const note = element('p','Use the residence jurisdiction for drivers covered by the interstate motor-carrier withholding rule. ','muted');
      const link = element('a','49 U.S.C. § 14503');
      link.href = 'https://uscode.house.gov/us/usc/t49/s14503/';
      link.target = '_blank';
      link.rel = 'noopener';
      note.append(link);
      wageFields.prepend(note);
    }
    const inputs = form.elements;
    const number = (field, fallback) => inputs[field].disabled ? fallback : inputs[field].valueAsNumber;

    function syncFederal() {
      const mode = inputs.federalForm.value;
      const isCurrent = mode === 'current';
      const isLegacy = mode === 'legacy';
      visible(federalStatus,isCurrent || isLegacy);
      const head = inputs.filingStatus.querySelector('[value="head"]');
      head.disabled = isLegacy;
      if (isLegacy && head.selected) inputs.filingStatus.value = 'single';
      visible(multipleJobs,isCurrent);
      federalNumbers.forEach(row => visible(row,isCurrent));
      visible(legacy,isLegacy);
      visible(federalExtra,isCurrent || isLegacy);
      visible(federalYear,mode === 'exempt');
    }

    const contractorMode = () => classify && inputs.taxTreatment.value === contractorTaxTreatment;
    function applyElections(elections) {
      const exempt = elections.filingStatus === 'exempt';
      inputs.federalForm.value = exempt ? 'exempt' : 'current';
      syncFederal();
      if (exempt) inputs.federalExemptYear.value = elections.exemptYear;
      else {
        inputs.filingStatus.value = elections.filingStatus;
        inputs.multipleJobs.checked = elections.multipleJobs;
        for (const name of ['credits','otherIncome','deductions','federalExtra']) inputs[name].value = elections[name];
      }
      message('Federal elections loaded. Verify them against the signed form and save with the correct effective date.');
      form.scrollIntoView({block:'start'});
    }

    function syncClassification() {
      const contractor = contractorMode();
      if (classify) visible(confirmed,contractor);
      wageFields.hidden = wageFields.disabled = contractor;
      wageForms.hidden = contractor;
      contractorForms.hidden = !contractor;
      const host = contractor ? contractorForms : wageForms;
      if (!host.childElementCount) void payrollWithholdingForms.mount(host,() => active(context) && host.isConnected,
        contractor ? {...context,mode:'1099'} : context,contractor ? undefined : applyElections);
    }

    function syncLocal() {
      visible(localLabel,inputs.locality.value === 'unverified');
      const code = inputs.locality.value;
      visible(localExtra,code.startsWith('in:') || code.startsWith('md:') || ['newYorkCity','yonkersResident'].includes(code));
    }

    function syncTreatment() {
      const code = inputs.state.value;
      const hasFormula = Object.hasOwn(payrollTaxRules.sources,code) && code !== 'NH';
      const allowsExempt = hasFormula && code !== 'AZ';
      if (!allowsExempt && inputs.stateTreatment.value === 'exempt') inputs.stateTreatment.value = 'regular';
      const regular = inputs.stateTreatment.value === 'regular';
      visible(stateYear,inputs.stateTreatment.value === 'exempt');
      visible(stateExtra,hasFormula && regular);
      treatment.querySelector('[value="exempt"]').disabled = !allowsExempt;
      const coAllowance = inputs.coAllowance;
      if (coAllowance) visible(coAllowance.parentElement,inputs.coStatus.value === 'certificate');
      if (inputs.iaStatus) {
        const legacy = inputs.iaStatus.value.startsWith('old');
        visible(inputs.iaAllowance.parentElement,!legacy);
        visible(inputs.iaLegacyCount.parentElement,legacy);
      }
      if (inputs.arMethod) {
        const lowIncome = inputs.arMethod.value === 'lowIncome';
        visible(inputs.arExemptions.parentElement,!lowIncome);
        visible(inputs.arLowStatus.parentElement,lowIncome);
        visible(inputs.arLowDependents.parentElement,lowIncome);
      }
    }

    function syncState(reset) {
      const code = inputs.state.value;
      dynamic.replaceChildren(...electionFields(code,reset ? {} : settings.elections));
      const kansas = code === 'KS';
      (kansas ? dynamic.firstElementChild : stateFields).append(stateExtra);
      stateExtra.querySelector('label').textContent = kansas
        ? 'K-4 certificate line 5 · additional withholding per check' : 'State extra withholding per check';
      treatment.querySelector('[value="exempt"]').textContent = kansas
        ? 'K-4 certificate line 6 · verified exemption' : 'Verified state exemption';
      inputs.stateTreatment.value = reset ? 'regular' : settings.stateTreatment;
      inputs.stateExtra.value = reset ? '0' : settings.stateExtra;
      inputs.locality.replaceChildren(...localityOptions(code).map(([key,label]) => new Option(label,key)));
      inputs.locality.value = reset ? 'unverified' : settings.locality;
      inputs.localityName.value = reset ? '' : settings.localityName;
      inputs.localExtra.value = reset ? '0' : settings.localExtra;
      localTaxes.set(reset ? [] : settings.localTaxes);
      localLookup.replaceChildren();
      if (code === 'IN') localLookup.textContent = 'Use the applicable Indiana county as of January 1.';
      if (code === 'OH') {
        const finder = element('a','Ohio school district lookup');
        finder.href = payrollTaxRules.sources.ohioFinder;
        finder.target = '_blank';
        finder.rel = 'noopener';
        localLookup.append(finder);
      }
      stateNotice.textContent = '';
      if (code) {
        const link = element('a','Official withholding guidance');
        link.href = payrollTaxRules.sources[code] || payrollTaxRules.states[code][1];
        link.target = '_blank';
        link.rel = 'noopener';
        if (!payrollTaxRules.covers(code)) stateNotice.append('Automatic calculation needs review for this state. ');
        if (code === 'KS') {
          const k4 = element('a','Kansas K-4 worksheet');
          k4.href = 'https://www.ksrevenue.gov/pdf/k-4.pdf';
          k4.target = '_blank';
          k4.rel = 'noopener';
          if (!reset && saved && !Object.hasOwn(settings.elections,'ksSpouse') &&
            !Object.hasOwn(settings.elections,'ksCertificateAllowances')) {
            stateNotice.append('Check previously saved allowances against the worksheet. ');
          }
          stateNotice.append(k4,' · ');
        }
        stateNotice.append(link);
      }
      syncLocal();
      syncTreatment();
    }

    inputs.federalForm.addEventListener('change',syncFederal);
    inputs.state.addEventListener('change',() => syncState(true));
    inputs.stateTreatment.addEventListener('change',syncTreatment);
    dynamic.addEventListener('change',syncTreatment);
    inputs.locality.addEventListener('change',syncLocal);
    syncFederal();
    syncState(false);
    if (classify) inputs.taxTreatment.addEventListener('change',() => {
      if (saved?.effective_on === inputs.effective.value && saved.effective_on < today() &&
        inputs.taxTreatment.value !== (saved.settings.taxTreatment || 'w2')) inputs.effective.value = today();
      syncClassification();
      message('');
    });
    syncClassification();
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (!active(context) || save.disabled) return;
      const effective = inputs.effective.value;
      const contractor = contractorMode();
      const federalForm = inputs.federalForm.value;
      const elections = Object.fromEntries((payrollTaxRules.baseFields[inputs.state.value] || []).map(([key,,choices]) => [
        key, key === 'ksPersonal' ? Number(inputs.ksSelfAllowance.value) + Number(inputs.ksSpouse.value)
          : typeof choices?.[0]?.[0] === 'string' ? inputs[key].value : Number(inputs[key].value)
      ]));
      if (inputs.state.value === 'KS' && inputs.ksCertificateOnly.checked) {
        elections.ksCertificateAllowances = inputs.ksCertificateAllowances.valueAsNumber;
        elections.ksPersonal = elections.ksHeadOfHousehold = elections.ksAllowances = 0;
        delete elections.ksSpouse;
      }
      const savedLocalTaxes = localTaxes.read();
      if (!contractor && (inputs.locality.value === 'configured' && !savedLocalTaxes.length ||
        inputs.locality.value === 'none' && savedLocalTaxes.length)) {
        message('Choose a local tax option that matches the saved local taxes.',true);
        return;
      }
      const payload = contractor ? {taxTreatment:contractorTaxTreatment,classificationVerified:inputs.classificationVerified.checked} : {
        state:inputs.state.value, periods:Number(inputs.periods.value), federalForm,
        filingStatus:inputs.filingStatus.disabled ? 'single' : inputs.filingStatus.value,
        multipleJobs:!inputs.multipleJobs.disabled && inputs.multipleJobs.checked,
        legacyAllowances:number('legacyAllowances',0),
        credits:number('credits',0), otherIncome:number('otherIncome',0), deductions:number('deductions',0),
        federalExtra:number('federalExtra',0), federalExemptYear:number('federalExemptYear',Number(effective.slice(0,4))),
        stateTreatment:inputs.stateTreatment.value, stateExemptYear:number('stateExemptYear',Number(effective.slice(0,4))),
        stateExtra:number('stateExtra',0), locality:inputs.locality.value,
        localityName:inputs.localityName.disabled ? '' : inputs.localityName.value.trim(),
        localExtra:number('localExtra',0), localTaxes:savedLocalTaxes, elections
      };
      save.disabled = true;
      message('Saving…');
      try {
        const record = await request(context,'save',effective,{
          settings:payload, expected_revision:saved?.effective_on === effective ? saved.revision : null
        });
        if (!active(context)) return;
        showSettings(context,effective,record);
        message('Tax information saved effective ' + effective + '.');
      } catch (error) {
        if (active(context)) message(error.message || 'Could not save tax information.',true);
      } finally {
        save.disabled = false;
      }
    });
  }

  function estimateRows(rows) {
    return rows.map(({ name, amount, source }) => {
      const term = element('dt', name);
      if (source) {
        const link = element('a','Source');
        link.href = source;
        link.target = '_blank';
        link.rel = 'noopener';
        link.setAttribute('aria-label',name + ' source');
        term.append(' ',link);
      }
      return [term,element('dd',amount === null ? 'Needs review' : currency.format(amount))];
    }).flat();
  }

  function estimateSection(label,rows) {
    const list = element('dl','','payroll-tax-results');
    list.append(...estimateRows(rows));
    return [element('h3',label),list];
  }

  function ytdSection(totals, year, state) {
    const rows = historyFields.filter(([key]) => hasAmount(totals[key])).map(([key,name]) => ({
      name:key === 'sutaYtd' && state ? name + ' · ' + state : name, amount:totals[key]
    }));
    if (hasAmount(totals.gross) && hasAmount(totals.deductions)) {
      rows.splice(2,0,{name:'Net pay',amount:money(totals.gross - totals.deductions)});
    }
    const section = element('section');
    if (rows.length) section.append(...estimateSection('Year to Date · ' + year,rows));
    else section.append(element('h3','Year to Date · ' + year),
      element('p','No verified payroll totals are available for this pay year.'));
    return section;
  }

  function statementLoadTable(loads, showPay = true) {
    const table = element('table','','payroll-statement-loads');
    const labels = ['PRO','Delivered','Origin','Destination',...(showPay ? ['Load pay'] : [])];
    table.setAttribute('role','table');
    const header = table.createTHead();
    header.setAttribute('role','rowgroup');
    const head = header.insertRow();
    head.setAttribute('role','row');
    for (const caption of labels) {
      const cell = element('th',caption);
      cell.scope = 'col';
      cell.setAttribute('role','columnheader');
      head.append(cell);
    }
    const body = table.createTBody();
    body.setAttribute('role','rowgroup');
    for (const load of loads) {
      const row = body.insertRow();
      row.setAttribute('role','row');
      const values = [load.pro,load.delivered || '—',load.origin,load.destination];
      if (showPay) values.push(hasAmount(load.pay) ? currency.format(load.pay) : '—');
      values.forEach((value,index) => {
        const cell = row.insertCell();
        cell.setAttribute('role','cell');
        if (index) {
          const label = element('span',labels[index],'payroll-load-label');
          label.setAttribute('aria-hidden','true');
          cell.append(label);
        }
        cell.append(element('span',value));
      });
      if (load.hasBol === false) {
        row.dataset.missingBol = 'true';
        row.cells[0].append(element('strong','Signed BOL missing','settlement-missing-bol'));
      }
    }
    return table;
  }

  function additionalPayFromLoads(loads = []) {
    const amounts = new Map();
    for (const load of loads) {
      for (const item of load.otherPay || []) amounts.set(item.name,money((amounts.get(item.name) || 0) + item.amount));
    }
    return [...amounts].map(([name,amount]) => ({name,amount}));
  }

  function statementPages(name, date, details, amounts, totals, state, paid) {
    const statement = element('section','','payroll-statement');
    const loads = Array.isArray(details.loads) ? details.loads : [];
    const daily = hasAmount(details.paidDays);
    const contractor = details.taxTreatment === contractorTaxTreatment;
    const firstPageLimit = 8;
    const continuationLimit = 16;
    const continuationPages = [];
    for (let index = firstPageLimit; index < loads.length; index += continuationLimit) {
      continuationPages.push(loads.slice(index,index+continuationLimit));
    }
    const pageCount = 2 + continuationPages.length;
    function sheet(page, heading) {
      const section = element('article','','payroll-statement-page');
      const label = paid ? 'Paid settlement' : details.draft ? 'Draft settlement' : 'Settlement estimate';
      section.append(element('p','RigTracker Pro · ' + label + ' · Page ' + page + ' of ' + pageCount,'payroll-statement-kicker'),element('h2',heading),
        element('p',[name,date].join(' · '),'payroll-statement-identity'));
      if (details.payPeriod) section.append(element('p','Pay period ' + details.payPeriod,'payroll-statement-identity'));
      return section;
    }
    const pay = sheet(1,'Pay Information');
    if (contractor) pay.append(element('p','1099-NEC contractor pay','payroll-statement-identity'));
    const hours = element('dl','','payroll-tax-results');
    for (const [label,value] of [
      ['Hours worked',hasAmount(details.hours) ? details.hours.toLocaleString('en-US') : ''],
      ['Hourly rate',hasAmount(details.hourlyRate) ? currency.format(details.hourlyRate) : ''],
      ['Days paid',daily ? details.paidDays.toLocaleString('en-US') : ''],
      ['Daily rate',daily && hasAmount(details.dailyRate) ? currency.format(details.dailyRate) : '']
    ]) {
      if (value) hours.append(element('dt',label),element('dd',value));
    }
    if (hours.children.length) pay.append(hours);
    if (loads.length) {
      pay.append(element('h3','Loads in this statement'),statementLoadTable(loads.slice(0,firstPageLimit),!daily));
    }
    const additionalLoadPay = daily ? [] : additionalPayFromLoads(loads);
    if (additionalLoadPay.length) pay.append(...estimateSection('Included in load pay',additionalLoadPay));
    if (details.draft && details.lumperTotal>0) pay.append(...estimateSection('Reimbursement to review',[
      {name:'Driver-paid lumper fee',amount:details.lumperTotal}
    ]));
    pay.append(...estimateSection('Earnings and reimbursements',[
      ...(details.earnings || []),{name:'Gross pay',amount:amounts.gross}
    ]),...estimateSection('Deductions',[
      ...(details.deductions || []),{name:contractor ? 'Withholding' : 'Employee taxes',amount:details.taxTotal},
      {name:'Total taxes and deductions',amount:amounts.deductions}
    ]));

    const taxes = sheet(pageCount,'Taxes and Net Pay');
    if (contractor) {
      if (hasAmount(details.nonemployeeCompensation)) taxes.append(...estimateSection('Nonemployee compensation',[
        {name:'Compensation for 1099-NEC',amount:details.nonemployeeCompensation}
      ]));
      if (details.taxes?.length) taxes.append(...estimateSection('Withholding',details.taxes));
    } else taxes.append(...estimateSection('Taxable wages',[
      {name:'Federal taxable wages',amount:amounts.federalWages},
      {name:'Social Security wages',amount:amounts.socialSecurityYtd},
      {name:'Medicare wages',amount:amounts.medicareYtd}
    ]),...estimateSection('Employee taxes',details.taxes || []));
    taxes.append(hasAmount(amounts.deductions)
      ? element('strong','Net pay ' + currency.format(money(amounts.gross - amounts.deductions)),'payroll-statement-net')
      : element('p',details.draft ? 'Estimate payroll taxes to calculate net pay.'
        : 'Net pay requires a confirmed amount for each tax marked Needs review.','muted'));
    const ytd = ytdSection(contractor ? {gross:totals.gross,deductions:totals.deductions} : totals,date.slice(0,4),state);
    if (!paid) ytd.append(element('p',details.draft ? 'Confirmed payroll before this draft.'
      : 'Projected totals through this check.','muted'));
    taxes.append(ytd);
    statement.append(pay,...continuationPages.map((loads,index) => {
      const page = sheet(index+2,'Loads in this Statement');
      page.append(statementLoadTable(loads,!daily));
      return page;
    }),taxes);
    return statement;
  }

  function printStatement(statement) {
    const copy = statement.cloneNode(true);
    copy.id = 'payrollStatementPrint';
    document.body.append(copy);
    document.body.classList.add('printing-payroll-statement');
    function cleanup() {
      copy.remove();
      document.body.classList.remove('printing-payroll-statement');
    }
    window.addEventListener('afterprint',cleanup,{once:true});
    window.print();
  }

  function statementActions(statement, name, date) {
    const actions = element('div', '', 'dispatch-actions no-print');
    actions.append(button('Print', () => printStatement(statement)),
      button('Save PDF', event => reportPdf.save(statement, 'Settlement - ' + name + ' - ' + date, event.currentTarget)));
    return actions;
  }

  async function showSettlementYtd(container,context) {
    const date = today();
    try {
      const history = await checkHistory(context,date);
      if (!container.isConnected || context.user !== currentUser) return;
      if (history.paid_on) {
        const statement = statementPages(context.name,history.paid_on,{...history.statement,payPeriod:context.payPeriod,loads:context.loads ?? history.statement.loads},
          history.amounts,history.through,history.ui_state,true);
        container.replaceChildren(statement,statementActions(statement,context.name,history.paid_on));
        return;
      }
      const draft = statementPages(context.name,date,{
        draft:true,loads:context.loads,taxTotal:null,lumperTotal:context.lumperReimbursement,payPeriod:context.payPeriod,
        taxTreatment:history.tax_treatment
      },{
        gross:context.gross == null ? null : Number(context.gross),deductions:null,
        federalWages:null,socialSecurityYtd:null,medicareYtd:null
      },history.before,null,false);
      container.replaceChildren(draft);
    } catch {
      if (container.isConnected && context.user === currentUser) {
        container.textContent = 'Year-to-date payroll is temporarily unavailable.';
      }
    }
  }

  function estimateEntries(label,addLabel,idPrefix,createEntry,onChange) {
    const details = element('details','','payroll-tax-group');
    const list = element('div','','payroll-tax-local-list');
    const entries = new Map();
    let nextId = 0;
    const add = button('Add ' + addLabel,() => {
      const entry = createEntry(idPrefix + nextId++);
      const row = element('div','','payroll-tax-local-item');
      const remove = button('Remove',() => {
        entries.delete(row);
        row.remove();
        add.focus();
        onChange();
      });
      remove.setAttribute('aria-label','Remove ' + addLabel.toLowerCase());
      entries.set(row,entry.read);
      row.append(entry.content,remove);
      list.append(row);
      row.querySelector('select,input').focus();
      onChange();
    });
    details.addEventListener('invalid',() => { details.open = true; },true);
    details.append(element('summary',label),list,add);
    return { details, read:() => [...entries.values()].map(read => read()) };
  }

  function estimateAmount(id,wagesLabel) {
    const method = field(id + 'Method','Calculation method',{
      value:'fixed',choices:[['fixed','Dollar amount'],['rate','Percentage']]
    });
    const fixed = field(id + 'Fixed','Amount for this check ($)');
    const rate = field(id + 'Rate','Rate (%)',{max:100,step:'0.0001'});
    const wages = field(id + 'Wages',wagesLabel);
    const methodInput = method.querySelector('select');
    const value = field => field.querySelector('input').valueAsNumber;
    function sync() {
      const percent = methodInput.value === 'rate';
      visible(fixed,!percent);
      visible(rate,percent);
      visible(wages,percent);
    }
    methodInput.addEventListener('change',sync);
    sync();
    return {fields:[method,fixed,rate,wages], read:() => methodInput.value === 'rate'
      ? payrollTaxRules.percentOfWages(value(wages),value(rate)) : value(fixed)};
  }

  function otherTaxFields(onChange) {
    const choices = [
      'City tax','County tax','School district tax','State disability insurance',
      'Paid family or medical leave','Employee unemployment insurance','Transit tax','Other tax'
    ].map(name => [name,name]);
    choices.unshift(['','Choose a tax']);
    const entries = estimateEntries('Other taxes (optional)','Tax','otherTax',id => {
      const category = field(id + 'Category','Tax type',{choices});
      const name = field(id + 'Name','Name or jurisdiction (optional)',{type:'text',required:false});
      const amount = estimateAmount(id,'Taxable wages after any cap ($)');
      const categoryInput = category.querySelector('select');
      const nameInput = name.querySelector('input');
      categoryInput.addEventListener('change',() => {
        nameInput.required = categoryInput.value === 'Other tax';
        name.querySelector('label').textContent = nameInput.required ? 'Tax name' : 'Name or jurisdiction (optional)';
      });
      return {content:grid(category,name,...amount.fields),read:() => {
        const description = nameInput.value.trim();
        if (nameInput.required && !description) throw new Error('Enter a name for the other tax.');
        return {name:description || categoryInput.value,amount:amount.read()};
      }};
    },onChange);
    entries.details.querySelector('summary').after(
      field('reviewedLocal','Local withholding (if marked Needs review)',{required:false}));
    return entries;
  }

  function payrollDeductionFields(onChange) {
    const bases = [
      ['Federal income tax',['federalWages']], ['Social Security and Medicare',['socialSecurityWages','medicareWages']],
      ['State income tax',['stateWages']], ['Local income tax',['localWages']],
      ['Federal unemployment',['futaWages']], ['State unemployment',['sutaWages']]
    ];
    return estimateEntries('Payroll deductions (optional)','Deduction','payDeduction',id => {
      const name = field(id + 'Name','Deduction name',{type:'text'});
      const amount = estimateAmount(id,'Wages for this percentage ($)');
      const preTax = field(id + 'PreTax','Pre-tax deduction',{type:'checkbox'});
      const toggle = preTax.querySelector('input');
      const choices = bases.map(([label],index) => field(id + 'Base' + index,label,{type:'checkbox'}));
      const eligible = fieldset('Wage bases reduced by this deduction',grid(...choices));
      const refresh = () => {
        eligible.hidden = !toggle.checked;
        eligible.disabled = !toggle.checked;
      };
      toggle.addEventListener('change',refresh);
      refresh();
      return {content:grid(name,...amount.fields,preTax,eligible),read:() => {
        const description = name.querySelector('input').value.trim();
        if (!description) throw new Error('Enter a name for each payroll deduction.');
        const reduces = toggle.checked ? bases.flatMap(([,keys],index) => choices[index].querySelector('input').checked ? keys : []) : [];
        if (toggle.checked && !reduces.length) throw new Error('Choose the wage bases reduced by ' + description + '.');
        return {name:description,amount:amount.read(),reduces};
      }};
    },onChange);
  }

  function payItemFields(onChange,importedSupplemental) {
    const choices = [['','Choose a pay type'],['bonus','Bonus'],['commission','Commission'],
      ['overtimeRegular','Overtime pay (regular withholding)'],['overtime','Overtime pay (supplemental withholding)'],
      ['taxableReimbursement','Taxable reimbursement'],['accountableReimbursement','Qualified accountable-plan reimbursement'],
      ['otherRegular','Other regular taxable pay'],['otherSupplemental','Other supplemental pay']];
    const setup = element('div');
    const method = field('supplementalMethod','Federal withholding on supplemental pay',{
      value:'aggregate',choices:[['aggregate','Regular withholding tables'],['flat','Federal supplemental rates (22% / 37%)'],
        ['review','Enter verified federal withholding']]
    });
    const separate = field('supplementalSeparate','Supplemental pay issued on a separate check',{type:'checkbox'});
    const confirmed = field('supplementalConfirmed','Federal income tax was withheld from regular wages this year or last year',{type:'checkbox'});
    const ytd = field('supplementalYtd','YTD federal taxable supplemental pay before this check ($)');
    const taxable = field('supplementalTaxable','Federal taxable supplemental pay on this check (optional)',{required:false});
    const priorWages = field('supplementalPriorWages','Previously paid federal taxable wages used in this calculation ($)',{required:false});
    const priorWithheld = field('supplementalPriorWithheld','Federal income tax already withheld on those wages ($)',{required:false});
    const methodInput = method.querySelector('select');
    const separateInput = separate.querySelector('input');
    function sync() {
      setup.hidden = !importedSupplemental() && !entries.read().some(item => payrollTaxDeductions.isSupplemental(item.type));
      const manual = methodInput.value === 'review';
      visible(method,!setup.hidden);
      visible(separate,!setup.hidden);
      visible(ytd,!setup.hidden && !manual);
      visible(taxable,!setup.hidden);
      visible(confirmed,!setup.hidden && methodInput.value === 'flat');
      const prior = !setup.hidden && separateInput.checked && methodInput.value === 'aggregate';
      visible(priorWages,prior);
      visible(priorWithheld,prior);
    }
    const entries = estimateEntries('Pay items (optional)','Pay Item','payItem',id => {
      const type = field(id + 'Type','Pay type',{choices});
      const amount = field(id + 'Amount','Pay amount ($)');
      const select = type.querySelector('select');
      select.addEventListener('change',sync);
      return {content:grid(type,amount),read:() => ({type:select.value,name:select.selectedOptions[0].textContent,
        amount:amount.querySelector('input').valueAsNumber})};
    },() => {
      sync();
      onChange();
    });
    methodInput.addEventListener('change',sync);
    separateInput.addEventListener('change',sync);
    setup.append(grid(method,separate,ytd,taxable,confirmed,priorWages,priorWithheld));
    entries.details.append(setup);
    sync();
    return {...entries,sync,supplemental:pay => pay.supplementalGross ? {
      gross:pay.supplementalGross,taxableGross:pay.taxableGross,method:methodInput.value,separate:separateInput.checked,
      ytd:ytd.querySelector('input').valueAsNumber,taxable:taxable.querySelector('input').valueAsNumber,
      priorWages:priorWages.querySelector('input').valueAsNumber,priorWithheld:priorWithheld.querySelector('input').valueAsNumber,
      regularWithholding:confirmed.querySelector('input').checked
    } : null};
  }

  function unemploymentFields(state,year) {
    const details = element('details','','payroll-tax-group');
    const selector = field('sutaState','State where unemployment wages are reported',{
      value:state,required:false,choices:[['','Select state'],...Object.entries(payrollTaxRules.states)
        .sort((a,b) => a[1][0].localeCompare(b[1][0])).map(([code,[name]]) => [code,name])]
    });
    const wageBase = field('sutaWageBase','Confirmed state annual wage base (if different or required)',{required:false});
    const note = element('p','','muted');
    const select = selector.querySelector('select');
    function syncBase() {
      const base = payrollTaxDeductions.stateWageBase(select.value,year);
      const input = wageBase.querySelector('input');
      input.value = '';
      if (Number.isFinite(base)) note.textContent = 'Published state wage base ' + currency.format(base) + '.';
      else if (Array.isArray(base)) note.textContent = 'The state uses different wage bases by employer account (' +
        base.map(amount => currency.format(amount)).join(' or ') + '). Enter the base that applies.';
      else note.textContent = 'Enter the confirmed state wage base for this pay year.';
    }
    select.addEventListener('change',syncBase);
    syncBase();
    details.append(element('summary','Employer unemployment (optional)'),
      element('p','Enter confirmed employer rates and year-to-date covered wages. Amounts stay outside employee deductions.','muted'),
      grid(field('futaWages','FUTA covered wages this check (optional override)',{required:false}),
        field('futaYtd','YTD FUTA covered wages before this check',{required:false}),
        field('futaRate','Effective FUTA rate (%)',{step:'0.0001',max:6,required:false})),
      grid(selector,wageBase),note,
      grid(field('sutaWages','State UI covered wages this check (optional override)',{required:false}),
        field('sutaYtd','YTD state UI covered wages before this check',{required:false}),
        field('sutaRate','Assigned state UI rate (%)',{step:'0.0001',max:100,required:false})));
    return details;
  }

  function garnishmentFields(onChange) {
    const details = element('details','','payroll-tax-group');
    const list = element('div','','payroll-tax-local-list');
    const orders = new Map();
    let nextId = 0;
    const disposable = field('disposablePay','Disposable earnings after deductions required by law',{required:false});
    const combined = field('garnishmentCombined','Verified combined limit for this check ($)',{required:false});
    const note = element('p','With multiple orders, verify their priority and combined limit. For ordinary debt orders, the federal limit applies to their total.','muted');
    const value = wrapper => wrapper.querySelector('input').valueAsNumber;
    const checked = wrapper => wrapper.querySelector('input').checked;
    const add = button('Add Garnishment',() => addOrder(true));

    function syncOrders() {
      visible(disposable,[...orders.values()].some(order => order.needsEarnings()));
      visible(combined,orders.size > 1);
      note.hidden = orders.size < 2;
    }

    function addOrder(removable = false) {
      const key = 'garnishment' + nextId++;
      const method = field(key + 'Method','Garnishment deduction type',{
        value:'fixed',choices:[['fixed','Dollar amount'],['percentage','Percentage of disposable earnings']]
      });
      const amount = field(key + 'Amount','Reviewed garnishment amount',{required:false});
      const rate = field(key + 'Rate','Ordered percentage (%)',{max:100,step:'0.0001',required:false});
      const category = field(key + 'Category','Garnishment calculation',{
        value:'reviewed',choices:[['reviewed','Amount verified by payroll'],['ordinary','Ordinary debt · check federal limit'],
          ['support','Child support or alimony · check federal limit']]
      });
      const stateMax = field(key + 'StateMax','Stricter verified state limit (if applicable)',{required:false});
      const otherFamily = field(key + 'OtherFamily','Employee supports another spouse or child',{type:'checkbox'});
      const overdue = field(key + 'Overdue','This support is more than 12 weeks in arrears',{type:'checkbox'});
      const select = category.querySelector('select');
      const type = method.querySelector('select');
      const fields = grid(method,amount,rate,category,stateMax,otherFamily,overdue);
      const row = element('div','','payroll-tax-local-item');
      row.append(fields);
      if (removable) row.append(button('Remove Garnishment',() => {
        orders.delete(row);
        row.remove();
        syncOrders();
        add.focus();
        onChange();
      }));
      orders.set(row,{
        needsEarnings:() => type.value === 'percentage' || select.value !== 'reviewed',
        read:periods => {
          const percentage = type.value === 'percentage';
          const entered = value(percentage ? rate : amount);
          if (!Number.isFinite(entered)) {
            if (percentage) throw new Error('Enter the percentage listed on the garnishment order.');
            return null;
          }
          return garnishmentDeduction({ periods,category:select.value,entered,percentage,disposable:value(disposable),
            stateMax:value(stateMax),otherFamily:checked(otherFamily),overdue:checked(overdue) });
        }
      });
      function syncFields() {
        const percentage = type.value === 'percentage';
        const compare = select.value !== 'reviewed';
        visible(amount,!percentage);
        visible(rate,percentage);
        visible(stateMax,compare);
        visible(otherFamily,select.value === 'support');
        visible(overdue,select.value === 'support');
        syncOrders();
      }
      select.addEventListener('change',syncFields);
      type.addEventListener('change',syncFields);
      list.append(row);
      syncFields();
      if (removable) {
        type.focus();
        onChange();
      }
    }
    addOrder();
    details.addEventListener('invalid',() => { details.open = true; },true);
    details.append(element('summary','Garnishment (optional)'),
      element('p','For a percentage order, enter the ordered rate and verified disposable earnings, then choose the applicable limit check. Enter a lower state limit when it applies.','muted'),
      list,add,grid(disposable,combined),note);
    return {details,read:periods => {
      const deductions = [...orders.values()].map(order => order.read(periods)).filter(Boolean);
      if (deductions.length > 1) {
        const ordinary = deductions.filter(order => order.category === 'ordinary');
        const total = rows => money(rows.reduce((sum,order) => sum + order.amount,0));
        if (ordinary.length > 1 && total(ordinary) > ordinary[0].federalLimit) {
          throw new Error('The ordinary debt garnishments exceed the combined federal limit for this check (' +
            currency.format(ordinary[0].federalLimit) + ').');
        }
        const verified = value(combined);
        if (ordinary.length !== deductions.length && !Number.isFinite(verified)) {
          throw new Error('Enter the verified combined limit for the garnishment orders on this check.');
        }
        if (Number.isFinite(verified) && total(deductions) > verified) {
          throw new Error('The garnishments exceed the combined limit for this check (' + currency.format(verified) + ').');
        }
      }
      return deductions.map(({amount,percent,category},index) => {
        const name = deductions.length > 1 ? 'Garnishment ' + (index + 1)
          : percent == null ? 'Reviewed garnishment' : 'Garnishment';
        return {name:percent == null ? name : name + ' (' + percent + '%)',amount,
          source:category === 'reviewed' ? undefined : payrollTaxDeductions.sources.garnishment};
      });
    }};
  }

  function estimateUnemployment(form,wageBases,year) {
    const value = key => form.elements[key].valueAsNumber;
    const state = form.elements.sutaState.value;
    const deductions = [];
    const groups = [
      ['futa','Federal unemployment',[2026,2027].includes(year) ? 7000 : undefined,payrollTaxDeductions.sources.federalUnemployment],
      ['suta','State unemployment · ' + state,payrollTaxDeductions.stateWageBase(state,year),payrollTaxDeductions.sources.stateUnemployment]
    ];
    for (const [prefix,name,publishedBase,source] of groups) {
      const wages = value(prefix + 'Wages');
      const ytd = value(prefix + 'Ytd');
      const rate = value(prefix + 'Rate');
      const override = prefix === 'suta' ? value('sutaWageBase') : NaN;
      if ([wages,rate,override].every(Number.isNaN)) continue;
      if (prefix === 'suta' && !state) throw new Error('Select the state where unemployment wages are reported.');
      const base = Number.isFinite(override) ? override : publishedBase;
      if (!Number.isFinite(base)) throw new Error('Choose the confirmed unemployment wage base for this pay date and employer account.');
      const covered = Number.isNaN(wages) ? wageBases[prefix + 'Wages'] : wages;
      deductions.push({name,amount:payrollTaxDeductions.unemployment(covered,ytd,base,rate),source});
    }
    return deductions;
  }

  function garnishmentDeduction({periods,category,entered,percentage,disposable,stateMax,otherFamily,overdue}) {
    if (category === 'reviewed') {
      if (percentage) throw new Error('Choose ordinary debt or child support or alimony to check a percentage garnishment.');
      return {category,amount:entered};
    }
    const limit = payrollTaxDeductions.federalGarnishmentLimit(periods,disposable,category,otherFamily,overdue);
    const amount = percentage ? payrollTaxRules.percentOfWages(disposable,entered) : entered;
    const maximum = Number.isNaN(stateMax) ? limit : Math.min(limit,stateMax);
    if (amount > maximum) throw new Error('The garnishment exceeds the limit for this check (' + currency.format(maximum) + ').');
    return {category,amount,federalLimit:limit,percent:percentage ? entered : null};
  }

  function showContractorPayment(context,date,payDate) {
    const form = element('form');
    const basis = field('payBasis','Pay basis',{
      choices:[['regular','Entered load pay'],['daily','Daily rate']],value:context.payBasis || 'regular'
    });
    const gross = field('grossPay','Contractor load pay ($)',{value:context.gross});
    const days = field('paidDays','Days paid',{max:366,value:context.paidDays});
    const rate = field('dailyRate','Daily rate ($)',{value:context.dailyRate});
    const lumper = context.lumperReimbursement || 0;
    const lumperField = lumper ? field('lumperTreatment','Tax treatment for ' + currency.format(lumper) + ' lumper reimbursement',{
      choices:[['','Choose tax treatment'],['reportable','Reportable compensation'],['reimbursement','Nonreportable reimbursement']],value:''
    }) : null;
    const earningsGroup = fieldset('Contractor pay',grid(basis,gross,days,rate),
      ...(lumperField ? [lumperField] : []),grid(
        field('otherPay','Additional reportable compensation ($)',{required:false}),
        field('reimbursements','Other nonreportable reimbursements ($)',{required:false})
      ));
    const adjustments = fieldset('Withholding and deductions',grid(
      field('backupWithholding','Verified federal backup withholding ($)',{required:false}),
      field('stateWithholding','Verified state withholding ($)',{required:false}),
      field('deductionAmount','Other deduction amount ($)',{required:false}),
      field('deductionName','Deduction description',{type:'text',required:false})
    ));
    const opening = fieldset('Contractor year-to-date pay before this check',
      element('p','Enter verified amounts for contractor payments already made this year. Use zero for the first contractor payment.','muted'),
      grid(field('priorGross','Prior contractor gross pay',{required:false}),
        field('priorDeductions','Prior contractor withholding and deductions',{required:false})));
    const calculate = button('Calculate Estimate',null,'primary-btn');
    calculate.type = 'submit';
    const historyNote = element('p','Loading paid contractor statements…','muted');
    historyNote.setAttribute('role','status');
    const result = element('div');
    form.append(earningsGroup,adjustments,opening,calculate);
    body.append(historyNote,form,result);
    const inputs = form.elements;
    let history;
    let recording = false;
    const showPaid = record => {
      form.hidden = true;
      payDate.value = record.paid_on;
      payDate.disabled = true;
      historyNote.textContent = 'Payment recorded on ' + record.paid_on + '.';
      const statement = statementPages(context.name,record.paid_on,{
        ...record.statement,payPeriod:context.payPeriod,loads:context.loads ?? record.statement.loads
      },record.amounts,record.through,record.ui_state,true);
      result.replaceChildren(statement,statementActions(statement,context.name,record.paid_on));
    };
    function syncBasis() {
      const daily = inputs.payBasis.value === 'daily';
      visible(gross,!daily);
      visible(days,daily);
      visible(rate,daily);
    }
    syncBasis();
    inputs.payBasis.addEventListener('change',() => { context.payBasis = inputs.payBasis.value; syncBasis(); });
    form.addEventListener('input',event => {
      if (['paidDays','dailyRate','grossPay'].includes(event.target.name)) context[event.target.name === 'grossPay' ? 'gross' : event.target.name] = event.target.value;
      result.replaceChildren();
      message('');
    });
    void checkHistory(context,date).then(record => {
      if (!active(context) || !form.isConnected) return;
      if (record.paid_on) { showPaid(record); return; }
      history = record;
      if (!inputs.priorGross.value && hasAmount(record.before?.gross)) inputs.priorGross.value = record.before.gross;
      if (!inputs.priorDeductions.value && hasAmount(record.before?.deductions)) inputs.priorDeductions.value = record.before.deductions;
      historyNote.textContent = '';
    }).catch(error => {
      if (active(context) && form.isConnected) historyNote.textContent = error.message || 'Could not load paid contractor statements.';
    });

    form.addEventListener('submit',event => {
      event.preventDefault();
      if (!active(context) || form.hidden || recording || payDate.value !== date) return;
      const value = key => inputs[key].valueAsNumber;
      const optional = key => hasAmount(value(key)) ? value(key) : 0;
      const daily = inputs.payBasis.value === 'daily';
      const line = daily ? {name:'Daily pay',amount:money(value('paidDays')*value('dailyRate'))}
        : {name:'Contractor load pay',amount:value('grossPay')};
      const earnings = [line,...(daily ? additionalPayFromLoads(context.loads) : [])];
      if (optional('otherPay')) earnings.push({name:'Additional compensation',amount:optional('otherPay')});
      const nonemployeeCompensation = money(earnings.reduce((sum,item) => sum + item.amount,0) +
        (inputs.lumperTreatment?.value === 'reportable' ? lumper : 0));
      if (lumper) earnings.push({name:'Lumper reimbursement',amount:lumper});
      if (optional('reimbursements')) earnings.push({name:'Other reimbursements',amount:optional('reimbursements')});
      const taxes = [
        ['Federal backup withholding',optional('backupWithholding')],['State withholding',optional('stateWithholding')]
      ].filter(([,amount]) => amount).map(([name,amount]) => ({name,amount}));
      const taxTotal = money(taxes.reduce((sum,item) => sum + item.amount,0));
      const deduction = optional('deductionAmount');
      const deductionName = inputs.deductionName.value.trim();
      const deductions = deduction && deductionName ? [{name:deductionName,amount:deduction}] : [];
      const grossPay = money(earnings.reduce((sum,item) => sum + item.amount,0));
      const totalDeductions = money(taxTotal+deduction);
      if (Boolean(deduction) !== Boolean(deductionName) || grossPay > 100000000 || totalDeductions > grossPay) {
        message('Review the pay amounts and enter a description for any deduction.',true);
        return;
      }
      const prior = {gross:value('priorGross'),deductions:value('priorDeductions'),socialSecurityYtd:0,medicareYtd:0};
      const amounts = {gross:grossPay,deductions:totalDeductions,socialSecurityYtd:0,medicareYtd:0};
      const details = {taxTreatment:contractorTaxTreatment,nonemployeeCompensation,earnings,taxes,taxTotal,deductions,
        ...(daily ? {paidDays:value('paidDays'),dailyRate:value('dailyRate')} : {}),
        ...(Number.isInteger(context.loadCount) ? {loadCount:context.loadCount} : {}),
        ...(Number.isInteger(context.loadRevision) ? {loadRevision:context.loadRevision} : {})};
      const projected = {gross:money(prior.gross+grossPay),deductions:money(prior.deductions+totalDeductions)};
      const report = statementPages(context.name,date,{...details,payPeriod:context.payPeriod,loads:context.loads},amounts,projected,null,false);
      const preview = element('details','','payroll-tax-group');
      preview.append(element('summary','Statement preview'),report,statementActions(report,context.name,date));
      result.replaceChildren(element('strong','Estimated net pay ' + currency.format(grossPay-totalDeductions)),preview);
      message('');
      if (!history || date > today()) return;
      const confirmation = field('confirmIssued','This payment has been issued and I verified the amounts shown.',{type:'checkbox'});
      const check = confirmation.querySelector('input');
      const record = button('Record Paid Check',async () => {
        if (recording || !active(context) || !form.isConnected) return;
        if (!hasAmount(prior.gross) || !hasAmount(prior.deductions) || prior.deductions>prior.gross) {
          message('Enter verified prior contractor gross pay and deductions, then calculate again.',true);
          inputs.priorGross.focus();
          return;
        }
        recording = record.disabled = calculate.disabled = true;
        try {
          const paid = await checkHistory(context,date,{
            action:'record',expected_revision:history.revision,check_data:{prior,amounts,statement:details}
          });
          if (!active(context) || !form.isConnected) return;
          showPaid(paid);
          context.onRecorded?.();
          message('Paid contractor statement recorded.');
        } catch (error) {
          if (active(context) && form.isConnected) message(error.message || 'Could not record this payment.',true);
        } finally {
          recording = false;
          record.disabled = !check.checked;
          calculate.disabled = false;
        }
      },'primary-btn');
      record.disabled = true;
      check.addEventListener('change',() => { record.disabled = recording || !check.checked; });
      result.append(fieldset('Record payment',confirmation,record));
    });
  }

  function showPreview(context,date,saved) {
    const officePaycheck = context.kind === 'office';
    const salary = context.salaryPay === true;
    title.textContent = salary ? 'Create Salary Paycheck' : officePaycheck ? 'Create Paycheck' : 'Pay & Taxes';
    const payDate = field('payDate','Pay date',{ type:'date',value:date });
    const payDateInput = payDate.querySelector('input');
    const contractor = saved?.settings.taxTreatment === contractorTaxTreatment;
    const periods = context.payPeriodsPerYear || saved?.settings.periods;
    const summary = contractor ? '1099-NEC Contractor · Effective ' + saved.effective_on : saved ? [payrollTaxRules.states[saved.settings.state][0],
      payrollTaxRules.periods[periods],'Elections effective ' + saved.effective_on].join(' · ')
      : 'No tax elections are saved for this pay date.';
    const actions = element('div','','office-payroll-actions');
    if (hrTaxForms.canManage()) actions.append(button('Open HR Tax Forms',() => {
      const pageId = document.querySelector('.page.active')?.id;
      const kind = context.kind === 'office' ? 'office' : 'driver';
      const reference = context.kind === 'settlement' ? context.hrReference : context.reference;
      dialog.close();
      void hrTaxForms.open(context.fleet,{kind,reference},() => showPage(pageId));
    }));
    actions.append(payrollTaxUpdates.buttonFor(context.fleet));
    body.replaceChildren(element('p',context.name,'payroll-tax-person'),
      ...(officePaycheck && context.payPeriod ? [element('p','Pay period ' + context.payPeriod,'muted')] : []),
      grid(payDate),element('p',summary,'muted'),
      ...(contractor ? [] : [element('p','Tax year ' + date.slice(0,4) + ' · Estimates use the rules and elections in effect on the pay date.','muted')]),
      actions);
    payDateInput.addEventListener('change', event => {
      if (event.target.value && event.target.checkValidity()) void loadPreview(context,event.target.value);
    });
    if (!saved) return;
    if (contractor) { showContractorPayment(context,date,payDateInput); return; }
    if (saved.settings.stateTreatment === 'regular' &&
      !payrollTaxRules.hasStateElections(saved.settings.state,saved.settings.elections)) {
      body.append(element('p','Save the state withholding elections in HR → Tax Forms.','muted'));
    }

    const form = element('form');
    const amount = field('grossPay',salary ? 'Gross salary for this pay period' : 'Regular gross pay',
      { value:context.gross,required:salary });
    const grossInput = amount.querySelector('input');
    context.grossFromHours ??= !salary && grossInput.value === '';
    const lumperTotal = context.lumperReimbursement || 0;
    const lumperTreatment = lumperTotal > 0 ? field('lumperTreatment',
      'Tax treatment for ' + currency.format(lumperTotal) + ' lumper reimbursement',{
      choices:[['','Choose tax treatment'],['accountableReimbursement','Qualified accountable-plan reimbursement'],
        ['taxableReimbursement','Taxable reimbursement']]
    }) : null;
    const hours = field('workedHours',context.hourlyPay ? 'Hours worked' : 'Hours worked (optional)',{
      required:false,max:1000,step:context.hourlyPay ? '0.0001' : '0.01',value:context.workedHours
    });
    const rate = field('hourlyRate',context.hourlyPay ? 'Hourly rate ($)' : 'Hourly rate (optional)',{
      required:false,value:context.hourlyRate
    });
    const basis = field('payBasis','Pay basis',{
      choices:[['regular','Hourly or entered gross'],['daily','Daily rate']],value:context.payBasis || 'regular'
    });
    const days = field('paidDays','Days paid',{required:false,max:366,value:context.paidDays});
    const dayRate = field('dailyRate','Daily rate ($)',{required:false,value:context.dailyRate});
    const hoursInput = hours.querySelector('input');
    const rateInput = rate.querySelector('input');
    const basisInput = basis.querySelector('select');
    const daysInput = days.querySelector('input');
    const dayRateInput = dayRate.querySelector('input');
    const dailyMode = () => !salary && basisInput.value === 'daily';
    const loadExtras = additionalPayFromLoads(context.loads);
    function hourlyGross() {
      const payHours = hoursInput.valueAsNumber;
      const hourlyRate = rateInput.valueAsNumber;
      return hoursInput.validity.valid && rateInput.validity.valid && hasAmount(payHours) && hasAmount(hourlyRate)
        ? money(payHours * hourlyRate).toFixed(2) : '';
    }
    function updateGross(value = hourlyGross()) {
      grossInput.value = value;
      context.gross = grossInput.value;
    }
    function updateDailyGross() {
      const amount = money(daysInput.valueAsNumber * dayRateInput.valueAsNumber);
      grossInput.value = daysInput.validity.valid && dayRateInput.validity.valid && hasAmount(amount) &&
        amount <= Number(grossInput.max) ? amount.toFixed(2) : '';
    }
    const useHours = button('Use Hours × Rate',() => {
      if (!hoursInput.reportValidity() || !rateInput.reportValidity()) return;
      const gross = hourlyGross();
      if (!gross) {
        message('Enter hours worked and the hourly rate.',true);
        return;
      }
      context.grossFromHours = true;
      updateGross(gross);
      clearResult();
    });
    const hourlyNote = element('p',context.hourlyNote,'muted');
    const dailyNote = element('p','Saved stop, empty-mile, and additional pay are added separately.','muted');
    function syncPayBasis() {
      const daily = dailyMode();
      visible(rate,!daily);
      visible(days,daily);
      visible(dayRate,daily);
      useHours.hidden = useHours.disabled = daily;
      hourlyNote.hidden = daily || !context.hourlyNote;
      dailyNote.hidden = !daily || !loadExtras.length;
      grossInput.readOnly = daily;
      if (daily) updateDailyGross();
      else if (context.grossFromHours) updateGross();
      else grossInput.value = context.gross ?? '';
    }
    syncPayBasis();
    basisInput.addEventListener('change',() => {
      context.payBasis = basisInput.value;
      syncPayBasis();
      clearResult();
    });
    const checkFields = fieldset('Regular pay',hourlyNote,dailyNote,grid(basis,hours,rate,days,dayRate),useHours);
    const reference = context.kind === 'office'
      ? field('paymentReference','Payment reference',{type:'text',required:false,value:context.paymentReference}) : null;
    const historyNote = element('p','','muted');
    historyNote.setAttribute('role','status');
    const historyControls = fieldset('Paid check history',...(reference ? [reference] : []),historyNote);
    const foundingTotals = element('details','','payroll-tax-group');
    foundingTotals.append(element('summary','Year-to-date pay before this check'),
      element('p','Enter verified totals from earlier payroll. Use zero if this is the first check of the calendar year.','muted'),
      grid(...historyFields.slice(0,3).map(([key,label]) => field(key + 'Prior','Prior YTD ' + label.toLowerCase(),
        {required:false}))));
    let history;
    let historyRequest;
    let recording = false;
    const automatic = new Map();
    const tracked = historyFields.map(([key]) => [key,key === 'gross' || key === 'deductions' ||
      key === 'federalWages' ? key + 'Prior' : key]);
    const paymentRef = () => reference?.querySelector('input').value.trim() || null;
    const wageDetails = element('details', '', 'payroll-tax-group');
    const wages = wageBases.map(([key,label]) => field(key,label + ' (optional override)', { required:false }));
    const savedLocalTaxes = saved.settings.localTaxes || [];
    const localWages = savedLocalTaxes.flatMap((tax,index) => tax.method === 'rate'
      ? [field('localTaxWages' + index,tax.name + ' taxable wages (optional)',{ required:false })] : []);
    wageDetails.append(element('summary','Adjust taxable wages by jurisdiction'),
      element('p','Enter final taxable wages after any pre-tax deductions to override the calculated amounts.','muted'),
      grid(...wages,...localWages));
    const periodStart = ['UT','IN'].includes(saved.settings.state) ? field('periodStartsOn','Pay period starts on',{
      type:'date',required:false,value:context.startsOn
    }) : null;
    const massachusettsDeduction = saved.settings.state === 'MA' ? field('maContributions',
      'Massachusetts eligible payroll contributions this check (after $2,000 annual limit)',{
        max:2000,required:false
      }) : null;
    const reviewedIncome = element('details','','payroll-tax-group');
    reviewedIncome.append(element('summary','Enter reviewed income tax'),
      grid(field('reviewedFederal','Federal withholding (if marked Needs review)',{required:false}),
        field('reviewedState','State withholding (if marked Needs review)',{required:false})));
    const result = element('section');
    result.setAttribute('aria-live','polite');
    const calculate = button(officePaycheck ? 'Calculate Paycheck' : 'Calculate Estimate',null,'primary-btn');
    calculate.type = 'submit';
    function clearResult() {
      result.replaceChildren();
      message('');
    }
    const lumperSelect = lumperTreatment?.querySelector('select');
    const payItems = payItemFields(clearResult,() => lumperSelect?.value === 'taxableReimbursement');
    lumperSelect?.addEventListener('change',payItems.sync);
    const payrollDeductions = payrollDeductionFields(clearResult);
    const otherTaxes = otherTaxFields(clearResult);
    const garnishments = garnishmentFields(clearResult);
    const year = Number(date.slice(0,4));
    if (year === 2027) form.append(element('p',
      'Federal estimates use 2027 rates. For any state or local amount marked Needs review, enter an amount verified for the pay date.','muted'));
    form.append(element('p',salary ? 'Enter the agreed salary amount for this pay period. Use Pay items for separate bonuses or adjustments.'
      : context.hourlyPay ? 'Review regular gross pay and enter overtime, bonuses, and adjustments under Pay items.'
      : 'Estimate for W-2 pay. Enter only confirmed deductions and taxable wages.', 'muted'),
      ...(salary ? [] : [checkFields]),
      grid(amount,...(periodStart ? [periodStart] : []),...(massachusettsDeduction ? [massachusettsDeduction] : []),field('socialSecurityYtd','YTD Social Security wages before this check'),
        field('medicareYtd','YTD Medicare wages before this check')),
      ...(lumperTreatment ? [lumperTreatment] : []),foundingTotals,payItems.details,payrollDeductions.details,wageDetails,reviewedIncome,otherTaxes.details,
      garnishments.details,unemploymentFields(saved.settings.state,year),calculate);
    body.append(historyControls,form,result);

    function showPaid(record) {
      form.hidden = true;
      payDateInput.value = record.paid_on;
      payDateInput.disabled = context.kind === 'settlement';
      historyNote.textContent = 'Paid check recorded on ' + record.paid_on + '.';
      const paidPeriod = record.statement.payPeriod ?? (context.kind === 'settlement' ? context.payPeriod : undefined);
      const statement = statementPages(context.name,record.paid_on,{...record.statement,payPeriod:paidPeriod,loads:context.loads ?? record.statement.loads},
        record.amounts,record.through,record.ui_state,true);
      result.replaceChildren(statement,statementActions(statement,context.name,record.paid_on));
    }

    async function refreshHistory({resetState=false} = {}) {
      const token = {};
      historyRequest = token;
      history = null;
      const state = form.elements.sutaState.value || null;
      const ref = paymentRef();
      if (resetState) {
        form.elements.sutaYtd.value = '';
        form.elements.sutaWages.value = '';
        form.elements.sutaRate.value = '';
        automatic.delete('sutaYtd');
      }
      historyNote.textContent = 'Loading paid-check totals…';
      try {
        const record = await checkHistory(context,date,{state_ui:state,payment_reference:ref});
        if (!active(context) || !form.isConnected || historyRequest !== token) return;
        history = { ...record, ref, state };
        if (record.paid_on) {
          showPaid(record);
          return;
        }
        form.hidden = false;
        payDateInput.value = date;
        let filled = false;
        for (const [key,name] of tracked) {
          const input = form.elements[name];
          if (input.value && input.value !== automatic.get(key)) continue;
          input.value = hasAmount(record.before[key]) ? record.before[key].toFixed(2) : '';
          automatic.set(key,input.value);
          filled ||= Boolean(input.value);
        }
        historyNote.textContent = filled ? 'Year-to-date amounts loaded from paid checks.'
          : 'Enter verified year-to-date amounts to start tracking this pay year.';
      } catch {
        if (active(context) && form.isConnected && historyRequest === token) {
          historyNote.textContent = 'Paid-check history is unavailable. You can still enter verified amounts for an estimate.';
        }
      }
    }

    reference?.addEventListener('change',() => {
      clearResult();
      void refreshHistory();
    });
    form.elements.sutaState.addEventListener('change',() => void refreshHistory({resetState:true}));
    void refreshHistory();
    form.addEventListener('input',event => {
      if (event.target === daysInput || event.target === dayRateInput) {
        context.paidDays = daysInput.value;
        context.dailyRate = dayRateInput.value;
        updateDailyGross();
      } else if (event.target === grossInput && !dailyMode()) {
        context.gross = grossInput.value;
        context.grossFromHours = !salary && grossInput.value === '';
      } else if (event.target === hoursInput || event.target === rateInput) {
        context.workedHours = hoursInput.value;
        context.hourlyRate = rateInput.value;
        if (!dailyMode() && context.grossFromHours) updateGross();
      }
      clearResult();
    });
    reference?.addEventListener('input',() => { context.paymentReference = paymentRef(); });
    form.addEventListener('submit',event => {
      event.preventDefault();
      if (!active(context) || recording || form.hidden) return;
      if (payDateInput.value !== date) {
        message('Choose a valid pay date before calculating.',true);
        return;
      }
      const daily = dailyMode();
      if (daily) updateDailyGross();
      else if (grossInput.value === '' && context.grossFromHours) updateGross();
      if (!grossInput.reportValidity()) return;
      if (grossInput.value === '') {
        if (daily) {
          message('Enter days paid and a daily rate that produce a valid gross amount.',true);
          (daysInput.value === '' ? daysInput : dayRateInput).focus();
        } else {
          message('Enter hours worked and an hourly rate, or enter the verified regular gross pay for this check.',true);
          (context.hourlyPay && hoursInput.value === '' ? hoursInput :
            context.hourlyPay && rateInput.value === '' ? rateInput : grossInput).focus();
        }
        return;
      }
      const value = key => form.elements[key].valueAsNumber;
      try {
        const earnings = payItems.read();
        if (daily) earnings.unshift(...loadExtras.map(item => ({...item,type:'otherRegular'})));
        if (lumperTreatment) earnings.push({
          type:form.elements.lumperTreatment.value,name:'Lumper reimbursement',amount:lumperTotal
        });
        const deductions = payrollDeductions.read();
        const pay = payrollTaxDeductions.payAmounts(value('grossPay'),earnings,deductions);
        const {grossPay} = pay;
        const input = {date,grossPay,periodStartsOn:form.elements.periodStartsOn?.value,
          maContributions:form.elements.maContributions?.valueAsNumber,
          socialSecurityYtd:value('socialSecurityYtd'),medicareYtd:value('medicareYtd'),
          supplemental:payItems.supplemental(pay),reimbursementOnly:grossPay > 0 && pay.taxableGross === 0};
        for (const [key] of wageBases) input[key] = Number.isFinite(value(key)) ? value(key) : pay.wageBases[key];
        input.localTaxWages = savedLocalTaxes.map((tax,index) => tax.method === 'rate' ? value('localTaxWages' + index) : undefined);
        const { employee, employer } = payrollTaxRules.calculate({...saved.settings,periods},input);
        for (const [type,key] of [['federal','reviewedFederal'],['state','reviewedState'],['local','reviewedLocal']]) {
          if (Number.isNaN(value(key))) continue;
          const row = employee.find(row => row.type === type);
          if (!row || row.amount !== null) throw new Error('Use a reviewed amount only for a tax marked Needs review.');
          row.name += ' (entered by payroll)';
          row.amount = value(key);
        }
        employee.push(...otherTaxes.read());
        employer.push(...estimateUnemployment(form,pay.wageBases,year));
        const deductionsForStatement = [...deductions,...garnishments.read(periods)];
        const taxTotal = employee.every(row => row.amount !== null)
          ? money(employee.reduce((sum,row) => sum + row.amount,0)) : null;
        const subtotal = taxTotal === null ? null
          : money(taxTotal + deductionsForStatement.reduce((sum,row) => sum + row.amount,0));
        const complete = subtotal !== null;
        const statement = {
          ...(Number.isInteger(context.loadCount) ? {loadCount:context.loadCount,lumperTotal} : {}),
          ...(Number.isInteger(context.loadRevision) ? {loadRevision:context.loadRevision} : {}),
          ...(officePaycheck && context.payPeriod ? {payPeriod:context.payPeriod} : {}),
          hours:!salary && hasAmount(value('workedHours')) ? value('workedHours') : null,
          hourlyRate:!salary && !daily && hasAmount(value('hourlyRate')) ? value('hourlyRate') : null,
          ...(daily ? {paidDays:value('paidDays'),dailyRate:value('dailyRate')} : {}),
          earnings:[{name:salary ? 'Salary' : daily ? 'Daily pay' : 'Regular pay',amount:value('grossPay')},...earnings],
          deductions:deductionsForStatement.map(({name,amount}) => ({name,amount})),
          taxes:employee.filter(row => row.amount !== 0 || row.type !== 'local').map(({name,amount}) => ({name,amount})),
          taxTotal
        };
        const prior = Object.fromEntries(tracked.map(([key,name]) => [key,hasAmount(value(name)) ? value(name) : null]));
        const supplementalTaxable = input.supplemental?.taxable;
        const selectedState = form.elements.sutaState.value || null;
        const state = ['sutaYtd','sutaWages','sutaRate'].some(name => hasAmount(value(name))) ? selectedState : null;
        const current = {
          gross:grossPay,deductions:subtotal,federalWages:input.federalWages,
          socialSecurityYtd:input.socialSecurityWages,medicareYtd:input.medicareWages,
          supplementalYtd:hasAmount(supplementalTaxable) ? supplementalTaxable
            : input.federalWages === pay.taxableGross || !pay.supplementalGross ? pay.supplementalGross : null,
          futaYtd:hasAmount(value('futaWages')) ? value('futaWages') : pay.wageBases.futaWages,
          sutaYtd:state ? (hasAmount(value('sutaWages')) ? value('sutaWages') : pay.wageBases.sutaWages) : null
        };
        const projected = Object.fromEntries(historyFields.map(([key]) => [key,
          hasAmount(prior[key]) && hasAmount(current[key]) ? money(prior[key] + current[key]) : null]));
        const report = statementPages(context.name,date,{...statement,payPeriod:context.payPeriod,loads:context.loads},current,projected,state,false);
        const statementPreview = element('details','','payroll-tax-group');
        statementPreview.append(element('summary','Statement preview'),report,
          statementActions(report,context.name,date));
        employee.push(...deductionsForStatement);
        const isMainTax = row => ['federal','fica','state'].includes(row.type);
        const additional = employee.filter(row => !isMainTax(row) &&
          !(row.type === 'local' && saved.settings.locality === 'none' && row.amount === 0));
        result.replaceChildren(
          ...(earnings.length ? [element('p','Gross cash pay ' + currency.format(grossPay))] : []),
          ...estimateSection('Main taxes',employee.filter(isMainTax)),
          ...(additional.length ? estimateSection('Other taxes and deductions',additional) : []),
          complete ? element('strong','Estimated take-home from entered amounts ' + currency.format(grossPay - subtotal))
            : element('p','Take-home estimate is unavailable until the rows marked Needs review are resolved.','muted'),
          ...estimateSection('Employer taxes',employer),statementPreview);
        if (officePaycheck) {
          const draft = button('Mark Stub as Draft', async () => {
            if (!active(context) || draft.disabled || !draft.isConnected || payDateInput.value !== date) return;
            const ref = paymentRef();
            if (!ref) {
              message('Enter a payment reference before marking this stub as a draft.',true);
              reference.querySelector('input').focus();
              return;
            }
            draft.disabled = true;
            try {
              const {error} = await supabaseClient.rpc('office_pay_stub_checklist', {
                action:'mark_draft',target_fleet:context.fleet,target_employee:context.reference,
                draft_date:date,payment_reference:ref,draft_period:context.payPeriod
              });
              if (error) throw error;
              if (active(context) && draft.isConnected) message('Stub marked Draft in the Office pay stub checklist.');
            } catch (error) {
              if (active(context) && draft.isConnected) message(error.message || 'Could not mark the stub as a draft.',true);
            } finally { draft.disabled = false; }
          });
          result.append(draft);
        }
        if (complete && subtotal <= grossPay && date <= today() && history && history.ref === paymentRef() && history.state === selectedState) {
          const confirm = field('confirmIssued','This payment has been issued and I verified the amounts shown.',{type:'checkbox'});
          const record = button('Record Paid Check',async () => {
            if (recording || !active(context) || !form.isConnected) return;
            if (reference && !paymentRef()) {
              message('Enter the reference for this payment, then calculate again.',true);
              reference.querySelector('input').focus();
              return;
            }
            if (!hasAmount(prior.gross) || !hasAmount(prior.deductions)) {
              foundingTotals.open = true;
              message('Enter verified prior YTD gross pay and total taxes and deductions, then calculate again.',true);
              form.elements.grossPrior.focus();
              return;
            }
            if (prior.deductions > prior.gross) {
              message('Prior YTD taxes and deductions cannot exceed prior YTD gross pay.',true);
              return;
            }
            if (input.supplemental && current.supplementalYtd === null) {
              payItems.details.open = true;
              message('Enter the verified federal taxable supplemental pay for this check, then calculate again.',true);
              form.elements.supplementalTaxable.focus();
              return;
            }
            recording = true;
            record.disabled = true;
            calculate.disabled = true;
            message('Recording paid check…');
            try {
              const savedCheck = await checkHistory(context,date,{
                action:'record',state_ui:state,payment_reference:paymentRef(),expected_revision:history.revision,
                check_data:{prior,amounts:current,statement}
              });
              if (!active(context) || !form.isConnected) return;
              showPaid(savedCheck);
              context.onRecorded?.();
              message('Paid check recorded.');
            } catch (error) {
              if (active(context) && form.isConnected) {
                const notice = error.message || 'Could not record this check.';
                clearResult();
                await refreshHistory();
                if (active(context) && form.isConnected) message(notice,true);
              }
            } finally {
              recording = false;
              record.disabled = !confirm.querySelector('input').checked;
              calculate.disabled = false;
            }
          },'primary-btn');
          const verify = confirm.querySelector('input');
          record.disabled = true;
          verify.addEventListener('change',() => { record.disabled = !verify.checked; });
          result.append(fieldset('Record payment',confirm,record));
        }
        message('');
      } catch (error) {
        result.replaceChildren();
        message(error.message || 'Could not calculate the estimate.',true);
      }
    });
  }

  async function loadPreview(context,date) {
    const token = {};
    context.request = token;
    body.replaceChildren();
    message('Loading tax elections…');
    try {
      const saved = await request(context,'read',date);
      if (!active(context) || context.request !== token) return;
      showPreview(context,date,saved);
      message('');
    } catch (error) {
      if (!active(context) || context.request !== token) return;
      body.replaceChildren(button('Try Again',() => loadPreview(context,date)));
      message(error.message || 'Could not load tax elections.',true);
    }
  }

  async function open(options) {
    if (!currentUser || !options.fleet || !options.reference) return;
    if (options.mode === '1099' && !payrollContractorTax.canPrepare()) return;
    const context = { ...options,user:currentUser };
    session = context;
    const date = options.mode === 'preview' && options.payDate || today();
    body.replaceChildren();
    title.textContent = options.mode !== 'preview' ? 'Withholding Forms & Elections'
      : options.salaryPay ? 'Create Salary Paycheck' : options.kind === 'office' ? 'Create Paycheck' : 'Pay & Taxes';
    if (!dialog.open) dialog.showModal();
    if (options.mode === '1099') return showContractorTax(context);
    if (options.mode === 'preview') return loadPreview(context,date);
    message('Loading tax elections…');
    try {
      const saved = await request(context,'read',date);
      if (!active(context)) return;
      showSettings(context,saved?.effective_on || date,saved);
      message('');
    } catch (error) {
      if (active(context)) message(error.message || 'Could not load tax elections.',true);
    }
  }

  function showContractorTax(context) {
    title.textContent = 'Prepare 1099-NEC';
    message('');
    const container = element('div');
    body.replaceChildren(element('p',context.name,'payroll-tax-person'),container);
    payrollContractorTax.mount(container, () => active(context) && container.isConnected, {...context,mode:'1099'});
  }

  function reset() {
    session = null;
    if (dialog.open) dialog.close();
    body.replaceChildren();
    message('');
  }

  dialog.addEventListener('close',() => { if (!dialog.open) reset(); });
  function savedOfficeStatement(record) {
    const totals = Object.fromEntries(Object.entries(record.amounts).map(([key, amount]) => {
      const prior = record.prior_totals[key];
      return [key, Number.isFinite(prior) && Number.isFinite(amount) ? money(prior + amount) : null];
    }));
    const name = record.name || 'Pay statement';
    const statement = statementPages(name,record.paid_on,record.statement,record.amounts,totals,record.ui_state,true);
    const result = element('div');
    result.append(statement,statementActions(statement,name,record.paid_on));
    return result;
  }

  return { open,reset,showSettlementYtd,savedOfficeStatement };
})();
