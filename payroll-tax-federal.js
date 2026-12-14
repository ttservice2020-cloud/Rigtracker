const payrollTaxFederal = (() => {
  'use strict';

  const schedules2026 = [
    {
      single: [[7500,0], [19900,1240], [57900,5800], [113200,17966], [209275,41024], [263725,58448], [648100,192979.25]],
      married: [[19300,0], [44100,2480], [120100,11600], [230700,35932], [422850,82048], [531750,116896], [788000,206583.50]],
      head: [[15550,0], [33250,1770], [83000,7740], [121250,16155], [217300,39207], [271750,56631], [656150,191171]]
    },
    {
      single: [[8050,0], [14250,620], [33250,2900], [60900,8983], [108938,20512], [136163,29224], [328350,96489.63]],
      married: [[16100,0], [28500,1240], [66500,5800], [121800,17966], [217875,41024], [272325,58448], [400450,103291.75]],
      head: [[12075,0], [20925,885], [45800,3870], [64925,8077.50], [112950,19603.50], [140175,28315.50], [332375,95585.50]]
    }
  ];
  const federalRates = [.10,.12,.22,.24,.32,.35,.37];

  // IRS Publication 15-T (2027), Worksheet 1A and the annual tables on page 12.
  const schedules2027 = [
    {
      single: [[8000,0], [20800,1280], [60025,5987], [117125,18549], [216325,42357], [272550,60349], [669375,199237.75]],
      married: [[20300,0], [45900,2560], [124350,11974], [238550,37098], [436950,84714], [549400,120698], [813950,213290.50]],
      head: [[16325,0], [34575,1825], [85975,7993], [125425,16672], [224625,40480], [280875,58480], [677675,197360]]
    },
    {
      single: [[8300,0], [14700,640], [34313,2993.50], [62863,9274.50], [112463,21178.50], [140575,30174.50], [338988,99618.88]],
      married: [[16600,0], [29400,1280], [68625,5987], [125725,18549], [224925,42357], [281150,60349], [413425,106645.25]],
      head: [[12463,0], [21588,912.50], [47288,3996.50], [67013,8336], [116613,20240], [144738,29240], [343138,98680]]
    }
  ];
  const tables = { 2026: schedules2026, 2027: schedules2027 };
  // SSA Contribution and Benefit Base (https://www.ssa.gov/oact/cola/cbb.html).
  const socialSecurityWageBases = { 2026: 184500, 2027: 192300 };

  function round(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  function percentOfWages(wages, rate) {
    return round(wages * rate / 100);
  }

  function federalIncome(date, profile, wages, count) {
    const year = Number(date.slice(0,4));
    const schedules = tables[year];
    if (!schedules || profile.federalForm === 'special') return null;
    if (profile.federalForm === 'exempt') {
      return profile.federalExemptYear === year ? 0 : null;
    }
    const legacy = profile.federalForm === 'legacy';
    const brackets = schedules[!legacy && profile.multipleJobs ? 1 : 0][profile.filingStatus];
    if (!brackets || (legacy && profile.filingStatus === 'head') ||
      (!legacy && profile.federalForm !== 'current')) return null;
    const adjustment = profile.multipleJobs ? 0 : profile.filingStatus === 'married' ? 12900 : 8600;
    const annual = legacy
      ? wages * count - 4300 * profile.legacyAllowances
      : wages * count + profile.otherIncome - profile.deductions - adjustment;
    const index = brackets.findLastIndex(([floor]) => annual >= floor);
    const tentative = index < 0 ? 0 : brackets[index][1] + (annual - brackets[index][0]) * federalRates[index];
    return round(Math.max(0, (tentative - (legacy ? 0 : profile.credits)) / count) + profile.federalExtra);
  }

  function federalSupplementalIncome(date,profile,wages,setup) {
    if (!tables[date.slice(0,4)] || setup.method === 'review') return null;
    const { gross, ytd, priorWages, priorWithheld, separate } = setup;
    if (!Number.isFinite(ytd) || ytd < 0) throw new Error('Enter year-to-date federal taxable supplemental pay, or 0.');
    const wagesChanged = wages !== setup.taxableGross;
    const needsSplit = wagesChanged && (setup.method === 'flat' || ytd + gross > 1000000);
    if (needsSplit && !Number.isFinite(setup.taxable)) {
      throw new Error('Enter the federal taxable portion of the supplemental pay after deductions.');
    }
    const supplemental = Number.isFinite(setup.taxable) ? setup.taxable : Math.min(gross,wages);
    if (supplemental > wages || supplemental > gross) {
      throw new Error('Federal taxable supplemental pay cannot exceed supplemental pay or total federal taxable wages.');
    }
    const aboveLimit = Math.max(0,supplemental - Math.max(0,1000000 - ytd));
    const belowLimit = round(supplemental - aboveLimit);
    const regular = round(wages - supplemental);
    const topTax = percentOfWages(aboveLimit,37);
    if (setup.method === 'flat') {
      if (belowLimit > 0 && !setup.regularWithholding) {
        throw new Error('Confirm federal income tax was withheld from regular wages this year or last year to use the 22% rate.');
      }
      const regularTax = regular ? federalIncome(date,profile,regular,profile.periods) : 0;
      return regularTax === null ? null : round(regularTax + percentOfWages(belowLimit,22) + topTax);
    }
    const needsPrior = separate && belowLimit > 0;
    if (needsPrior && ![priorWages,priorWithheld].every(value => Number.isFinite(value) && value >= 0)) {
      throw new Error('Enter the previously paid taxable wages and withholding used for the separate check.');
    }
    const aggregate = round(regular + belowLimit + (needsPrior ? priorWages : 0));
    const combinedTax = aggregate ? federalIncome(date,profile,aggregate,profile.periods) : 0;
    if (combinedTax === null) return null;
    const priorTax = needsPrior ? priorWithheld : 0;
    return round(Math.max(0,combinedTax - priorTax) + topTax);
  }

  function fica(date, input) {
    const wageBase = socialSecurityWageBases[date.slice(0,4)];
    if (wageBase === undefined) return [null, null, null];
    const { socialSecurityWages, socialSecurityYtd, medicareWages, medicareYtd } = input;
    const ssTaxable = Math.min(socialSecurityWages, Math.max(0, wageBase - socialSecurityYtd));
    const regularMedicare = round(medicareWages * .0145);
    const additionalTaxable = Math.min(medicareWages, Math.max(0, medicareYtd + medicareWages - 200000));
    return [round(ssTaxable * .062), regularMedicare, round(additionalTaxable * .009)];
  }

  return { federalIncome, federalSupplementalIncome, fica };
})();

if (typeof module !== 'undefined') module.exports = payrollTaxFederal;
