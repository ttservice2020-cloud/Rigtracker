const mechanicWorkspace = (() => {
 const table='mechanic_workspace', bucket='mechanic-private-records';
 const by=id=>document.getElementById(id);
 const page=by('mechanicWorkspacePage'), body=by('mechanicWorkspaceBody'), status=by('mechanicWorkspaceStatus');
 const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
 const cash=n=>usd.format((Number(n)||0)/100);
 const esc=value=>escapeHtml(value ?? '');
 const today=()=>todayForZone(preferredZone);
 const labels={order:'Work Order',estimate:'Estimate',invoice:'Invoice',record:'Record',asset:'Asset',ledger:'Ledger Entry',branding:'Document Header'};
 const orderCustomerFields=[['company','Customer company'],['unit_number','Unit number'],['email','Customer email','email']];
 const orderPhoneFields=[['customer_phone','Customer phone','tel'],['phone_extension','Ext.']];
 const orderTruckFields=[['make','Truck make'],['model','Truck model'],
  ['year','Year','number'],['vin','VIN'],['plate','Plate'],['mileage','Mileage','number']];
 const orderFields=[...orderCustomerFields,...orderPhoneFields,...orderTruckFields];
 const taxCategories={part:'Parts',labor:'Labor',service:'Shop service'};
 const maxTaxRules=12;
 const maxPartPrice=999999900;
 const maxParts=50;
 let activeTab, generation=0, invoiceSearch='';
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
  f.onsubmit=e=>{e.preventDefault();void run(()=>handler(f,e.submitter),e.submitter||b)};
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
 const documentColumns='id,kind,serial,data,work_order_number';
 function recordsQuery(kind){return supabaseClient.from(table).select(documentColumns+',created_at').eq('kind',kind).order('serial',{ascending:false})}
 async function list(kind){return result(await recordsQuery(kind))}
 const normalized=value=>String(value??'').trim().toUpperCase();
 async function matchingWorkOrder(company,unit,isCurrent){
  const pageSize=100;
  for(let offset=0;isCurrent();offset+=pageSize){
   const orders=result(await recordsQuery('order').eq('data->>unit_number',unit).range(offset,offset+pageSize-1));
   const match=orders.find(order=>normalized(order.data.company)===company);
   if(match||orders.length<pageSize)return match;
  }
 }
 async function listInvoices(){
  const user=currentUser, invoices=[], pageSize=250;
  while(currentUser===user){
   const next=result(await recordsQuery('invoice').range(invoices.length,invoices.length+pageSize-1));
   invoices.push(...next);
   if(next.length<pageSize)break;
  }
  return invoices;
 }
 async function save(kind, values, id){
  const records=supabaseClient.from(table);
  return result(await (id?records.update({data:values}).eq('id',id):records.insert({kind,data:values})).select(documentColumns).single());
 }
 async function delivery(action, extra={}){return result(await supabaseClient.rpc('mechanic_work_order_delivery',{action,...extra}))}
 function number(doc){
  if(doc.kind==='invoice')return doc.data.number;
  if(doc.work_order_number)return doc.work_order_number;
  if(doc.kind==='estimate'&&doc.data.work_order_number)return doc.data.work_order_number;
  return (doc.kind==='estimate'?'EST-':'WO-')+String(doc.serial).padStart(6,'0');
 }
 function estimateFromWorkOrder(order){
  const {inspection,...data}=order.data;
  return {kind:'estimate',data:{...data,work_order_number:number(order)}};
 }
 function caption(doc){return [labels[doc.kind],number(doc)].filter(Boolean).join(' ')}
 function documentTitle(doc,brand){
  const custom=brand.template?.[doc.kind+'_title'];
  return custom?[custom,number(doc)].filter(Boolean).join(' '):caption(doc);
 }
 function addTemplateFooter(view,brand){
  if(brand.template?.footer)view.append(el('p',brand.template.footer));
 }
 function options(rows, label){return '<option value="">'+esc(label)+'</option>'+rows.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.label)+'</option>').join('')}
 function addTable(host, headings, rows){
  const table=el('table'), head=table.createTHead().insertRow();
  head.append(...headings.map(v=>el('th',v)));
  const b=table.createTBody();for(const values of rows)b.insertRow().append(...values.map(v=>el('td',v)));
  host.append(table);
  return table;
 }
 function valueLine(host,label,value){if(value!==''&&value!=null)host.append(el('p',label+': '+value))}
 function invoiceTotal(invoice){
  return (invoice.data.lines||[]).reduce((sum,line)=>sum+(Number(line.total)||0),0);
 }
 function documentHeader(brand={}, invoice=false){
  const v=el('div');
  if(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(brand.logo||'')){
   const logo=el('img');logo.src=brand.logo;logo.alt=invoice?'Shop logo or business card':'Company logo';logo.dataset.reportLogo='';
   if(!invoice){logo.style.maxWidth='180px';logo.style.maxHeight='80px'}
   v.append(logo);
  }
  if(brand.name)v.append(el('h2',brand.name));
  if(brand.contact)v.append(el('p',brand.contact));
  return v;
 }
 const invoiceDetailRows=[
  [['customer','Customer company'],['email','Customer email'],['customer_phone','Customer phone'],['unit_number','Unit number']],
  [['make','Make'],['model','Model'],['year','Year'],['vin','VIN']],
  [['plate','Plate'],['mileage','Mileage'],['tech_name','Tech name'],['service_date','Service date']],
 ];
 function invoiceWorkDetails(order){
  const keys=[...invoiceDetailRows.flat().slice(2).map(([key])=>key),'phone_extension'];
  return Object.fromEntries(keys.filter(key=>order[key]!=null&&order[key]!=='').map(key=>[key,order[key]]));
 }
 function invoiceLineKind(line){
  if(line.kind)return line.kind;
  if(/^Labor(?: \(hours\))?$/i.test(line.description))return 'labor';
  if(/^Shop service$/i.test(line.description))return 'service';
  return 'part';
 }
 const invoicePartColumns=[
  {key:'part_description',label:'Part name',option:'Part description',weight:36,value:(_line,description)=>description},
  {key:'part_number',label:'Part number',weight:21,value:(_line,_description,number)=>number},
  {key:'quantity',label:'Qty',option:'Quantity',weight:9,numeric:true,value:line=>line.quantity},
  {key:'unit_price',label:'Unit price',weight:17,numeric:true,value:line=>cash(line.rate)},
  {key:'amount',label:'Amount',weight:17,numeric:true,value:line=>cash(line.total)},
 ];
 const invoiceVisibilityChoices=[
  ...invoicePartColumns.slice(0,-1).map(({key,label,option})=>[key,option||label]),
  ['job_description','Job description'],
 ];
 function invoiceDocument(doc,brand){
  const d=doc.data, sheet=el('article');
  sheet.className='mechanic-invoice-sheet';
  sheet.dataset.reportInvoice='';
  const header=el('header'), identity=el('div');
  const business=documentHeader({...brand,name:d.business||brand.name},true);
  const finalNumber=/^INV-[0-9]{9}$/.test(d.number)?d.number:null;
  identity.append(el('h3',finalNumber||d.work_order_number||documentTitle(doc,brand)));
  for(const [label,value] of [[finalNumber?'Work order':'Invoice number',finalNumber?d.work_order_number:d.number],
   ['Issue date',d.issued],['Due date',d.due],['Paid on',d.paid_on]]){
   valueLine(identity,label,value);
  }
  header.append(identity,business);
  sheet.append(header);

  function detailsRow(fields){
   const facts=el('dl');
   facts.className='mechanic-invoice-facts';
   for(const [label,value] of fields){
    const cell=el('div');cell.append(el('dt',label),el('dd',value??'—'));facts.append(cell);
   }
   sheet.append(facts);
  }
  const details={...d.work_details,customer:d.customer,email:d.email};
  if(details.phone_extension)details.customer_phone=[details.customer_phone,'ext. '+details.phone_extension].filter(Boolean).join(' ');
  for(const fields of invoiceDetailRows)detailsRow(fields.map(([key,label])=>[label,details[key]||'—']));

  sheet.append(el('hr'),el('h4','Parts'));
  const lines=d.lines||[];
  const parts=lines.filter(line=>invoiceLineKind(line)==='part');
  const charges=lines.filter(line=>invoiceLineKind(line)!=='part');
  const hidden=new Set(Array.isArray(d.hidden_invoice_fields)?d.hidden_invoice_fields:[]);
  const columns=invoicePartColumns.filter(({key})=>key==='amount'||!hidden.has(key));
  const partTable=addTable(sheet,columns.map(column=>column.label),parts.map(line=>{
   const [name,partNumber='']=String(line.description??'').split(' · Part #');
   return columns.map(column=>column.value(line,name,partNumber));
  }));
  partTable.className='mechanic-document-parts';
  const totalWeight=columns.reduce((sum,column)=>sum+column.weight,0);
  columns.forEach(({weight,numeric},index)=>{
   const header=partTable.tHead.rows[0].cells[index];
   header.dataset.invoiceWeight=weight/totalWeight;
   header.style.width=(weight/totalWeight*100)+'%';
   for(const row of partTable.rows)row.cells[index].style.textAlign=numeric?'right':'left';
   if(numeric)header.dataset.invoiceNumeric='';
  });
  if(!parts.length)sheet.append(el('p','No parts charged.'));
  if(d.notes&&!hidden.has('job_description')){sheet.append(el('h4','Job description'),el('p',d.notes))}
  const taxes=charges.filter(line=>invoiceLineKind(line)==='tax');
  for(const charge of charges.filter(line=>invoiceLineKind(line)!=='tax')){
   const label=charge.description+(charge.quantity===1?'':' ('+charge.quantity+' × '+cash(charge.rate)+')');
   valueLine(sheet,label,cash(charge.total));
  }
  const sum=rows=>rows.reduce((total,line)=>total+(Number(line.total)||0),0);
  if(taxes.length)valueLine(sheet,'Subtotal',cash(sum(lines)-sum(taxes)));
  for(const tax of taxes)valueLine(sheet,tax.description,cash(tax.total));
  sheet.append(el('hr'));
  detailsRow([
   ['Parts Total',cash(sum(parts))],
   ['Labor Total',cash(sum(charges.filter(line=>invoiceLineKind(line)==='labor')))],
   ['Gross Total',cash(invoiceTotal(doc))],
  ]);
  const notice=brand.template?.invoice_notice??brand.template?.footer;
  if(notice)sheet.append(el('p',notice));
  return sheet;
 }
 function documentView(doc,brand={}){
  if(doc.kind==='invoice')return invoiceDocument(doc,brand);
  const v=el('div'),d=doc.data;v.append(documentHeader(brand));
  const heading=el('h3',documentTitle(doc,brand));heading.className='no-print';v.append(heading);
  for(const [name,label] of orderFields){
   if(name!=='email'&&(['company','unit_number','customer_phone','phone_extension'].includes(name)||brand.template?.show_truck!==false))valueLine(v,label,d[name]);
  }
  if(doc.kind==='order'){
   valueLine(v,'Tech name',d.tech_name);valueLine(v,'Service date',d.service_date);
  }
  if(brand.template?.show_description!==false)valueLine(v,'Work description',d.description);
  const parts=d.parts||[], labor=d.labor||{};
  const partTable=addTable(v,['Part','Part number','Qty','Unit price','Amount'],parts.map(part=>{
   const quantity=part.quantity??1;
   return [part.name,part.number,quantity,cash(part.price),cash(lineTotal(quantity,part.price))];
  }));
  partTable.className='mechanic-document-parts';
  const shopService=Number(d.shop_service)||0;
  if(shopService>0)valueLine(v,'Shop service',cash(shopService));
  if(labor.mode==='By time')valueLine(v,'Labor',labor.hours+' hours at '+cash(labor.rate)+' per hour');
  else valueLine(v,'Labor',cash(labor.rate));
  if(d.inspection?.inspector){
   v.append(el('h3','Annual DOT inspection'));
   for(const [key,label] of [['date','Date'],['inspector','Inspector'],['location','Location'],['defects','Defects'],['signature','Signature']])valueLine(v,label,d.inspection[key]);
   addTable(v,['Component','Result'],(d.inspection.checks||[]).map(c=>[c.label,c.result]));
  }
  const totals=orderAmounts(parts,labor,shopService,d.tax_exempt?[]:d.tax_rules);
  if(totals.taxes.length)valueLine(v,'Subtotal',cash(totals.subtotal));
  for(const tax of totals.taxes)valueLine(v,tax.description,cash(tax.total));
  const summary=addTable(v,['Parts '+cash(totals.parts),'Labor '+cash(totals.labor),'Gross '+cash(totals.gross)],[]);
  summary.className='mechanic-document-totals';
  summary.setAttribute('aria-label','Customer totals');
  addTemplateFooter(v,brand);
  return v;
 }
 function lineTotal(quantity,rate){
  const hundredths=Math.round((Number(quantity)||0)*100);
  const cents=Number(rate)||0;
  const whole=Math.trunc(hundredths/100);
  return whole*cents+Math.round((hundredths-whole*100)*cents/100);
 }
 function taxLines(lines,rules){
  const bases={part:0,labor:0,service:0};
  for(const line of lines){
   const kind=invoiceLineKind(line);
   if(Object.hasOwn(bases,kind))bases[kind]+=line.total;
  }
  return (rules||[]).flatMap(({name,rate,categories})=>{
   const base=categories.reduce((sum,category)=>sum+bases[category],0);
   if(!Number.isSafeInteger(base)||base<=0)return [];
   // Rates are stored in ten-thousandths of a percentage point.
   const total=Number((BigInt(base)*BigInt(rate)+500000n)/1000000n);
   return total>0?[{kind:'tax',description:name+' ('+rate/10000+'%)',quantity:1,rate:total,total}]:[];
  });
 }
 function orderAmounts(parts,labor,shopService,rules){
  const partsCost=parts.reduce((sum,part)=>sum+lineTotal(part.quantity??1,part.price),0);
  const laborCost=lineTotal(labor.mode==='By time'?labor.hours:1,labor.rate);
  const subtotal=partsCost+laborCost+shopService;
  const taxes=taxLines([{kind:'part',total:partsCost},{kind:'labor',total:laborCost},{kind:'service',total:shopService}],rules);
  return {parts:partsCost,labor:laborCost,subtotal,taxes,gross:subtotal+taxes.reduce((sum,line)=>sum+line.total,0)};
 }
 function orderTotals(kind){
  const view=el('dl');view.className='dispatch-detail-facts';
  const amounts=[labels[kind]+' Total','Parts Total','Labor Total'].map(label=>{
   const cell=el('div'), amount=el('dd');
   cell.append(el('dt',label),amount);view.append(cell);
   return amount;
  });
  amounts[0].setAttribute('aria-live','polite');
  const taxSummary=el('div');
  taxSummary.setAttribute('aria-live','polite');
  view.append(taxSummary);
  function update(parts,labor,shopService,rules){
   const totals=orderAmounts(parts,labor,shopService,rules);
   taxSummary.replaceChildren();
   taxSummary.hidden=!totals.taxes.length;
   if(totals.taxes.length){
    taxSummary.append(el('dt','Subtotal'),el('dd',cash(totals.subtotal)));
    for(const tax of totals.taxes)taxSummary.append(el('dt',tax.description),el('dd',cash(tax.total)));
   }
   [totals.gross,totals.parts,totals.labor].forEach((value,i)=>{
    const formatted=cash(value);
    if(amounts[i].textContent!==formatted)amounts[i].textContent=formatted;
   });
  }
  return {view,update};
 }
 function downloadBlob(file){reportPdf.download(file)}
 async function brand(){return (await list('branding'))[0]?.data||{}}
 async function documentPanel(doc, received=false){
  const brandData=received?(doc.brand||{}):await brand();
  if(!received&&doc.kind==='invoice'&&!doc.data.work_details&&doc.data.work_order_id){
   const order=result(await recordsQuery('order').eq('id',doc.data.work_order_id).maybeSingle());
   if(order)doc={...doc,data:{...doc.data,work_details:invoiceWorkDetails(order.data)}};
  }
  const card=panel(), view=documentView(doc,brandData), actions=row();
  card.append(view,actions);
  const title=documentTitle(doc,brandData),pdf=()=>reportPdf.makeFile(view,title);
  actions.append(action('Download PDF',async()=>downloadBlob(await pdf())));
  if(received)return card;
  const emailLabel='Email '+labels[doc.kind].toLowerCase();
  actions.append(action(emailLabel,()=>mechanicEmail.open({
   label:emailLabel,email:doc.data.email,subject:title,
   body:'Please see the attached '+labels[doc.kind].toLowerCase()+'.',file:pdf,
  })));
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
 const partMoneyAttributes='min="0" max="9999999" step=".01" inputmode="decimal"';
 function addPart(host, part, {markedCost,vendorTax}, onChange, onRemove){
  const r=el('fieldset');r.className='mechanic-part-row';r.setAttribute('aria-label','Part');
  const cost=vendorTax?.cost??markedCost??part.price;
  r.innerHTML=input('name','Part name','text',part.name||'',true)+input('part','Part number','text',part.number||'')+
   input('quantity','Qty','number',part.quantity??1,true,'min=".01" max="99999.99" step=".01" inputmode="decimal"')+
   input('price','Unit cost before tax','number',cost==null?'':cost/100,true,partMoneyAttributes);
  r.querySelector('[name=quantity]').setAttribute('aria-label','Quantity');
  const choice=el('label'), toggle=el('input');
  choice.className='mechanic-markup-toggle';toggle.type='checkbox';
  toggle.name='apply_markup';toggle.checked=markedCost!=null;
  toggle.addEventListener('change',onChange);
  choice.append(toggle,'Apply markup');
  function readout(label,attribute){
   const cell=el('div'), value=el('output');
   cell.className='mechanic-part-readout';
   value.setAttribute(attribute,'');value.setAttribute('aria-label',label);
   cell.append(el('span',label),value);return cell;
  }
  r.append(choice,readout('Unit price','data-part-price'),readout('Amount','data-part-amount'),
   action('Remove part',()=>{r.remove();onRemove()}));
  const vendorCost=el('details');vendorCost.className='mechanic-vendor-tax';
  vendorCost.open=Boolean(vendorTax);
  vendorCost.innerHTML='<summary>Vendor tax · Private</summary><div class="mechanic-vendor-tax-fields">'+
   input('vendor_tax','Vendor tax paid per unit (USD)','number',vendorTax?vendorTax.paid/100:'',false,partMoneyAttributes)+
   '<label class="mechanic-markup-toggle"><input type="checkbox" name="recover_vendor_tax" '+
   (vendorTax?.recover?'checked':'')+'> Include in customer part price</label></div>'+
   '<p class="muted">Included vendor tax is added to unit cost before markup. Customer sales tax is calculated separately.</p>';
  r.append(vendorCost);
  host.append(r);
  return r;
 }
 function partPrices(host, markup){
  const basisPoints=Math.round(Number(markup.value)*100);
  const validRate=Number.isSafeInteger(basisPoints)&&basisPoints>=0;
  markup.setCustomValidity(validRate?'':'Enter a valid nonnegative markup percentage.');
  const markedCosts=[],vendorTaxes=[];
  const parts=[...host.children].map(row=>{
   const costField=row.querySelector('[name=price]'), cost=cents(costField.value);
   const quantityField=row.querySelector('[name=quantity]');
   const quantity=quantityField.validity.valid?Number(quantityField.value):0;
   const marked=row.querySelector('[name=apply_markup]').checked;
   const vendorTaxField=row.querySelector('[name=vendor_tax]');
   const paid=vendorTaxField.validity.valid?cents(vendorTaxField.value):0;
   const recover=row.querySelector('[name=recover_vendor_tax]').checked;
   const basis=cost+(recover?paid:0);
   const finalPrice=marked&&validRate?basis+Math.round(basis*basisPoints/10000):basis;
   const validPrice=Number.isSafeInteger(finalPrice)&&finalPrice>=0&&finalPrice<=maxPartPrice;
   costField.setCustomValidity(validPrice?'':'The final part price must be $9,999,999 or less.');
   const preview=row.querySelector('[data-part-price]'), displayed=costField.value&&validPrice?cash(finalPrice):'—';
   if(preview.textContent!==displayed)preview.textContent=displayed;
   const amount=row.querySelector('[data-part-amount]'), extended=displayed!=='—'&&quantity?cash(lineTotal(quantity,finalPrice)):'—';
   if(amount.textContent!==extended)amount.textContent=extended;
   markedCosts.push(marked?cost:null);
   vendorTaxes.push(paid>0?{cost,paid,recover}:null);
   return {name:row.querySelector('[name=name]').value.trim(),number:row.querySelector('[name=part]').value.trim(),
    quantity,price:validPrice?finalPrice:0};
  });
  // Keep costs and markup outside the customer-facing parts array.
  const internalPartPricing={basisPoints,markedCosts};
  if(vendorTaxes.some(Boolean))internalPartPricing.vendorTaxes=vendorTaxes;
  return {parts,internalPartPricing};
 }
 function watchWorkOrderHistory(f,parts,appendParts,refreshTotals){
  const message=f.querySelector('[data-order-match]');
  const version=generation,user=currentUser;
  const edited=new Set(),editedRows=new WeakSet(),copied=new Map();
  const laborFields=['mode','hours','rate'];
  let lookup, timer, borrowedRows=[];
  const laborEdited=()=>laborFields.some(name=>edited.has(name));

  function clearCopy(){
   if(!copied.size&&!borrowedRows.length)return;
   const borrowed=new Set(borrowedRows);
   for(const row of borrowedRows)if(!editedRows.has(row))row.remove();
   const manualParts=[...parts.children].some(row=>!borrowed.has(row)||editedRows.has(row));
   for(const [name,value] of copied){
    if(edited.has(name)||(laborFields.includes(name)&&laborEdited())||(name==='part_markup'&&manualParts))continue;
    f.elements[name].value=value;
   }
   borrowedRows=[];
   copied.clear();
   refreshTotals();
  }

  function copy(name,value){
   const control=f.elements[name];
   if(value==null||value===''||edited.has(name)||(control.value&&name!=='mode'))return;
   copied.set(name,control.value);
   control.value=value;
  }

  function scheduleMatch(event){
   const control=event.target;
   if(control.name!=='company'&&control.name!=='unit_number'){
    edited.add(control.name);
    const row=control.closest('.mechanic-part-row');
    if(row)editedRows.add(row);
    return;
   }
   const company=normalized(f.elements.company.value),unit=normalized(f.elements.unit_number.value);
   if(lookup?.company===company&&lookup.unit===unit)return;
   const request=lookup={company,unit};
   clearTimeout(timer);
   clearCopy();
   message.textContent='';
   if(!company||!unit)return;
   timer=setTimeout(async()=>{
    const isCurrent=()=>lookup===request&&currentUser===user&&version===generation&&f.isConnected&&page.classList.contains('active');
    try{
     const order=await matchingWorkOrder(company,unit,isCurrent);
     if(!isCurrent())return;
     if(!order){message.textContent='No past work order matches this customer and unit.';return}
     const values=order.data,labor=values.labor||{},pricing=values.internalPartPricing;
     for(const name of ['email','customer_phone','phone_extension','make','model','year','vin','plate','description'])copy(name,values[name]);
     if(values.shop_service>0)copy('shop_service',values.shop_service/100);
     if(!laborEdited()){
      copy('mode',labor.mode);
      if(labor.mode==='By time')copy('hours',labor.hours);
      if(labor.rate!=null)copy('rate',labor.rate/100);
     }
     if(!parts.children.length&&!edited.has('part_count')&&!edited.has('part_markup')){
      if(Number.isSafeInteger(pricing?.basisPoints))copy('part_markup',pricing.basisPoints/100);
      borrowedRows=appendParts(values,false);
     }
     refreshTotals();
     message.textContent='Filled from '+caption(order)+'. Review before saving.';
    }catch{
     if(isCurrent())message.textContent='Could not check past work orders.';
    }
   },250);
  }
  f.addEventListener('input',scheduleMatch);
  f.addEventListener('change',scheduleMatch);
 }
 function orderEditor(kind, existing, template={}){
  const d=existing?.data||template, parts=el('div');let inspectFields;
  const taxRules=d.tax_rules||[];
  let orderId=existing?.id;
  const useHistory=kind==='order'&&!existing&&!template.company;
  const pricing=d.internalPartPricing;
  const markup=Number.isSafeInteger(pricing?.basisPoints)?pricing.basisPoints/100:'';
  const orderInput=([key,label,type])=>{
   const attributes=type==='number'?'min="0" max="'+(key==='year'?9999:99999999)+'"'
    :key==='phone_extension'?'maxlength="12" inputmode="numeric" autocomplete="tel-extension"'
    :key==='customer_phone'?'maxlength="40" autocomplete="tel"':'maxlength="160"';
   return input(key,label,type,d[key]||'',key==='company',attributes);
  };
  const f=form('<h2>'+esc(existing?caption(existing):'New '+labels[kind])+'</h2>'+
   '<div class="form-grid fleet-account-fields">'+orderCustomerFields.map(orderInput).join('')+
   '<div class="mechanic-order-phone">'+orderPhoneFields.map(orderInput).join('')+'</div>'+
   orderTruckFields.map(orderInput).join('')+
   (kind==='order'?input('tech_name','Tech name','text',d.tech_name||'',false,'maxlength="160"')+
    input('service_date','Service date','date',d.service_date||(!existing?today():'')):'')+'</div>'+
   (useHistory?'<p class="muted" data-order-match role="status"></p>':'')+
   notes('description','Work description',d.description)+
   '<section class="mechanic-parts"><div class="mechanic-parts-heading"><h3>Parts</h3>'+
   input('part_count','Number of rows','number',(d.parts||[]).length,false,'min="0" max="'+maxParts+'" step="1" inputmode="numeric" enterkeyhint="done"')+
   input('part_markup','Parts markup (%) · Private','number',markup,false,'min="0" step=".01"')+
   '</div><div data-parts></div><div class="mechanic-shop-service">'+
   input('shop_service','Shop service (USD)','number',d.shop_service>0?d.shop_service/100:'',false,'min="0" max="9999999" step=".01" inputmode="decimal"')+
   '</div></section><h3>Labor</h3><div class="form-grid fleet-account-fields">'+
   select('mode','Labor type',['By job','By time'],d.labor?.mode||'By job')+
   input('hours','Hours','number',d.labor?.hours||'',false,'min=".01" max="99999" step=".01"')+
   input('rate','Labor price (USD)','number',d.labor?.rate==null?'':d.labor.rate/100,true,'min="0" max="9999999" step=".01"')+
   '</div><div data-inspection></div>'+
   (taxRules.length?'<label class="field"><span><input type="checkbox" name="tax_exempt" '+(d.tax_exempt?'checked':'')+'> Tax-exempt job</span></label>':''), kind==='order'?'Save draft':'Save estimate', async (f,submitter)=>{
    const values=data(f);
    values.unit_number=normalized(values.unit_number);
    delete values.tax_exempt;
    if(taxRules.length){
     values.tax_rules=taxRules;
     if(f.elements.tax_exempt.checked)values.tax_exempt=true;
    }
    const shopService=cents(values.shop_service);
    if(shopService>0)values.shop_service=shopService;
    else delete values.shop_service;
    const pricing=partPrices(parts,f.elements.part_markup);
    if(!f.reportValidity())return;
    values.parts=pricing.parts;
    if(pricing.internalPartPricing.basisPoints||pricing.internalPartPricing.markedCosts.some(cost=>cost!=null)||pricing.internalPartPricing.vendorTaxes){
     values.internalPartPricing=pricing.internalPartPricing;
    }
    values.labor={mode:values.mode,hours:values.mode==='By time'?Number(values.hours):0,rate:cents(values.rate)};
    for(const k of ['name','part','quantity','price','mode','hours','rate','part_markup','part_count','apply_markup','vendor_tax','recover_vendor_tax'])delete values[k];
    if(inspectFields){
     const components=[...inspectFields.querySelectorAll('select')];
     values.inspection=Object.fromEntries([...inspectFields.querySelectorAll('input:not([type=checkbox]),textarea')].map(e=>[e.name,e.value.trim()]));
     if(!inspectFields.querySelector('[name=qualified]').checked)throw Error('Confirm that the inspector is qualified.');
     values.inspection.checks=components.map(e=>({label:e.dataset.component,result:e.value}));
    }
    async function persist(){
     const doc=await save(kind,values,orderId);orderId=doc.id;return doc;
    }
    if(submitter?.value==='submit-order')return mechanicInvoices.submitWorkOrder(values,persist,orderId);
    if(submitter?.value==='send-estimate')return mechanicInvoices.sendEstimate(values,persist);
    const doc=await persist();await openTab(activeTab,doc);status.textContent=caption(doc)+' saved.';
   });
  const totals=orderTotals(kind);
  const saveButton=f.querySelector('button[type=submit]'), actions=row();
  saveButton.before(totals.view,actions);actions.append(saveButton);
  if(kind==='order'){
   const estimate=el('button','Send as estimate');estimate.type='submit';estimate.value='send-estimate';estimate.className='outline';
   const submit=el('button','Finish as invoice');submit.type='submit';submit.value='submit-order';submit.className='primary-btn';
   saveButton.className='outline';actions.append(estimate,submit);
  }
  const updateTotal=()=>{
   const pricedParts=partPrices(parts,f.elements.part_markup).parts;
   const labor={mode:f.elements.mode.value,hours:f.elements.hours.value,rate:cents(f.elements.rate.value)};
   const service=f.elements.shop_service;
   totals.update(pricedParts,labor,service.validity.valid?cents(service.value):0,
    f.elements.tax_exempt?.checked?[]:taxRules);
  };
  const count=f.elements.part_count, add=el('button','Add part');
  add.type='button';add.className='outline';
  function syncPartCount(){
   count.value=parts.children.length;
   add.disabled=parts.children.length>=maxParts;
   updateTotal();
  }
  const addEmptyPart=()=>addPart(parts,{},{},updateTotal,syncPartCount);
  function setPartCount(removalAllowed){
   if(count.value===''||!count.validity.valid)return;
   const target=Number(count.value);
   if(target<parts.children.length&&!removalAllowed)return;
   const removed=[...parts.children].slice(target);
   const hasDetails=removed.some(row=>['name','part','price'].some(name=>row.querySelector('[name='+name+']').value.trim())||
    row.querySelector('[name=apply_markup]').checked||row.querySelector('[name=quantity]').value!=='1');
   if(!hasDetails||window.confirm('Remove the filled part rows at the end?')){
    for(const row of removed)row.remove();
    while(parts.children.length<target)addEmptyPart();
   }
   syncPartCount();
  }
  count.addEventListener('input',()=>setPartCount(false));
  const commitPartCount=()=>{
   if(count.value==='')syncPartCount();
   else setPartCount(true);
  };
  count.addEventListener('change',commitPartCount);
  count.addEventListener('keydown',event=>{
   if(event.key!=='Enter')return;
   event.preventDefault();
   commitPartCount();
  });
  add.addEventListener('click',()=>{
   if(parts.children.length>=maxParts)return;
   const newPart=addEmptyPart();
   syncPartCount();
   newPart.querySelector('[name=name]').focus();
  });
  f.querySelector('[data-parts]').append(parts,add);
  function appendParts(values,includeVendorTax=true){
   const pricing=values.internalPartPricing;
   return (values.parts||[]).map((part,index)=>{
    const markedCost=pricing?.markedCosts?.[index];
    const vendorTax=pricing?.vendorTaxes?.[index];
    const suggestedPart=!includeVendorTax&&vendorTax?{...part,price:vendorTax.cost}:part;
    return addPart(parts,suggestedPart,{markedCost,vendorTax:includeVendorTax?vendorTax:null},updateTotal,syncPartCount);
   });
  }
  appendParts(d);
  f.addEventListener('input',event=>{if(event.target.name!=='apply_markup')updateTotal()});
  const updateLabor=()=>{const time=f.elements.mode.value==='By time';const hours=f.elements.hours;hours.disabled=!time;hours.required=time;hours.closest('label').hidden=!time;f.elements.rate.closest('label').firstChild.textContent=time?'Hourly rate (USD)':'Flat labor charge (USD)'};
  f.elements.mode.addEventListener('change',()=>{updateLabor();updateTotal()});
  updateLabor();syncPartCount();
  if(useHistory)watchWorkOrderHistory(f,parts,appendParts,()=>{updateLabor();syncPartCount()});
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
  f.classList.add('mechanic-order-form');return f;
 }
 async function documents(kind, selected){
  const user=currentUser,v=generation;
  const docs=kind==='order'?result(await recordsQuery(kind).is('completed_at',null)):await list(kind);
  if(v!==generation||user!==currentUser)return;
  const controls=row();controls.append(action('New '+labels[kind].toLowerCase(),()=>openTab(activeTab,{new:true})));
  for(const doc of docs)controls.append(action(number(doc),()=>openTab(activeTab,doc)));
  body.append(controls);
  if(selected?.new||!docs.length){
   const template=selected?.template;
   const taxRules=template?.tax_rules??(await brand()).tax_rules??[];
   if(v===generation&&user===currentUser)body.append(orderEditor(kind,null,{...template,tax_rules:taxRules}));
   return;
  }
  const doc=selected||docs[0], card=await documentPanel(doc);
  if(v!==generation||user!==currentUser)return;
  card.append(action('Edit '+labels[kind].toLowerCase(),()=>{const e=orderEditor(kind,doc);card.replaceWith(e)}));
  if(kind==='estimate')card.append(action('Create work order from estimate',()=>openTab('Work Orders',{new:true,template:doc.data})));
  if(kind==='order'){
   card.append(action('Generate Invoice',()=>mechanicInvoices.openFromWorkOrder(doc,number(doc),
    ()=>run(()=>openTab('Work Orders',doc)),()=>page.classList.contains('active')&&card.isConnected)));
   card.append(action('Upload work order receipt',()=>openTab('Records',doc)));
   card.append(action('Send as estimate',()=>mechanicInvoices.sendEstimate(doc.data,async()=>doc)));
   card.append(action('Finish as invoice',()=>mechanicInvoices.submitWorkOrder(doc.data,async()=>doc,doc.id)));
  }
  body.append(card);
 }
 async function records(selected){
  const v=generation, [uploads,orders]=await Promise.all([list('record'),list('order')]);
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
 }
 async function setInvoicePayment(invoice, paidOn){
  const version=generation, user=currentUser;
  const updated=await updateInvoice(invoice,{...invoice.data,paid_on:paidOn});
  if(version!==generation||user!==currentUser||!page.classList.contains('active'))return;
  await openTab('Invoices',updated);
  status.textContent=paidOn?'Payment recorded.':'Invoice moved to Processing.';
 }
 function invoicePayment(invoice){
  if(invoice.data.paid_on)return action('Move to Processing',()=>setInvoicePayment(invoice,null));
  return form(input('paid_on','Payment date','date',today(),true,'max="'+today()+'"'),'Mark Paid',f=>{
   const paidOn=f.elements.paid_on.value;
   if(!paidOn||paidOn>today())throw Error('Enter a payment date on or before today.');
   return setInvoicePayment(invoice,paidOn);
  });
 }
 async function invoices(selected){
  const v=generation, saved=await listInvoices();
  if(v!==generation)return;
  const cutoff=today(), year=cutoff.slice(0,4);
  const gross=saved.filter(invoice=>invoice.data.paid_on>=year+'-01-01'&&invoice.data.paid_on<=cutoff)
   .reduce((sum,invoice)=>sum+invoiceTotal(invoice),0);
  const summary=panel();
  summary.append(el('h2','Gross income YTD'),el('strong',cash(gross)),el('p','Paid invoices in '+year));
  const searchField=el('label','Search invoices'), search=el('input');
  searchField.className='field';search.type='search';search.placeholder='Invoice number, customer, or work order';
  search.value=invoiceSearch;searchField.append(search);
  const groups=[['Processing',false],['Paid',true]].map(([heading,paid])=>{
   const section=panel(), records=el('div');
   records.className='dispatch-load-list';
   section.append(el('h2',heading),records);
   return {section,records,paid};
  });
  function paint(){
   const query=invoiceSearch.trim().toLowerCase();
   for(const {records,paid} of groups){
    const rows=saved.filter(invoice=>Boolean(invoice.data.paid_on)===paid&&
     [invoice.data.number,invoice.data.customer,invoice.data.work_order_number].join(' ').toLowerCase().includes(query));
    records.replaceChildren(...rows.map(invoice=>{
     const record=el('article'), info=el('div');record.className='dispatch-load-row';
     info.append(el('strong',caption(invoice)));
     const details=[invoice.data.customer,invoice.data.work_order_number,invoice.data.paid_on||invoice.data.issued,cash(invoiceTotal(invoice))]
      .filter(Boolean).join(' · ');
     info.append(el('p',details));
     record.append(info,action('View Invoice',()=>openTab('Invoices',invoice)));
     return record;
    }));
    if(!rows.length)records.append(el('p',query?'No invoices match this search.':paid?'No paid invoices.':'No invoices in processing.'));
   }
  }
  search.addEventListener('input',()=>{invoiceSearch=search.value;paint()});
  const tools=row();tools.append(action('Edit invoice template',()=>openTab('Invoice Template')));
  body.append(tools,summary,searchField);
  if(selected){
   const latest=saved.find(invoice=>invoice.id===selected.id);
   if(latest){
    const preview=await documentPanel(latest);
    if(v!==generation)return;
    body.append(preview,invoicePayment(latest));
   }
  }
  body.append(...groups.map(group=>group.section));paint();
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
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20971520)throw Error('Choose a JPG, PNG or WebP photo up to 20 MB.');
  const image=await createImageBitmap(file);
  try{
   const c=el('canvas'), scale=Math.min(1,1000/image.width,640/image.height);c.width=Math.max(1,Math.round(image.width*scale));c.height=Math.max(1,Math.round(image.height*scale));
   const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height);
   // Branding is stored in a size-limited JSON record.
   for(const quality of [.84,.7,.55,.4,.28]){
    const logo=c.toDataURL('image/jpeg',quality);
    if(logo.length<=112000)return logo;
   }
   c.width=Math.max(1,Math.round(c.width*.5));c.height=Math.max(1,Math.round(c.height*.5));
   ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height);
   return c.toDataURL('image/jpeg',.45);
  }finally{image.close()}
 }
 async function branding(){
  const v=generation, doc=(await list('branding'))[0], d=doc?.data||{};if(v!==generation)return;
  const template=d.template||{},kinds=['Invoice','Work Order','Estimate'];
  let logo=d.logo||'',logoRequest=0;
  function settings(f){
   const fields=f.elements;
   return {tax_rules:readTaxRules(),name:fields.name.value.trim(),contact:fields.contact.value.trim(),logo:fields.remove_logo.checked?'':logo,template:{
    invoice_title:fields.invoice_title.value.trim(),order_title:fields.order_title.value.trim(),estimate_title:fields.estimate_title.value.trim(),
    footer:fields.footer.value.trim(),invoice_notice:fields.invoice_notice.value.trim(),
    show_truck:fields.show_truck.checked,show_description:fields.show_description.checked,
    hidden_invoice_fields:visibility.hiddenFields(),
   }};
  }
  const f=form('<h2>Header and layout</h2>'+input('name','Business name','text',d.name||'',false,'maxlength="150"')+
   notes('contact','Contact details and phone',d.contact)+
   '<label class="field">Logo or business card<input name="logo" type="file" accept="image/png,image/jpeg,image/webp"></label>'+
   '<label class="field">Take business card photo<input name="card_photo" type="file" accept="image/*" capture="environment"></label>'+
   '<label><input name="remove_logo" type="checkbox"> Remove header image</label>'+
   '<p class="muted" data-logo-status role="status"></p><div class="form-grid fleet-account-fields">'+
   input('invoice_title','Invoice file and email title','text',template.invoice_title||'',false,'maxlength="60" placeholder="Invoice"')+
   input('order_title','Work order title','text',template.order_title||'',false,'maxlength="60" placeholder="Work Order"')+
   input('estimate_title','Estimate title','text',template.estimate_title||'',false,'maxlength="60" placeholder="Estimate"')+'</div>'+
   notes('invoice_notice','Invoice notice',template.invoice_notice??template.footer)+
   '<p class="muted">This notice prints at the bottom of every customer invoice.</p>'+
   notes('footer','Work order and estimate footer',template.footer)+
   '<fieldset class="mechanic-invoice-visibility" data-invoice-visibility><legend>Show on customer invoices by default</legend></fieldset>'+
   '<label class="field"><span><input name="show_truck" type="checkbox" '+(template.show_truck===false?'':'checked')+'> Show truck details on work orders and estimates</span></label>'+
   '<label class="field"><span><input name="show_description" type="checkbox" '+(template.show_description===false?'':'checked')+'> Show work description on work orders and estimates</span></label>'+
   '<fieldset class="mechanic-tax-settings"><legend>Tax Settings</legend>'+
   '<p class="muted">Set the rates and taxable charges for your shop. These defaults apply to new work orders and estimates. Your shop is responsible for choosing and collecting the applicable taxes.</p>'+
   '<div data-tax-rules></div><button type="button" class="outline" data-add-tax>Add tax rate</button></fieldset>'+
   select('preview_type','Preview document',kinds,'Invoice'),'Save template',async f=>{
    if([...taxRules.children].some(rule=>!rule.querySelector('[data-tax-category]:checked')))
     throw Error('Choose at least one charge for each tax rate.');
    await save('branding',settings(f),doc?.id);
    await openTab('Invoice Template');status.textContent='Invoice template saved.';
   });
  const toolbar=row();toolbar.append(action('Back to Invoices',()=>openTab('Invoices')));
  const preview=panel(), sample=el('div'), logoStatus=f.querySelector('[data-logo-status]');
  const visibility=mechanicInvoices.invoiceVisibility(f);
  visibility.setHiddenFields(template.hidden_invoice_fields);
  const taxRules=f.querySelector('[data-tax-rules]'),addTax=f.querySelector('[data-add-tax]');
  function readTaxRules(){
   return [...taxRules.children].flatMap(rule=>{
    const name=rule.querySelector('[name=tax_name]').value.trim();
    const field=rule.querySelector('[name=tax_rate]');
    const rate=Math.round(Number(field.value)*10000);
    const categories=[...rule.querySelectorAll('[data-tax-category]:checked')].map(box=>box.value);
    return name&&field.validity.valid&&rate>0&&categories.length?[{name,rate,categories}]:[];
   });
  }
  function addTaxRule(rule={}){
   const fieldset=el('fieldset');
   fieldset.innerHTML='<legend>Tax rate</legend><div class="form-grid fleet-account-fields">'+
    input('tax_name','Invoice label','text',rule.name||'',true,'maxlength="60" pattern=".*\\S.*" placeholder="Sales tax"')+
    input('tax_rate','Rate (%)','number',rule.rate?rule.rate/10000:'',true,'min=".0001" max="100" step=".0001" inputmode="decimal"')+
    '</div><div class="dispatch-actions">'+Object.entries(taxCategories).map(([key,label])=>
     '<label><input type="checkbox" data-tax-category value="'+key+'" '+(rule.categories?.includes(key)?'checked':'')+'> '+label+'</label>').join('')+'</div>';
   fieldset.append(action('Remove tax rate',()=>{
    const next=fieldset.nextElementSibling;
    fieldset.remove();addTax.disabled=false;
    (next?.querySelector('input')||addTax).focus();renderPreview();
   }));
   taxRules.append(fieldset);
   addTax.disabled=taxRules.children.length>=maxTaxRules;
   return fieldset;
  }
  for(const rule of (d.tax_rules||[]).slice(0,maxTaxRules))addTaxRule(rule);
  addTax.addEventListener('click',()=>addTaxRule().querySelector('input').focus());
  function sampleDocument(){
   const kind={Invoice:'invoice','Work Order':'order',Estimate:'estimate'}[f.elements.preview_type.value];
   const business=f.elements.name.value.trim()||'Sample Repair Shop';
   const issued=today(),due=new Date(issued+'T00:00:00Z');
   due.setUTCDate(due.getUTCDate()+30);
   const order={company:'Sample Customer',email:'billing@example.test',customer_phone:'555-010-0132',phone_extension:'204',
    unit_number:'101',make:'International',model:'LT',year:'2022',
    vin:'3HSDZAPR8NN053824',plate:'TRK-101',mileage:'125000',tech_name:'Alex Morgan',service_date:issued,
    description:'Replaced the air filter and checked for leaks.',tax_rules:readTaxRules(),
    parts:[{name:'Engine air filter',number:'AF-101',quantity:2,price:3200}],labor:{mode:'By job',rate:8500}};
   const invoice={number:'INV-000001',business,customer:order.company,email:order.email,issued,due:due.toISOString().slice(0,10),
    work_order_number:'WO-000001',notes:order.description,work_details:invoiceWorkDetails(order),
    hidden_invoice_fields:visibility.hiddenFields(),
    lines:[{kind:'part',description:'Engine air filter · Part #AF-101',quantity:2,rate:3200,total:6400},
     {kind:'labor',description:'Labor',quantity:1,rate:8500,total:8500}]};
   invoice.lines.push(...taxLines(invoice.lines,order.tax_rules));
   return {kind,serial:1,data:kind==='invoice'?invoice:order};
  }
  function renderPreview(){sample.replaceChildren(documentView(sampleDocument(),settings(f)))}
  const download=action('Download preview PDF',async()=>{
   const doc=sampleDocument(), brand=settings(f);
   downloadBlob(await reportPdf.makeFile(documentView(doc,brand),documentTitle(doc,brand)));
  });
  const saveTemplate=f.querySelector('[type=submit]');
  f.addEventListener('input',renderPreview);
  async function prepareHeaderImage(event){
   const field=event.currentTarget, file=field.files[0],request=++logoRequest;
   saveTemplate.disabled=download.disabled=Boolean(file);
   logoStatus.textContent=file?'Reading image…':'';
   if(!file)return;
   try{
    const prepared=await logoData(file);
    if(request!==logoRequest||v!==generation)return;
    logo=prepared;f.elements.remove_logo.checked=false;logoStatus.textContent='';renderPreview();
   }catch(error){
    if(request===logoRequest&&v===generation){field.value='';logoStatus.textContent=error.message||'Could not read the image.'}
   }finally{
    if(request===logoRequest&&v===generation)saveTemplate.disabled=download.disabled=false;
   }
  }
  f.elements.logo.addEventListener('change',prepareHeaderImage);
  f.elements.card_photo.addEventListener('change',prepareHeaderImage);
  preview.append(el('h2','Sample document'),sample,download);
  body.append(toolbar,f,preview);renderPreview();
 }
 async function inbox(){
  const v=generation, docs=await delivery('received');if(v!==generation)return;
  if(!docs.length)body.append(el('p','No shared documents.'));
  for(const doc of docs){const card=await documentPanel(doc,true);if(v!==generation)return;body.append(card)}
 }
 function renderNavigation(nav, selected){
  nav.replaceChildren(...['Work Orders','Estimates','Annual DOT'].map(tab=>{
   const button=action(tab,()=>tab==='Annual DOT'?annualDotInspections.openMechanic():openTab(tab));
   button.setAttribute('aria-pressed',String(tab===selected));
   return button;
  }));
 }
 const renderers={'Work Orders':s=>documents('order',s),'Estimates':s=>documents('estimate',s),Invoices:invoices,Records:records,Parts:()=>{},Assets:assets,Ledger:ledger,'Invoice Template':branding,'Shared Documents':inbox};
 async function openTab(tab, selected){
  if(!currentUser)return;
  const role=accountTypeFor(currentUser);
  if(tab!=='Shared Documents'&&role!=='mechanic')return;
  const v=++generation;activeTab=tab;page.dataset.section=tab;showPage(page.id);by('mechanicWorkspaceTitle').textContent=tab;
  const nav=by('mechanicWorkspaceNav');
  if(role==='mechanic'&&!['Invoices','Invoice Template','Ledger','Records','Parts'].includes(tab))renderNavigation(nav,tab);
  else nav.replaceChildren();
  body.replaceChildren();status.textContent='Loading…';
  await renderers[tab](selected);
  if(v===generation&&status.textContent==='Loading…')status.textContent='';
 }
 function open(tab='Work Orders',selected){void run(()=>openTab(tab,selected))}
 function reset(){generation++;invoiceSearch='';mechanicEmail.close();body.replaceChildren();status.textContent=''}
 async function invoiceForWorkOrder(orderId){
  return result(await supabaseClient.from(table).select('id,kind,serial,data').eq('kind','invoice')
   .eq('data->>work_order_id',orderId).maybeSingle());
 }
 async function updateInvoice(existing,data){
  const values={...data,revision:crypto.randomUUID()};
  const query=supabaseClient.from(table).update({data:values}).eq('id',existing.id).eq('kind','invoice');
  if(existing.data.revision)query.eq('data->>revision',existing.data.revision);
  else query.is('data->>revision',null);
  const updated=result(await query.select('id,kind,serial,data').maybeSingle());
  if(!updated)throw Error('This invoice changed in another session. Reopen it before saving.');
  return updated;
 }
 async function saveInvoice(data, existing){
  if(!existing){
   try{return await save('invoice',{...data,revision:crypto.randomUUID()})}
   catch(error){
    if(error.code!=='23505')throw error;
    throw Error('This work order already has an invoice. Reopen it to view the saved version.');
   }
  }
  if(existing.data.paid_on)throw Error('Move this invoice to Processing before editing it.');
  return updateInvoice(existing,data);
 }
 by('mechanicWorkspaceBack').onclick=()=>{
  const role=accountTypeFor(currentUser);
  if(role==='fleet')showFleetSection('dashboard');
  else if(role==='driver')showPage('dashboardPage');
  else void openOwnRigTrackerProfile();
 };
 async function deliveryFleets(){return (await delivery('destinations')).filter(item=>item.id.startsWith('fleet:'))}
 function sendToFleet(documentId,destination,asEstimate=false){
  return delivery(asEstimate?'send_estimate':'send',{document_id:documentId,destination});
 }
 return {open,reset,saveInvoice,invoiceForWorkOrder,brand,documentView,documentTitle,number,estimateFromWorkOrder,
  invoiceWorkDetails,invoiceLineKind,invoiceVisibilityChoices,deliveryFleets,sendToFleet,renderNavigation,lineTotal,taxLines};
})();
