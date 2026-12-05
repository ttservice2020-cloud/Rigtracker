const assert = require('node:assert/strict');
const { test } = require('node:test');
const { calculate, validate, itemsTotal, duration } = require('../template-definition.js');

test('a payment calculator can use both a line-item total and other calculated fields', () => {
  const fields = [
    {id:'items',type:'items',label:'Line items'},
    {id:'deposit',type:'currency',label:'Deposit'},
    {id:'credit',type:'currency',label:'Credit'},
    {id:'gross',type:'calculation',label:'Gross',left:'items',right:'deposit',operation:'add'},
    {id:'due',type:'calculation',label:'Due',left:'gross',right:'credit',operation:'subtract'}
  ];
  const items = [{description:'Rental',quantity:1,rate:1000},{description:'Delivery',quantity:2,rate:12.5}];
  const values = calculate(fields,{items,deposit:400,credit:100});
  assert.equal(itemsTotal(items),1025);
  assert.equal(values.due,1325);
  assert.doesNotThrow(() => validate('Truck lease',{fields,columns:[{id:'due',label:'Amount due'}]}));
  assert.throws(() => validate('Truck lease',{fields:[...fields].reverse(),columns:[]}),/Calculators use earlier fields/);
});

test('missing amounts and division by zero stay blank, while valid zero is retained', () => {
  const fields = [
    {id:'one',type:'number'}, {id:'two',type:'number'},
    {id:'ratio',type:'calculation',left:'one',right:'two',operation:'divide'},
    {id:'sum',type:'calculation',left:'one',right:'two',operation:'add'}
  ];
  assert.equal(calculate(fields,{one:0,two:0}).ratio,null);
  assert.equal(calculate(fields,{one:0,two:0}).sum,0);
  assert.equal(calculate(fields,{one:0}).sum,null);
  assert.equal(duration(3662),'01:01:02');
});
