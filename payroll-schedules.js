const payrollSchedules = (() => {
  const groups = { default:'Company default', hourly:'Office hourly', salary:'Office salary', drivers:'Drivers' };
  const frequencies = { 52:'Weekly', 26:'Biweekly (every two weeks)', 24:'Semimonthly (twice a month)', 12:'Monthly' };
  const dayMilliseconds = 86400000;
  const labels = new Intl.DateTimeFormat(undefined, { dateStyle:'medium', timeZone:'UTC' });
  const dateISO = date => date.toISOString().slice(0, 10);
  const addDays = (date, days) => new Date(date.getTime() + days * dayMilliseconds);
  const parse = value => new Date(value + 'T00:00:00Z');

  function periodFor(schedule, date) {
    if (!schedule) return null;
    const day = parse(date);
    const frequency = schedule.periods_per_year;
    let start, end;
    if (frequency === 52 || frequency === 26) {
      const length = frequency === 52 ? 7 : 14;
      const anchor = parse(schedule.reference_start);
      const distance = (day - anchor) / dayMilliseconds;
      start = addDays(anchor, Math.floor(distance / length) * length);
      end = addDays(start, length - 1);
    } else {
      const year = day.getUTCFullYear();
      const month = day.getUTCMonth();
      const firstHalf = frequency === 24 && day.getUTCDate() <= 15;
      start = new Date(Date.UTC(year, month, frequency === 24 && !firstHalf ? 16 : 1));
      end = firstHalf ? new Date(Date.UTC(year, month, 15)) : new Date(Date.UTC(year, month + 1, 0));
    }
    return { startsOn:dateISO(start), endsOn:dateISO(end), payDate:dateISO(addDays(end, schedule.payday_offset)),
      payPeriodsPerYear:frequency };
  }

  function latestClosed(schedule, date) {
    const current = periodFor(schedule, date);
    return current && periodFor(schedule, dateISO(addDays(parse(current.startsOn), -1)));
  }

  function periodOptions(schedule, date) {
    const periods = [periodFor(schedule, date)];
    for (let index = 0; index < 12; index++) {
      const earlier = dateISO(addDays(parse(periods.at(-1).startsOn), -1));
      periods.push(periodFor(schedule, earlier));
    }
    return periods.filter(period => period.startsOn >= '2020-01-01' && period.payDate <= '2100-12-31');
  }

  function picker(select, from, to, onChange) {
    const wrapper = select.closest('.field');
    let options = [];
    function sync() {
      select.value = options.find(period => period.startsOn === from.value && period.endsOn === to.value)?.startsOn || '';
    }
    select.addEventListener('change', () => {
      const period = options.find(item => item.startsOn === select.value);
      if (!period) return;
      from.value = period.startsOn;
      to.value = period.endsOn;
      onChange();
    });
    return {
      update(schedule, date, applyLatest = false) {
        options = schedule ? periodOptions(schedule, date) : [];
        wrapper.hidden = !options.length;
        select.replaceChildren(new Option('Custom date range', ''), ...options.map(period =>
          new Option(labels.formatRange(parse(period.startsOn), parse(period.endsOn)) +
            ' · Payday ' + labels.format(parse(period.payDate)), period.startsOn)));
        const latest = applyLatest && schedule && latestClosed(schedule, date);
        if (latest && options.some(period => period.startsOn === latest.startsOn)) {
          from.value = latest.startsOn;
          to.value = latest.endsOn;
        }
        sync();
      },
      sync,
      get period() { return options.find(period => period.startsOn === select.value); }
    };
  }

  async function load(client, fleet) {
    const {data,error} = await client.from('fleet_pay_schedules')
      .select('pay_group,periods_per_year,reference_start,payday_offset').eq('fleet_id', fleet);
    if (error) throw error;
    return Object.fromEntries((data || []).map(({pay_group,...schedule}) => [pay_group,schedule]));
  }

  function forGroup(schedules, group) {
    return schedules[group] || schedules.default;
  }

  return { groups, frequencies, periodFor, latestClosed, picker, load, forGroup };
})();

if (typeof module !== 'undefined') module.exports = payrollSchedules;
