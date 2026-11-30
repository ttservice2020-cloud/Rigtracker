const mechanicWorkspace = (() => {
 const table='mechanic_workspace', bucket='mechanic-private-records';
 const by=id=>document.getElementById(id);
 const page=by('mechanicWorkspacePage'), body=by('mechanicWorkspaceBody'), status=by('mechanicWorkspaceStatus');
 const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
 const cash=n=>usd.format((Number(n)||0)/100);
 const esc=value=>escapeHtml(value ?? '');
 const today=()=>todayForZone(preferredZone);
 const labels={order:'Work Order',estimate:'Estimate',invoice:'Invoice',record:'Record',asset:'Asset',ledger:'Ledger Entry',branding:'Document Header'};
 const orderFields=[['company','Customer company'],['email','Customer email','email'],['make','Truck make'],['model','Truck model'],['year','Year','number'],['vin','VIN'],['plate','Plate'],['mileage','Mileage','number']];
 let activeTab, generation=0;
 function el(tag,value){const e=document.createElement(tag);if(value!=null)e.textContent=value;return e}
 function action(label, fn){const b=el('button',label);b.type='button';b.className='outline';b.onclick=()=>void run(fn,b);return b}
 function panel(){const p=el('section');p.className='panel';return p}
 function row(){const r=el('div');r.className='dispatch-actions';return r}
 function input(name,label,type='text',value='',required=false,extra=''){
  return '<label class="field">'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required ':'')+extra+'></label>';
 }
 function select(name,label,options,value){
  return '<label class="field">'+esc(label)+'<select name="'+name+'">'+options.map(o=>'<option'+(o===value?' selected':'')+'>'+esc(o)+'</option>').join('')+'</select></label>';
 }
 function notes(name,label,value=''){return '<label class="field">'+esc(label)+'<textarea name="'+name+'" maxlength="4000">'+esc(value)+'</textarea></label>'}
 function form(html, submitLabel, handler){
  const f=el('form');f.className='panel';f.innerHTML=html;
  const b=el('button',submitLabel);b.type='submit';b.className='primary-btn';f.append(b);
  f.onsubmit=e=>{e.preventDefault();void run(()=>handler(f),b)};
  return f;
 }
 async function run(fn, control){
  const user=currentUser, version=generation;
  if(control?.disabled)return;
  if(control)control.disabled=true;
  try{await fn()}catch(e){if(currentUser===user&&(version===generation||page.classList.contains('active')))status.textContent=e.message||'Could not complete that action.'}
  finally{if(control)control.disabled=false}
 }
 function data(f){return Object.fromEntries([...new FormData(f)].filter(([,v])=>typeof v==='string').map(([k,v])=>[k,v.trim()]))}
 function result(r){if(r.error)throw r.error;return r.data}
 async function list(kind){return result(await supabaseClient.from(table).select('id,kind,serial,data,created_at').eq('kind',kind).order('serial',{ascending:false}))}
 async function save(kind, values, id){
  const records=supabaseClient.from(table);
  return result(await (id?records.update({data:values}).eq('id',id):records.insert({kind,data:values})).select('id,kind,serial,data').single());
 }
 async function delivery(action, extra={}){return result(await supabaseClient.rpc('mechanic_work_order_delivery',{action,...extra}))}
 function number(doc){return doc.kind==='invoice'?doc.data.number:(doc.kind==='estimate'?'EST-':'WO-')+String(doc.serial).padStart(6,'0')}
 function caption(doc){return labels[doc.kind]+' '+number(doc)}
 function options(rows, label){return '<option value="">'+esc(label)+'</option>'+rows.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.label)+'</option>').join('')}
 function addTable(host, headings, rows){
  const table=el('table'), head=table.createTHead().insertRow();
  head.append(...headings.map(v=>el('th',v)));
  const b=table.createTBody();for(const values of rows)b.insertRow().append(...values.map(v=>el('td',v)));
  host.append(table);
 }
 function valueLine(host,label,value){if(value!==''&&value!=null)host.append(el('p',label+': '+value))}
 function documentHeader(brand={}){
  const v=el('div');
  if(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(brand.logo||'')){
   const logo=el('img');logo.src=brand.logo;logo.alt='Company logo';logo.dataset.reportLogo='';logo.style.maxWidth='180px';logo.style.maxHeight='80px';v.append(logo);
  }
  if(brand.name)v.append(el('h2',brand.name));
  if(brand.contact)v.append(el('p',brand.contact));
  return v;
 }
 function documentView(doc,brand={}){
  const v=el('div'),d=doc.data;v.append(documentHeader(brand));
  v.append(el('h3',caption(doc)));
  if(doc.kind==='invoice'){
   valueLine(v,'From',d.business);valueLine(v,'Bill to',d.customer);valueLine(v,'Date',d.issued);valueLine(v,'Due',d.due);
   const lines=d.lines||[];
   addTable(v,['Description','Quantity','Unit price','Amount'],lines.map(l=>[l.description,l.quantity,cash(l.rate),cash(l.total)]));
   v.append(el('h3','Total due: '+cash(lines.reduce((sum,l)=>sum+Number(l.total),0))));
   if(d.notes)v.append(el('p',d.notes));
   return v;
  }
  for(const [name,label] of orderFields)if(name!=='email')valueLine(v,label,d[name]);
  valueLine(v,'Work description',d.description);
  const parts=d.parts||[], labor=d.labor||{};
  addTable(v,['Part','Part number','Price'],parts.map(p=>[p.name,p.number,cash(p.price)]));
  if(labor.mode==='By time')valueLine(v,'Labor',labor.hours+' hours at '+cash(labor.rate)+' per hour');
  else valueLine(v,'Labor',cash(labor.rate));
  v.append(el('h3','Total: '+cash(parts.reduce((sum,p)=>sum+Number(p.price),0)+laborTotal(labor))));
  if(d.inspection?.inspector){
   v.append(el('h3','Annual DOT inspection'));
   for(const [key,label] of [['date','Date'],['inspector','Inspector'],['location','Location'],['defects','Defects'],['signature','Signature']])valueLine(v,label,d.inspection[key]);
   addTable(v,['Component','Result'],(d.inspection.checks||[]).map(c=>[c.label,c.result]));
  }
  return v;
 }
 function laborTotal(l){return l.mode==='By time'?Math.round(Number(l.hours)*Number(l.rate)):Number(l.rate)||0}
 function downloadBlob(file){reportPdf.download(file)}
 function emailDraft(recipient,subject){window.location.href='mailto:'+encodeURIComponent(recipient)+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent('Please attach the downloaded PDF before sending.')}
 async function brand(){return (await list('branding'))[0]?.data||{}}
 async function documentPanel(doc, received=false){
  const brandData=received?(doc.brand||{}):await brand();
  const card=panel(), view=documentView(doc,brandData), actions=row();
  card.append(view,actions);
  const pdf=()=>reportPdf.makeFile(view,caption(doc));
  actions.append(action('Download PDF',async()=>downloadBlob(await pdf())));
  if(received)return card;
  if(doc.data.email)actions.append(action('Email PDF',async()=>{
   const file=await pdf();downloadBlob(file);
   status.textContent='Attach '+file.name+' to the addressed email draft.';
   emailDraft(doc.data.email,caption(doc));
  }));
  const destinations=await delivery('destinations');
  if(destinations.length){
   const picker=el('select');picker.setAttribute('aria-label','Linked recipient');picker.innerHTML=options(destinations,'Select linked profile');
   actions.append(picker,action('Send to linked profile',async()=>{
    if(!picker.value)throw Error('Choose a linked profile.');
    await delivery('send',{document_id:doc.id,destination:picker.value});status.textContent='Shared '+caption(doc)+'.';
   }));
  }
  return card;
 }
 const cents=s=>Math.round(Number(s||0)*100);
 function addPart(host, part={}){
  const r=el('fieldset');r.className='form-grid fleet-account-fields';
  r.innerHTML=input('name','Part name','text',part.name||'',true)+input('part','Part number','text',part.number||'')+
   input('price','Price (USD)','number',part.price==null?'':part.price/100,true,'min="0" max="9999999" step=".01"');
  r.append(action('Remove part',()=>r.remove()));host.append(r);
 }
 function orderEditor(kind, existing, template={}){
  const d=existing?.data||template, card=panel(), parts=el('div');let inspectFields;
  const f=form('<h2>'+esc(existing?caption(existing):'New '+labels[kind])+'</h2><div class="form-grid fleet-account-fields">'+
   orderFields.map(([key,label,type])=>input(key,label,type,d[key]||'',key==='company',type==='number'?'min="0" max="'+(key==='year'?9999:99999999)+'"':'maxlength="160"')).join('')+'</div>'+
   notes('description','Work description',d.description)+'<h3>Parts</h3><div data-parts></div><h3>Labor</h3><div class="form-grid fleet-account-fields">'+
   select('mode','Labor type',['By job','By time'],d.labor?.mode||'By job')+
   input('hours','Hours','number',d.labor?.hours||'',false,'min=".01" max="99999" step=".01"')+
   input('rate','Labor price (USD)','number',d.labor?.rate==null?'':d.labor.rate/100,true,'min="0" max="9999999" step=".01"')+
   '</div><div data-inspection></div>', 'Save '+labels[kind].toLowerCase(), async f=>{
    let values=data(f);
    values.parts=[...parts.children].map(r=>({name:r.querySelector('[name=name]').value.trim(),number:r.querySelector('[name=part]').value.trim(),price:cents(r.querySelector('[name=price]').value)}));
    values.labor={mode:values.mode,hours:values.mode==='By time'?Number(values.hours):0,rate:cents(values.rate)};
    for(const k of ['name','part','price','mode','hours','rate'])delete values[k];
    if(inspectFields){
     const components=[...inspectFields.querySelectorAll('select')];
     values.inspection=Object.fromEntries([...inspectFields.querySelectorAll('input:not([type=checkbox]),textarea')].map(e=>[e.name,e.value.trim()]));
     if(!inspectFields.querySelector('[name=qualified]').checked)throw Error('Confirm that the inspector is qualified.');
     values.inspection.checks=components.map(e=>({label:e.dataset.component,result:e.value}));
    }
    const doc=await save(kind,values,existing?.id);await openTab(activeTab,doc);status.textContent=caption(doc)+' saved.';
   });
  f.querySelector('[data-parts]').append(parts,action('Add part',()=>{if(parts.children.length<50)addPart(parts)}));
  for(const part of d.parts||[])addPart(parts,part);
  const updateLabor=()=>{const time=f.elements.mode.value==='By time';const hours=f.elements.hours;hours.disabled=!time;hours.required=time;hours.closest('label').hidden=!time;f.elements.rate.closest('label').firstChild.textContent=time?'Hourly rate (USD)':'Flat labor charge (USD)'};
  f.elements.mode.addEventListener('change',updateLabor);updateLabor();
  if(kind==='order'){
   const slot=f.querySelector('[data-inspection]');
   const begin=()=>{
    const old=d.inspection||{};
    inspectFields=el('fieldset');
    const title=el('legend','Annual DOT inspection');inspectFields.append(title);
    const fields=el('div');fields.innerHTML=input('date','Inspection date','date',old.date||today(),true)+input('inspector','Qualified inspector', 'text',old.inspector||'',true)+
     input('location','Inspection location','text',old.location||'',true)+notes('defects','Defects or repairs',old.defects)+input('signature','Inspector signature','text',old.signature||'',true)+
     '<label><input type="checkbox" name="qualified" required '+(old.signature?'checked':'')+'> I meet the inspector qualifications.</label>';
    inspectFields.append(fields);
    for(const [group,items] of annualDotChecklist){
     const section=el('fieldset');section.append(el('legend',group));
     for(const label of items){
      const control=el('label',label), picker=el('select');picker.dataset.component=group+': '+label;picker.required=true;
      picker.append(...['','Pass','Needs repair','N/A'].map(v=>new Option(v||'Select result',v)));
      picker.value=(old.checks||[]).find(c=>c.label===picker.dataset.component)?.result||'';
      control.append(picker);section.append(control);
     }
     inspectFields.append(section);
    }
    slot.replaceChildren(inspectFields);
   };
   if(d.inspection)begin();else slot.append(action('Add annual DOT inspection',begin));
  }
  card.append(f);return card;
 }
 async function documents(kind, selected){
  const user=currentUser,v=generation, docs=await list(kind);
  if(v!==generation||user!==currentUser)return;
  const controls=row();controls.append(action('New '+labels[kind].toLowerCase(),()=>openTab(activeTab,{new:true})));
  for(const doc of docs)controls.append(action(number(doc),()=>openTab(activeTab,doc)));
  body.append(controls);
  if(selected?.new||!docs.length){body.append(orderEditor(kind,null,selected?.template));return}
  const doc=selected||docs[0], card=await documentPanel(doc);
  if(v!==generation||user!==currentUser)return;
  card.append(action('Edit '+labels[kind].toLowerCase(),()=>{const e=orderEditor(kind,doc);card.replaceWith(e)}));
  if(kind==='estimate')card.append(action('Create work order from estimate',()=>openTab('Work Orders',{new:true,template:doc.data})));
  if(kind==='order')card.append(action('Upload work order receipt',()=>openTab('Records',doc)));
  body.append(card);
 }
 async function records(selected){
  const v=generation, [uploads,invoices,orders]=await Promise.all([list('record'),list('invoice'),list('order')]);
  if(v!==generation)return;
  const f=form('<h2>Upload a private record</h2>'+select('category','Category',['Receipt','Bank record','Other document'],'Receipt')+
   '<label class="field">Work order<select name="work_order">'+options(orders.map(o=>({id:o.id,label:number(o)})),'No work order')+'</select></label>'+
   '<label class="field">File<input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx" required></label>','Upload record',async f=>{
    const file=f.elements.file.files[0];
    if(!file||file.size>20971520)throw Error('Choose a supported file up to 20 MB.');
    const work=orders.find(o=>o.id===f.elements.work_order.value);
    const path=currentUser.id+'/'+crypto.randomUUID();
    const contentTypes={pdf:'application/pdf',jpeg:'image/jpeg',jpg:'image/jpeg',png:'image/png',webp:'image/webp',csv:'text/csv',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
    const mime=contentTypes[file.name.split('.').pop().toLowerCase()];
    if(!mime)throw Error('Choose a PDF, image, CSV or XLSX file.');
    result(await supabaseClient.storage.from(bucket).upload(path,file,{contentType:mime}));
    try{await save('record',{name:file.name,path,category:f.elements.category.value,work_order:work?.id||'',order_number:work?number(work):''})}
    catch(error){await supabaseClient.storage.from(bucket).remove([path]);throw error}
    await openTab('Records');status.textContent='Private record saved.';
   });
  if(selected?.kind==='order')f.elements.work_order.value=selected.id;
  body.append(f);
  const card=panel();card.append(el('h2','Receipts and documents'));
  addTable(card,['File','Category','Work order'],uploads.map(r=>[r.data.name,r.data.category,r.data.order_number||'']));
  for(const record of uploads)card.append(action('Download '+record.data.name,async()=>{
   const blob=result(await supabaseClient.storage.from(bucket).download(record.data.path));downloadBlob(new File([blob],record.data.name,{type:blob.type}));
  }));
  card.append(action('Export records spreadsheet (CSV)',()=>exportCsv('Mechanic-records.csv',
   [['File','Category','Work order','Uploaded'],...uploads.map(r=>[r.data.name,r.data.category,r.data.order_number,r.created_at])])));
  body.append(card);
  const invoiceCard=panel();invoiceCard.append(el('h2','Saved invoices'),action('New invoice',()=>mechanicInvoices.open()));
  for(const invoice of invoices)invoiceCard.append(action(caption(invoice),()=>openTab('Records',{invoice})));
  body.append(invoiceCard);
  if(selected?.invoice){const preview=await documentPanel(selected.invoice);if(v===generation)body.append(preview)}
 }
 function exportCsv(name, rows){
  const quote=value=>{let s=String(value??'');if(/^[=+@\t\r]/.test(s)||/^-(?!\d)/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
  downloadBlob(new File([rows.map(r=>r.map(quote).join(',')).join('\r\n')],name,{type:'text/csv'}));
 }
 async function assets(selected){
  const v=generation, rows=await list('asset');if(v!==generation)return;
  const d=selected?.data||{};
  body.append(form('<h2>'+ (selected?'Edit asset':'Add asset')+'</h2>'+
   select('type','Asset type',['Shop equipment','Tool','Customer truck','Customer trailer','Other'],d.type||'Shop equipment')+
   input('name','Name or unit number','text',d.name||'',true,'maxlength="150"')+
   orderFields.filter(([k])=>k!=='email').map(([k,label,t])=>input(k,label,t,d[k]||'',false,t==='number'?'min="0"':'maxlength="160"')).join('')+
   notes('notes','Asset notes',d.notes),'Save asset',async f=>{await save('asset',data(f),selected?.id);await openTab('Assets');status.textContent='Asset saved.'}));
  const card=panel();card.append(el('h2','Saved assets'));
  addTable(card,['Name','Type','Company','VIN or plate'],rows.map(r=>[r.data.name,r.data.type,r.data.company,r.data.vin||r.data.plate||'']));
  for(const r of rows)card.append(action('Edit '+r.data.name,()=>openTab('Assets',r)));body.append(card);
 }
 function csvRows(text){
  const rows=[];let row=[],field='',quoted=false;
  const source=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  for(let i=0;i<source.length;i++){
   const c=source[i];
   if(c==='"'){
    if(quoted&&source[i+1]==='"'){field+='"';i++}
    else if(quoted||field==='')quoted=!quoted;
    else throw Error('Invalid CSV quoting.');
   }else if(!quoted&&c===','){row.push(field);field=''}
   else if(!quoted&&c==='\n'){row.push(field);if(row.some(Boolean))rows.push(row);row=[];field=''}
   else field+=c;
  }
  if(quoted)throw Error('The CSV has an unclosed quoted value.');
  row.push(field);if(row.some(Boolean))rows.push(row);return rows;
 }
 function ledgerImport(){
  return form('<h2>Import ledger CSV</h2><p>Columns: Date (YYYY-MM-DD), Direction (Income, Expense, or Transfer), Amount, Category, and optional Description.</p><label class="field">CSV file<input name="csv" type="file" accept=".csv,text/csv" required></label>','Import CSV',async f=>{
   const file=f.elements.csv.files[0];
   if(!file||file.size>1048576)throw Error('Choose a CSV file no larger than 1 MB.');
   const [head,...rows]=csvRows(await file.text()), fields=head?.map(x=>x.trim().toLowerCase())||[];
   if(!rows.length||rows.length>500||!['date','direction','amount','category'].every(x=>fields.includes(x)))throw Error('Include the required columns and 1–500 rows.');
   const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
   const digest=[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
   const existing=new Set((await list('ledger')).map(r=>r.data.import_key));
   const records=rows.map((row,i)=>{
    const get=key=>(row[fields.indexOf(key)]||'').trim();
    const date=get('date'), type={income:'Income',expense:'Expense',transfer:'Transfer'}[get('direction').toLowerCase()];
    const amount=get('amount').replace(/[$,]/g,''), category=get('category'), description=get('description');
    const stamp=new Date(date+'T00:00:00Z');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(+stamp)||stamp.toISOString().slice(0,10)!==date||
      !type||!/^\d{1,8}(?:\.\d{1,2})?$/.test(amount)||Number(amount)<=0||!category||category.length>100||description.length>4000)
     throw Error('Check the date, direction, amount and category on CSV line '+(i+2)+'.');
    return {kind:'ledger',data:{date,type,amount:cents(amount),category,description,import_key:digest+':'+i}};
   }).filter(r=>!existing.has(r.data.import_key));
   if(records.length)result(await supabaseClient.from(table).insert(records));
   await openTab('Ledger');status.textContent=records.length?records.length+' ledger entries imported.':'This CSV was already imported.';
  });
 }
 async function ledger(selected){
  const v=generation, [rows,invoices,orders,uploads]=await Promise.all([list('ledger'),list('invoice'),list('order'),list('record')]);
  if(v!==generation)return;
  const d=selected?.data||{}, links=[...invoices,...orders,...uploads].map(doc=>({id:doc.id,label:doc.kind==='record'?doc.data.name:caption(doc)}));
  const f=form('<h2>'+ (selected?'Edit ledger entry':'Add ledger entry')+'</h2>'+
   select('type','Direction',['Income','Expense','Transfer'],d.type||'Income')+
   input('date','Date','date',d.date||today(),true)+input('amount','Amount (USD)','number',d.amount==null?'':d.amount/100,true,'min=".01" max="99999999" step=".01"')+
   input('category','Category','text',d.category||'',true,'maxlength="100"')+notes('description','Description',d.description)+
   '<label class="field">Related record<select name="reference">'+options(links,'None')+'</select></label>','Save entry',async f=>{
    const values=data(f);values.amount=cents(values.amount);await save('ledger',values,selected?.id);await openTab('Ledger');status.textContent='Ledger entry saved.';
   });
  f.elements.reference.value=d.reference||'';
  const card=panel(), filters=el('div'), entries=el('div');
  filters.className='form-grid fleet-account-fields';filters.innerHTML=input('from','Start date','date')+input('to','End date','date');
  const filtered=()=>rows.filter(r=>{const [a,b]=[...filters.querySelectorAll('input')].map(e=>e.value);return (!a||r.data.date>=a)&&(!b||r.data.date<=b)}).sort((a,b)=>b.data.date.localeCompare(a.data.date));
  const sheet=(r)=>[r.data.date,r.data.type,cash(r.data.amount),r.data.category,r.data.description,links.find(l=>l.id===r.data.reference)?.label||''];
  const headings=['Date','Direction','Amount','Category','Description','Related record'];
  const paint=()=>{
   const shown=filtered();const sum=type=>shown.filter(r=>r.data.type===type).reduce((n,r)=>n+Number(r.data.amount),0);
   entries.replaceChildren(el('p','Income '+cash(sum('Income'))+' · Expenses '+cash(sum('Expense'))+' · Net '+cash(sum('Income')-sum('Expense'))));
   addTable(entries,headings,shown.map(sheet));
   for(const r of shown)entries.append(action('Edit '+r.data.date+' '+r.data.category,()=>openTab('Ledger',r)));
  };
  filters.addEventListener('change',paint);paint();
  card.append(el('h2','Ledger activity'),filters,entries,action('Export ledger (CSV)',()=>exportCsv('Mechanic-ledger.csv',[headings,...filtered().map(sheet)])));
  body.append(f,card,ledgerImport());
 }
 async function logoData(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5242880)throw Error('Choose a JPG, PNG or WebP logo up to 5 MB.');
  const image=await createImageBitmap(file);
  try{
   const c=el('canvas'), scale=Math.min(1,480/image.width,220/image.height);c.width=Math.max(1,Math.round(image.width*scale));c.height=Math.max(1,Math.round(image.height*scale));
   const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height);
   return c.toDataURL('image/jpeg',.75);
  }finally{image.close()}
 }
 async function branding(){
  const v=generation, doc=(await list('branding'))[0], d=doc?.data||{};if(v!==generation)return;
  body.append(form('<h2>Document header</h2>'+input('name','Business name','text',d.name||'',false,'maxlength="150"')+
   notes('contact','Contact details and phone',d.contact)+'<label class="field">Company logo<input name="logo" type="file" accept="image/png,image/jpeg,image/webp"></label>'+
   '<label><input name="remove_logo" type="checkbox"> Remove existing logo</label>', 'Save header',async f=>{
    const file=f.elements.logo.files[0];const logo=file?await logoData(file):f.elements.remove_logo.checked?'':d.logo||'';
    await save('branding',{name:f.elements.name.value.trim(),contact:f.elements.contact.value.trim(),logo},doc?.id);
    await openTab('Document Header');status.textContent='Document header saved.';
   }));
 }
 async function inbox(){
  const v=generation, docs=await delivery('received');if(v!==generation)return;
  if(!docs.length)body.append(el('p','No shared documents.'));
  for(const doc of docs){const card=await documentPanel(doc,true);if(v!==generation)return;body.append(card)}
 }
 const renderers={'Work Orders':s=>documents('order',s),'Estimates':s=>documents('estimate',s),Records:records,Assets:assets,Ledger:ledger,'Document Header':branding,'Shared Documents':inbox};
 async function openTab(tab, selected){
  if(!currentUser)return;
  const role=accountTypeFor(currentUser);
  if(tab!=='Shared Documents'&&role!=='mechanic')return;
  const v=++generation;activeTab=tab;showPage(page.id);by('mechanicWorkspaceTitle').textContent=tab;
  const nav=by('mechanicWorkspaceNav');
  nav.replaceChildren(...(role==='mechanic'?Object.keys(renderers).filter(t=>t!=='Shared Documents').map(t=>{
    const btn=action(t,()=>openTab(t));btn.setAttribute('aria-pressed',String(t===tab));return btn;
  }).concat(action('Fleet Messaging',()=>companyMessaging.open())):[]));
  body.replaceChildren();status.textContent='Loading…';
  await renderers[tab](selected);
  if(v===generation&&status.textContent==='Loading…')status.textContent='';
 }
 function open(tab='Work Orders'){void run(()=>openTab(tab))}
 function reset(){generation++;body.replaceChildren();status.textContent=''}
 function saveInvoice(data){return save('invoice',data)}
 by('mechanicWorkspaceBack').onclick=()=>{
  const role=accountTypeFor(currentUser);
  if(role==='fleet')showFleetSection('dashboard');
  else if(role==='driver')showPage('dashboardPage');
  else void openOwnRigTrackerProfile();
 };
 return {open,reset,saveInvoice,brand,documentHeader};
})();
