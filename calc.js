/* 2027 Trading Journal — calculation engine.
   Pure functions only. Every figure is derived from trade records; nothing is cached.
   Works in the browser (window.Calc) and in Node (module.exports) for testing. */
(function (root) {
  'use strict';

  // Psychology model: emotions felt before execution (e:) and execution struggles (s:).
  const EMOTIONS = [
    { k: 'fear', l: 'Fear of losing', s: 'FL' }, { k: 'fomo', l: 'Fear of missing out (FOMO)', s: 'FO' },
    { k: 'hesitation', l: 'Hesitation', s: 'HE' }, { k: 'lowconf', l: 'Lack of confidence', s: 'LC' },
    { k: 'overconf', l: 'Overconfidence', s: 'OC' }, { k: 'frustration', l: 'Frustration', s: 'FR' },
    { k: 'impatience', l: 'Impatience', s: 'IP' }, { k: 'revenge', l: 'Revenge-trading mentality', s: 'RV' },
    { k: 'anxiety', l: 'Anxiety', s: 'AX' }, { k: 'calm', l: 'Calm and focused', s: 'CF', good: true },
    { k: 'other', l: 'Other emotion', s: 'OT', neutral: true }
  ];
  const STRUGGLES = [
    { k: 'hesitated', l: 'Hesitated despite a valid setup', s: 'HS' }, { k: 'latefear', l: 'Entered late due to fear', s: 'LE' },
    { k: 'impulsive', l: 'Took an impulsive entry', s: 'IM' }, { k: 'riskup', l: 'Increased risk unnecessarily', s: 'R+' },
    { k: 'riskafterloss', l: 'Risked more after a loss', s: 'RL' }, { k: 'riskdown', l: 'Reduced risk due to fear', s: 'R−' },
    { k: 'movedsl', l: 'Moved stop loss unnecessarily', s: 'SL' }, { k: 'early', l: 'Exited prematurely', s: 'EE' },
    { k: 'premature', l: 'Closed a winning trade prematurely', s: 'CW' }, { k: 'heldloser', l: 'Held a loser beyond the planned stop', s: 'HL' },
    { k: 'skip', l: 'Skipped a valid setup', s: 'SK' }, { k: 'broke', l: 'Failed to follow the trading model', s: 'BR' },
    { k: 'perfect', l: 'Executed perfectly according to plan', s: 'OK', good: true }
  ];
  const PATTERNS = EMOTIONS.map(e => ({ ...e, k: 'e:' + e.k, kind: 'emotion' })).concat(STRUGGLES.map(x => ({ ...x, k: 's:' + x.k, kind: 'struggle' })));
  const PAT = Object.fromEntries(PATTERNS.map(p => [p.k, p]));
  const NEG = PATTERNS.filter(p => !p.good && !p.neutral).map(p => p.k);
  const NEG_EMO = NEG.filter(k => k.startsWith('e:')), NEG_STR = NEG.filter(k => k.startsWith('s:'));
  const RULE_BREAKS = ['s:broke', 's:impulsive', 's:riskup', 's:riskafterloss', 's:movedsl', 's:heldloser'];
  const RISK = ['s:riskup', 's:riskafterloss', 's:riskdown', 's:movedsl', 's:heldloser'];
  // Entries saved by the first version used a single tag list; map it onto the new model.
  const LEGACY = { hesitation: ['s:hesitated', 'e:hesitation'], fomo: ['e:fomo'], late: ['s:latefear'], impulsive: ['s:impulsive'], early: ['s:early'],
    premature: ['s:premature'], broke: ['s:broke'], perfect: ['s:perfect'], skip: ['s:skip'], fear: ['e:fear'], overconf: ['e:overconf'], missed: [] };
  function patterns(t) {
    const out = new Set();
    (Array.isArray(t.emotions) ? t.emotions : []).forEach(k => PAT['e:' + k] && out.add('e:' + k));
    (Array.isArray(t.struggles) ? t.struggles : []).forEach(k => PAT['s:' + k] && out.add('s:' + k));
    (Array.isArray(t.tags) ? t.tags : []).forEach(k => (LEGACY[k] || []).forEach(x => out.add(x)));
    return [...out];
  }

  // Number or null. Blank / missing / non-numeric never becomes 0.
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : Number(String(v).trim().replace(/R$/i, ''));
    return Number.isFinite(n) ? n : null;
  }
  const r2 = x => (x === null ? null : Math.round(x * 1e6) / 1e6);

  // Trade status. A setup must be explicitly valid to count as an opportunity.
  //  taken    valid setup, executed
  //  missed   valid setup, not executed
  //  offmodel invalid setup but executed anyway (counts in actual R, never in model R)
  //  invalid  invalid setup, not executed (no opportunity, not a miss)
  function status(t) {
    if (t.setupValid === true) return t.executed ? 'taken' : 'missed';
    return t.executed ? 'offmodel' : 'invalid';
  }
  const modelR = t => (t.setupValid === true ? num(t.modelR) : null);
  const actualR = t => (t.executed ? num(t.actualR) : null);
  // Per-trade execution gap = model contribution − actual contribution (null if any needed value is missing)
  function gap(t) {
    const m = t.setupValid === true ? num(t.modelR) : 0;
    const a = t.executed ? num(t.actualR) : 0;
    if (m === null || a === null) return null;
    return m - a;
  }
  const tagsOf = t => patterns(t);

  function sortTrades(trades, candles) {
    const ci = c => { const i = (candles || []).indexOf(c); return i < 0 ? 99 : i; };
    return trades.slice().sort((a, b) =>
      a.date < b.date ? -1 : a.date > b.date ? 1 :
      ci(a.candle) - ci(b.candle) || (a.createdAt || 0) - (b.createdAt || 0));
  }

  function winRate(w, l) { return w + l > 0 ? (w / (w + l)) * 100 : null; }

  function stats(trades, opts) {
    opts = opts || {};
    const s = {
      n: trades.length, valid: 0, invalid: 0, executed: 0, taken: 0, missed: 0, offModel: 0, skipped: 0,
      modelR: 0, modelCount: 0, modelMissing: 0, modelWins: 0, modelLosses: 0, modelBE: 0,
      actualR: 0, actualCount: 0, actualMissing: 0, wins: 0, losses: 0, be: 0, grossWin: 0, grossLoss: 0,
      gapR: 0, gapMissing: 0, missedR: 0,
      tagCount: {}, tagGap: {}, tagTrades: {}, untaggedGap: 0,
      violationTrades: 0, riskTrades: 0, perfect: 0, days: new Set(), mistakeIncidents: 0
    };
    PATTERNS.forEach(p => { s.tagCount[p.k] = 0; s.tagGap[p.k] = 0; s.tagTrades[p.k] = []; });

    for (const t of trades) {
      const st = status(t);
      s.days.add(t.date);
      if (st === 'taken' || st === 'missed') s.valid++; else s.invalid++;
      if (st === 'taken') s.taken++;
      if (st === 'missed') { s.missed++; if (tagsOf(t).includes('s:skip')) s.skipped++; }
      if (st === 'offmodel') s.offModel++;
      if (t.executed) s.executed++;

      if (t.setupValid === true) {
        const m = num(t.modelR);
        if (m === null) s.modelMissing++;
        else {
          s.modelR += m; s.modelCount++;
          if (m > 0) s.modelWins++; else if (m < 0) s.modelLosses++; else s.modelBE++;
          if (st === 'missed') s.missedR += m;
        }
      }
      if (t.executed) {
        const a = num(t.actualR);
        if (a === null) s.actualMissing++;
        else {
          s.actualR += a; s.actualCount++;
          if (a > 0) { s.wins++; s.grossWin += a; } else if (a < 0) { s.losses++; s.grossLoss += -a; } else s.be++;
        }
        const tg = tagsOf(t);
        if (tg.some(k => RULE_BREAKS.includes(k))) s.violationTrades++;
        if (tg.some(k => RISK.includes(k))) s.riskTrades++;
      }
      const g = gap(t);
      if (g === null) s.gapMissing++; else s.gapR += g;
      const tg = tagsOf(t);
      if (tg.includes('s:perfect')) s.perfect++;
      let tagged = false;
      for (const k of tg) {
        if (!(k in s.tagCount)) continue;
        s.tagCount[k]++; s.tagTrades[k].push(t);
        if (NEG.includes(k)) { s.mistakeIncidents++; tagged = true; }
        if (g !== null) s.tagGap[k] += g;
      }
      if (!tagged && g !== null) s.untaggedGap += g;
    }
    s.dayCount = s.days.size;
    s.modelR = r2(s.modelR); s.actualR = r2(s.actualR); s.gapR = r2(s.gapR); s.missedR = r2(s.missedR);
    s.modelWinRate = winRate(s.modelWins, s.modelLosses);
    s.winRate = winRate(s.wins, s.losses);
    s.avgWin = s.wins ? s.grossWin / s.wins : null;
    s.avgLoss = s.losses ? -s.grossLoss / s.losses : null;
    s.profitFactor = s.grossLoss > 0 ? s.grossWin / s.grossLoss : (s.grossWin > 0 ? Infinity : null);
    s.avgR = s.actualCount ? s.actualR / s.actualCount : null;
    s.modelAvgR = s.modelCount ? s.modelR / s.modelCount : null;
    // Execution efficiency: comparative, never capped; undefined when model R is 0.
    s.efficiency = s.modelCount && s.modelR !== 0 ? (s.actualR / s.modelR) * 100 : null;
    s.ruleAdherence = s.executed ? ((s.executed - s.violationTrades) / s.executed) * 100 : null;
    s.riskConsistency = s.executed ? ((s.executed - s.riskTrades) / s.executed) * 100 : null;
    // Most frequent mistake tag
    let top = null;
    for (const k of NEG) if (s.tagCount[k] > 0 && (!top || s.tagCount[k] > s.tagCount[top] || (s.tagCount[k] === s.tagCount[top] && s.tagGap[k] > s.tagGap[top]))) top = k;
    s.topMistake = top;
    let leak = null;
    for (const k of NEG) if (s.tagGap[k] > 0 && (!leak || s.tagGap[k] > s.tagGap[leak])) leak = k;
    s.topLeak = leak;
    return s;
  }

  // Streaks & drawdown on executed trades with an actual R, in chronological order.
  function sequence(trades, candles) {
    const seq = sortTrades(trades, candles).filter(t => t.executed && num(t.actualR) !== null);
    let w = 0, l = 0, maxW = 0, maxL = 0, cum = 0, peak = 0, maxDD = 0;
    const curve = [];
    for (const t of seq) {
      const a = num(t.actualR);
      if (a > 0) { w++; l = 0; } else if (a < 0) { l++; w = 0; } else { w = 0; l = 0; }
      maxW = Math.max(maxW, w); maxL = Math.max(maxL, l);
      cum += a; peak = Math.max(peak, cum); maxDD = Math.max(maxDD, peak - cum);
      curve.push({ t, cum: r2(cum) });
    }
    return { maxWinStreak: maxW, maxLossStreak: maxL, maxDrawdownR: r2(maxDD), curve };
  }

  function groupBy(trades, keyFn) {
    const m = new Map();
    for (const t of trades) { const k = keyFn(t); if (!m.has(k)) m.set(k, []); m.get(k).push(t); }
    return m;
  }

  // Best / worst group by actual net R (needs at least one executed trade with R); ties → model R.
  function rankGroups(trades, keyFn, keys) {
    const g = groupBy(trades, keyFn);
    const rows = (keys || [...g.keys()]).map(k => ({ key: k, s: stats(g.get(k) || []) }));
    const eligible = rows.filter(r => r.s.actualCount > 0);
    const cmp = (a, b) => (b.s.actualR - a.s.actualR) || (b.s.modelR - a.s.modelR);
    const sorted = eligible.slice().sort(cmp);
    const modelEligible = rows.filter(r => r.s.modelCount > 0).sort((a, b) => b.s.modelR - a.s.modelR);
    return {
      rows,
      best: sorted[0] || null,
      worst: sorted.length > 1 ? sorted[sorted.length - 1] : null,
      bestModel: modelEligible[0] || null
    };
  }

  /* ---------- Accounts ----------
     account: { id, name, size, phase, phaseStart, targets:{p1,p2,funded}, status, risk, snapshots:[{date,balance,equity,note}] }
     trade.alloc: [{ acct, pnl, risk }]
     A balance snapshot dated D is the balance at the END of day D. Trades dated after D add their dollar P/L. */
  function allocFor(t, acctId) { return (t.alloc || []).find(a => a.acct === acctId) || null; }

  function accountState(acct, trades, upTo) {
    const size = num(acct.size) || 0;
    const snaps = (acct.snapshots || []).filter(s => num(s.balance) !== null && (!upTo || s.date <= upTo))
      .slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.at || 0) - (b.at || 0)));
    const base = snaps.length ? snaps[snaps.length - 1] : { date: '0000-00-00', balance: size, equity: null, implicit: true };
    const mine = trades.filter(t => allocFor(t, acct.id));
    let after = 0, afterCount = 0, pnlMissing = 0, totalPnl = 0;
    for (const t of mine) {
      if (upTo && t.date > upTo) continue;
      const a = allocFor(t, acct.id), p = num(a.pnl);
      if (p === null) { pnlMissing++; continue; }
      totalPnl += p;
      if (t.date > base.date) { after += p; afterCount++; }
    }
    const balance = num(base.balance) + after;
    const equity = afterCount === 0 && num(base.equity) !== null ? num(base.equity) : null;
    const phaseStart = num(acct.phaseStart) !== null ? num(acct.phaseStart) : size;
    const tgtPct = num((acct.targets || {})[acct.phase]);
    const tgtAmt = tgtPct !== null ? phaseStart * tgtPct / 100 : null;
    const inRange = mine.filter(t => !upTo || t.date <= upTo);
    const s = stats(inRange);
    return {
      size, balance: r2(balance), equity, base, phaseStart,
      pnl: r2(balance - size), pnlPct: size ? (balance - size) / size * 100 : null,
      drawdown: r2(Math.min(0, balance - phaseStart)),
      drawdownPct: phaseStart ? Math.min(0, balance - phaseStart) / phaseStart * 100 : null,
      targetPct: tgtPct, targetAmt: tgtAmt,
      progress: tgtAmt ? (balance - phaseStart) / tgtAmt * 100 : null,
      remaining: tgtAmt !== null ? r2(Math.max(0, phaseStart + tgtAmt - balance)) : null,
      tradeCount: inRange.length, tradePnl: r2(totalPnl), pnlMissing, stats: s
    };
  }

  // Daily end-of-day balance curve over [from, to] (inclusive, YYYY-MM-DD list supplied).
  function accountCurve(acct, trades, dates) {
    let peak = -Infinity, maxDD = 0;
    const pts = dates.map(d => {
      const b = accountState(acct, trades, d).balance;
      peak = Math.max(peak, b); maxDD = Math.max(maxDD, peak - b);
      return { date: d, balance: b };
    });
    return { pts, maxDD: r2(maxDD) };
  }

  // Dollar P/L for a set of trades on one account (or all accounts when acctId omitted).
  function dollars(trades, acctId) {
    let sum = 0, missing = 0, count = 0;
    for (const t of trades) for (const a of (t.alloc || [])) {
      if (acctId && a.acct !== acctId) continue;
      const p = num(a.pnl);
      if (p === null) missing++; else { sum += p; count++; }
    }
    return { sum: r2(sum), missing, count };
  }

  // Dollar value of the execution gap, using each allocation's own risk ($ per 1R).
  // For missed trades (no allocation), an estimate at each listed account's default risk is returned separately.
  function dollarGap(trades, accounts) {
    const per = {};
    for (const ac of accounts) per[ac.id] = { actual: 0, estMissed: 0, noRisk: 0 };
    for (const t of trades) {
      const g = gap(t);
      if (g === null) continue;
      if (t.executed) {
        for (const a of (t.alloc || [])) {
          if (!per[a.acct]) continue;
          const ac = accounts.find(x => x.id === a.acct);
          const risk = num(a.risk) !== null ? num(a.risk) : num(ac && ac.risk);
          if (risk === null) per[a.acct].noRisk++; else per[a.acct].actual += g * risk;
        }
      } else if (status(t) === 'missed') {
        for (const ac of accounts) {
          if (ac.status !== 'Active') continue;
          const risk = num(ac.risk);
          if (risk === null) per[ac.id].noRisk++; else per[ac.id].estMissed += g * risk;
        }
      }
    }
    return per;
  }

  /* ---------- Psychological analysis ----------
     Everything here is a count or a sum over recorded entries. Associations compare a rate inside a group
     with the rate outside it; wording elsewhere states co-occurrence, never causation. */
  const fmtR = v => (v === null || !Number.isFinite(v)) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + 'R';
  const pct = v => v === null ? '—' : Math.round(v * 100) + '%';
  const plural = (n, a, b) => n === 1 ? a : (b || a + 's');
  const MIN_N = 2;

  function psych(trades, candles) {
    const rows = sortTrades(trades, candles).map(t => ({ t, p: new Set(patterns(t)), st: status(t), a: actualR(t), m: modelR(t), g: gap(t) }));
    const has = (r, ks) => ks.some(k => r.p.has(k));
    const sumG = rs => r2(rs.reduce((x, r) => x + (r.g === null ? 0 : r.g), 0));
    const sum = (rs, f) => r2(rs.reduce((x, r) => x + (f(r) || 0), 0));
    const rate = (rs, f) => rs.length ? rs.filter(f).length / rs.length : null;
    const valid = rows.filter(r => r.st === 'taken' || r.st === 'missed');
    const exec = rows.filter(r => r.t.executed && r.a !== null);
    const freq = {}; PATTERNS.forEach(p => { freq[p.k] = rows.filter(r => r.p.has(p.k)).length; });
    const emoFreq = EMOTIONS.map(e => 'e:' + e.k).filter(k => freq[k] > 0).sort((a, b) => freq[b] - freq[a]);
    const strFreq = STRUGGLES.map(e => 's:' + e.k).filter(k => freq[k] > 0).sort((a, b) => freq[b] - freq[a]);

    function assoc(group, universe) {
      const rest = universe.filter(r => !group.includes(r));
      return EMOTIONS.map(e => 'e:' + e.k).map(k => ({
        k, c: group.filter(r => r.p.has(k)).length, of: group.length,
        rate: rate(group, r => r.p.has(k)), restRate: rate(rest, r => r.p.has(k)), restN: rest.length
      })).filter(x => x.c > 0).sort((a, b) => b.c - a.c || b.rate - a.rate);
    }
    const missed = rows.filter(r => r.st === 'missed');
    const losing = exec.filter(r => r.a < 0);
    const prem = rows.filter(r => has(r, ['s:early', 's:premature']));
    const execRows = rows.filter(r => r.t.executed);

    function check(id, cond, effect, universe) {
      const w = universe.filter(r => has(r, cond)), wo = universe.filter(r => !has(r, cond));
      const a = w.filter(r => has(r, effect)).length, b = wo.filter(r => has(r, effect)).length;
      const ra = w.length ? a / w.length : null, rb = wo.length ? b / wo.length : null;
      const verdict = w.length < MIN_N ? 'insufficient' : (a >= MIN_N && (rb === null || ra - rb >= 0.2)) ? 'supported' : 'not';
      return { id, n: w.length, a, ra, nb: wo.length, b, rb, verdict };
    }
    const checks = [
      check('fear', ['e:fear'], ['s:riskdown', 's:hesitated', 's:latefear', 's:skip'], rows),
      check('overconf', ['e:overconf'], ['s:riskup', 's:riskafterloss'], rows),
      check('fomo', ['e:fomo'], ['s:impulsive'], rows),
      check('frustration', ['e:frustration'], ['e:revenge', 's:riskafterloss'], rows)
    ];
    // Risk management vs profitability
    const bad = exec.filter(r => has(r, RISK)), good = exec.filter(r => !has(r, RISK));
    const avg = rs => rs.length ? sum(rs, r => r.a) / rs.length : null;
    const risk = { n: bad.length, sumR: sum(bad, r => r.a), avgR: avg(bad), goodN: good.length, goodAvg: avg(good), execN: exec.length,
      verdict: bad.length < MIN_N || good.length < 1 ? 'insufficient' : avg(bad) < avg(good) ? 'supported' : 'not' };
    // R cost per pattern
    const costs = NEG.map(k => {
      const rs = rows.filter(r => r.p.has(k));
      return { k, n: rs.length, gap: sumG(rs), missed: rs.filter(r => r.st === 'missed').length, losses: rs.filter(r => r.a !== null && r.a < 0).length, lossR: sum(rs.filter(r => r.a !== null && r.a < 0), r => r.a) };
    }).filter(x => x.n > 0).sort((a, b) => b.gap - a.gap || b.n - a.n || (a.k < b.k ? 1 : -1));
    // Specific details used in the conclusions
    const hesR = rows.filter(r => has(r, ['s:hesitated', 'e:hesitation']));
    const hesMissed = hesR.filter(r => r.st === 'missed'), hesProfit = hesMissed.filter(r => r.m !== null && r.m > 0);
    const hes = { n: hesR.length, missed: hesMissed.length, profitable: hesProfit.length, profitR: sum(hesProfit, r => r.m) };
    const fomoR = rows.filter(r => r.p.has('e:fomo')), fomoExec = fomoR.filter(r => r.t.executed && r.a !== null);
    const fomo = { n: fomoR.length, exec: fomoExec.length, losing: fomoExec.filter(r => r.a < 0).length, lossR: sum(fomoExec.filter(r => r.a < 0), r => r.a),
      baseLossRate: rate(exec.filter(r => !r.p.has('e:fomo')), r => r.a < 0) };
    const impR = rows.filter(r => has(r, ['s:impulsive', 'e:fomo'])), impLoss = impR.filter(r => r.a !== null && r.a < 0);
    const impulsive = { n: impR.length, losses: impLoss.length, lossR: sum(impLoss, r => r.a) };
    const premature = { n: prem.length, gap: sumG(prem) };
    // Execution after consecutive losses
    let streak = 0; const after = [], others = [];
    for (const r of rows) {
      if (r.st === 'taken' || r.st === 'missed') (streak >= 2 ? after : others).push(r);
      if (r.t.executed && r.a !== null) streak = r.a < 0 ? streak + 1 : 0;
    }
    const takenRate = rs => rate(rs, r => r.st === 'taken');
    const issueRate = rs => rate(rs, r => has(r, NEG_STR));
    const afterLoss = { n: after.length, exec: takenRate(after), nBase: others.length, base: takenRate(others), issues: issueRate(after), baseIssues: issueRate(others),
      fear: after.filter(r => has(r, ['e:fear', 'e:anxiety', 'e:lowconf'])).length };
    afterLoss.verdict = after.length < 3 || others.length < 3 ? 'insufficient'
      : (afterLoss.base - afterLoss.exec >= 0.2 || afterLoss.issues - afterLoss.baseIssues >= 0.2) ? 'supported' : 'not';

    // Conclusions: only statements backed by at least one record.
    const L = k => PAT[k].l;
    const out = [];
    if (hes.n) out.push(`Hesitation was recorded on ${hes.n} ${plural(hes.n, 'entry', 'entries')}` + (hes.missed ? `; ${hes.missed} of those setups were missed, and ${hes.profitable} of the missed setups would have been profitable by the model (${fmtR(hes.profitR)}).` : ', none of which led to a missed setup.'));
    if (fomo.n) out.push(`FOMO was recorded ${fomo.n} ${plural(fomo.n, 'time')}` + (fomo.exec ? `; ${fomo.losing} of the ${fomo.exec} executed ${plural(fomo.exec, 'trade')} carrying it lost (${fmtR(fomo.lossR)})` + (fomo.baseLossRate !== null ? `, against a ${pct(fomo.baseLossRate)} losing rate on trades without FOMO.` : '.') : ', with no executed trade attached.'));
    if (premature.n) out.push(`Premature exits (${premature.n} ${plural(premature.n, 'trade')}) left ${fmtR(premature.gap)} of model potential unrealised.`);
    for (const c of checks) if (c.verdict === 'supported') {
      const txt = {
        fear: `When fear of losing was recorded, you reduced risk, hesitated, entered late or skipped on ${c.a} of ${c.n} entries (${pct(c.ra)}), versus ${pct(c.rb)} when it wasn't.`,
        overconf: `When overconfidence was recorded, you increased risk on ${c.a} of ${c.n} entries (${pct(c.ra)}), versus ${pct(c.rb)} otherwise.`,
        fomo: `FOMO and impulsive entries went together: ${c.a} of ${c.n} FOMO entries were impulsive (${pct(c.ra)}), versus ${pct(c.rb)} of other entries.`,
        frustration: `Frustration was followed by a revenge mindset or bigger risk after a loss on ${c.a} of ${c.n} entries (${pct(c.ra)}), versus ${pct(c.rb)} otherwise.`
      }[c.id];
      out.push(txt);
    }
    if (risk.verdict === 'supported') out.push(`Trades with a risk-management error (${risk.n}) averaged ${fmtR(risk.avgR)} each, versus ${fmtR(risk.goodAvg)} on trades without one.`);
    if (afterLoss.verdict === 'supported') out.push(`After two or more consecutive losses you took ${pct(afterLoss.exec)} of valid setups (${afterLoss.n}), versus ${pct(afterLoss.base)} at other times` + (afterLoss.issues - afterLoss.baseIssues >= 0.2 ? `, and execution struggles appeared on ${pct(afterLoss.issues)} of them versus ${pct(afterLoss.baseIssues)}` : '') + (afterLoss.fear ? `; fear, anxiety or low confidence was recorded on ${afterLoss.fear} of those setups.` : '.'));
    if (costs.length && costs[0].gap > 0) out.push(`The costliest pattern is “${L(costs[0].k)}”: ${costs[0].n} ${plural(costs[0].n, 'record')} carrying ${fmtR(costs[0].gap)} of model R you didn't capture.`);

    // Weakness: largest R cost among recurring patterns, else the largest cost, else the most frequent.
    const recurring = costs.filter(c => c.gap > 0 && c.n >= MIN_N);
    const weak = recurring[0] || costs.find(c => c.gap > 0) || costs.slice().sort((a, b) => b.n - a.n)[0] || null;
    return { n: rows.length, freq, emoFreq, strFreq, assocMissed: assoc(missed, valid), assocLosing: assoc(losing, exec), assocPrem: assoc(prem, execRows),
      missedN: missed.length, losingN: losing.length, premN: prem.length, checks, risk, costs, hes, fomo, impulsive, premature, afterLoss, conclusions: out, weakness: weak };
  }

  // Compare negative-pattern incidence (records per logged entry) between two periods.
  function improvement(cur, prev) {
    const nC = cur.length, nP = prev.length;
    if (!nC || !nP) return null;
    let best = null;
    for (const k of NEG) {
      const pc = prev.filter(t => patterns(t).includes(k)).length;
      if (pc < MIN_N) continue;
      const cc = cur.filter(t => patterns(t).includes(k)).length;
      const d = pc / nP - cc / nC;
      if (d > 0 && (!best || d > best.d)) best = { k, d, prevRate: pc / nP, curRate: cc / nC, pc, cc, nP, nC };
    }
    return best;
  }

  /* ---------- Payouts ----------
     payout: { id, date, firm, acct, amount, currency, method, ref, notes, reinvested } — received payouts only. */
  function payoutStats(list) {
    const byCur = {}, byFirm = {}, byMonth = {};
    for (const p of list) {
      const amt = num(p.amount); if (amt === null) continue;
      const cur = (p.currency || 'USD').toUpperCase(), re = num(p.reinvested) || 0;
      const c = byCur[cur] || (byCur[cur] = { received: 0, reinvested: 0, retained: 0, count: 0 });
      c.received += amt; c.reinvested += re; c.retained += amt - re; c.count++;
      const f = byFirm[p.firm || '—'] || (byFirm[p.firm || '—'] = {}); f[cur] = (f[cur] || 0) + amt;
      const m = Number(String(p.date).slice(5, 7));
      const bm = byMonth[cur] || (byMonth[cur] = Array(12).fill(0)); if (m >= 1 && m <= 12) bm[m - 1] += amt;
    }
    for (const c of Object.values(byCur)) { c.received = r2(c.received); c.reinvested = r2(c.reinvested); c.retained = r2(c.retained); c.net = c.retained; }
    return { byCur, byFirm, byMonth, count: list.length };
  }

  /* ---------- Dates (pure calendar math, timezone-independent) ---------- */
  const pad = n => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  function parse(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
  function dow(s) { const { y, m, d } = parse(s); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); } // 0=Sun
  function addDays(s, n) { const { y, m, d } = parse(s); const t = new Date(Date.UTC(y, m - 1, d + n)); return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function mondayOf(s) { const w = dow(s); return addDays(s, w === 0 ? -6 : 1 - w); }
  function range(a, b) { const out = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; }

  const api = { EMOTIONS, STRUGGLES, PATTERNS, PAT, NEG, NEG_EMO, NEG_STR, RULE_BREAKS, RISK, patterns, psych, improvement, payoutStats, fmtR, num, status, modelR, actualR, gap, stats, sequence, groupBy,
    rankGroups, sortTrades, accountState, accountCurve, allocFor, dollars, dollarGap,
    pad, ymd, parse, dow, addDays, daysInMonth, mondayOf, range };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Calc = api;
})(typeof window !== 'undefined' ? window : globalThis);
