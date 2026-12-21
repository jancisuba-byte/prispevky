// Výpočet príspevkov. Čistá logika bez UI a databázy, aby sa dala testovať.
import { CONFIG } from './config.js';

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'máj', 'jún', 'júl', 'aug', 'sep', 'okt', 'nov', 'dec'];
export const ANNUAL = 0; // mesiac 0 = ročný príspevok

const ym = (d) => { const [y, m] = String(d).split('-').map(Number); return { y, m }; };

export function canMonthly(group) { return group && group.monthly_fee != null && group.monthly_fee > 0; }
export function canAnnual(group) { return group && group.annual_fee != null && group.annual_fee > 0; }

/** Nastúpil člen počas daného roka (nie v januári)? */
export function joinedMidYear(member, year) {
  if (!member.joined_on) return false;
  const j = ym(member.joined_on);
  return j.y === year && j.m > 1;
}

/** Spôsob platby člena v danom roku: 'monthly' | 'annual'. */
export function planFor(member, group, year) {
  const wanted = (member.plans && member.plans[year]) || member.plan || 'monthly';
  if (!canMonthly(group)) return 'annual';
  if (!canAnnual(group)) return 'monthly';
  // nový člen počas roka platí mesačne, ak tréner/správca výslovne neodklikol „celý rok“ pre tento rok
  if (wanted === 'annual' && joinedMidYear(member, year) && !(member.plans && member.plans[year] === 'annual')) return 'monthly';
  return wanted;
}

/** Rozsah mesiacov (1–12), počas ktorých bol člen v danom roku členom, alebo null. */
export function activeRange(member, year) {
  let from = 1, to = 12;
  if (member.joined_on) {
    const j = ym(member.joined_on);
    if (j.y > year) return null;
    if (j.y === year) from = j.m;
  }
  if (member.left_on) {
    const l = ym(member.left_on);
    if (l.y < year) return null;
    if (l.y === year) to = l.m;
  }
  return from <= to ? { from, to } : null;
}

/**
 * Predpis príspevkov člena na rok.
 * @param marks Map mesiac (1–12) -> true (chýbal, 30 €) / false (chodil, plná suma), ktoré zaškrtol tréner
 * @param payments platby člena za tento rok [{month, amount}]
 * @param today Date – podľa neho sa určí, čo je už splatné
 * @returns [{month, amount, sick, paid, due, label}]
 */
export function chargesFor(member, group, year, marks = new Map(), payments = [], today = new Date()) {
  const range = activeRange(member, year);
  if (!range || !group) return [];
  const cy = today.getFullYear(), cm = today.getMonth() + 1;
  const isDue = (m) => year < cy || (year === cy && m <= cm);
  const paidFor = (m) => payments.filter((p) => p.month === m).reduce((s, p) => s + Number(p.amount), 0);
  const plan = planFor(member, group, year);
  if (plan === 'annual') {
    const amount = member.annual_amount != null && member.annual_amount !== '' ? Number(member.annual_amount) : Number(group.annual_fee);
    const paid = paidFor(ANNUAL);
    return [{ month: ANNUAL, amount, sick: false, marked: true, paidAmount: paid, paid: paid >= amount, due: isDue(range.from), label: `rok ${year}` }];
  }
  const out = [];
  for (let m = range.from; m <= range.to; m++) {
    const isSick = marks.get(m) === true;
    const amount = isSick ? CONFIG.SICK_FEE : Number(group.monthly_fee);
    const paid = paidFor(m);
    out.push({ month: m, amount, sick: isSick, marked: marks.has(m), paidAmount: paid, paid: paid >= amount, due: isDue(m), label: `${MONTHS[m - 1]} ${year}` });
  }
  return out;
}

export function sumDebt(charges) {
  return charges.filter((c) => c.due && !c.paid).reduce((s, c) => s + (c.amount - c.paidAmount), 0);
}

export const eur = (n) => `${Number(n).toLocaleString('sk-SK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
