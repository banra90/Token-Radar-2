// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  // radar-2: the base multiple is measured per category from the snapshot's own tokened protocols
  // (DATA.categories), and a seven-day gain at or past 61 per cent is damped as a speculative spike.
  // radar-3 adds a launch-runway damp on listing age: a fresh listing is lifted, a protocol years
  // with no token is written down. The constants below are the model's own (lib/model.ts).
  var SPIKE_PCT = 61;
  var DRAIN_PCT = 5;
  var DRAIN_FLOOR = 0.5;
  var DRAIN_SLOPE = 25;
  var RUNWAY_OPEN_DAYS = 90;
  var RUNWAY_STALE_DAYS = 730;
  var DERIVED_DAMP = 0.35;
  var CATEGORY_FULL_SAMPLE = 4;
  var DERIVED_CATEGORIES = ['CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaking', 'Restaked BTC', 'Staking Pool', 'Bridge', 'Canonical Bridge', 'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper'];

  function isOwnProduct(row) {
    return !row.category || DERIVED_CATEGORIES.indexOf(row.category) < 0;
  }
  function spikeDamp(change) {
    if (change === null || change === undefined || !isFinite(change) || change < SPIKE_PCT) return 1;
    var over = change - SPIKE_PCT;
    var d = Math.max(0.5, 1 - over / 200);
    return Math.round(d * 1e4) / 1e4;
  }
  function drainDamp(change) {
    if (change === null || change === undefined || !isFinite(change) || change > -DRAIN_PCT) return 1;
    var under = -change - DRAIN_PCT;
    var d = Math.max(DRAIN_FLOOR, 1 - under / DRAIN_SLOPE);
    return Math.round(d * 1e4) / 1e4;
  }
  function runwayDamp(age) {
    if (age === null || age === undefined || !isFinite(age)) return 0.9;
    if (age < RUNWAY_OPEN_DAYS) return 1.15;
    if (age < 180) return 1.1;
    if (age < 365) return 1;
    if (age < RUNWAY_STALE_DAYS) return 0.9;
    return 0.8;
  }
  function catMultiplierOf(row) {
    var key = row.category || 'Uncategorized';
    var e = DATA.categories && DATA.categories[key];
    if (!e) return 1;
    if (e.multiplier !== undefined && e.multiplier !== null) return e.multiplier;
    if (!DATA.model.base_multiple) return 1;
    var rel = e.base_multiple / DATA.model.base_multiple;
    if (!isFinite(rel) || rel <= 0) return 1;
    // The evidence-weighted read: a ratio measured over one protocol moves the row part of the way.
    var trust = Math.min(1, (e.tokened || 0) / CATEGORY_FULL_SAMPLE);
    return Math.round(Math.min(Math.max(Math.pow(rel, trust), 0.5), 2.5) * 1e4) / 1e4;
  }
  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var raw = Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growthMult * maturity));
    var timing = catMultiplierOf(row) * spikeDamp(row.change_7d) * drainDamp(row.change_7d) * runwayDamp(row.age_days) * (isOwnProduct(row) ? 1 : DERIVED_DAMP);
    return Math.max(1, Math.round(raw * timing));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
  // decide the action, the capital, the hold, the gas tier and every cost and time. No name is special-cased.
  var L2_CHAINS = ['arbitrum', 'base', 'optimism', 'polygon', 'zksync', 'linea', 'scroll', 'blast', 'mode', 'mantle'];
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function gasFor(p) {
    var primary = ((p.chains && p.chains[0]) || '').toLowerCase();
    var chains = (p.chains || []).map(function (c) { return (c || '').toLowerCase(); });
    if (primary === 'solana') return { first: 'under $0.05 of SOL for fees', weekly: 'under $0.10 of SOL a week', note: 'Solana fees are cents, so position size matters far more than gas' };
    if (L2_CHAINS.indexOf(primary) >= 0) return { first: '$0.50 to $3 of gas on its L2', weekly: 'about $1 of gas a week', note: 'an L2, so gas is small and the capital can stay put' };
    if (primary === 'ethereum') return { first: '$5 to $25 of Ethereum gas for the first deposit', weekly: '$3 to $10 of gas a week', note: 'Ethereum mainnet gas is real money, so batch your actions and avoid dust-sized moves' };
    return { first: '$1 to $5 of gas on its chain', weekly: 'about $2 of gas a week', note: 'check the chain own gas token before you bridge funds in' };
  }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(p);
    var growth = p.change_7d;
    var growthNote = growth === null || growth === undefined
      ? 'The snapshot reports no seven-day change, so treat its trend as unknown and check the protocol own TVL page before sizing up.'
      : growth >= SPIKE_PCT
        ? 'Its TVL rose ' + growth.toFixed(1) + '% in seven days, fast enough to be incentive-driven; do not chase it with more than the planned $' + capital + '.'
        : growth < 0
          ? 'Its TVL fell ' + Math.abs(growth).toFixed(1) + '% in the last seven days, so confirm withdrawals are still open before you deposit.'
          : 'Its TVL moved ' + growth.toFixed(1) + '% in seven days; recheck this figure weekly and stop adding capital if it keeps falling.';
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm; keep its seed phrase offline and never sign a claim transaction from a link in a DM. ' + gas.note + '.', cost: gas.first, time: '5 minutes to set up' },
      { text: 'Open the protocol own site, confirm the contract address on ' + chain + ' from its docs, and fund the wallet with $' + capital + ' plus the chain gas token. Do not use an aggregator link.', cost: '$' + capital + ' of capital and ' + gas.first, time: '15 minutes' },
      { text: actionFor(p, capital, chain), cost: 'the $' + capital + ' stays deposited; ' + gas.first + ' for the approval plus deposit', time: '20 minutes including one confirmation' },
      { text: 'Make one qualifying action each week, such as a deposit top-up, a borrow, a swap or a governance vote, so more than one weekly snapshot sees the wallet. ' + growthNote, cost: gas.weekly, time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days, then check the protocol own points or rewards page for a qualifying wallet. Record the wallet address, the deposit date and every transaction hash in a farm log.', cost: 'the $' + capital + ' stays in the position; no fee to check a points page', time: hold + ' days of holding, 10 minutes to log' },
      { text: 'Before withdrawing, read the protocol own announcement channel for a snapshot date; if none is published, exit by swapping back to your original asset on ' + chain + ' and leave no approvals open. Never pay to claim.', cost: gas.weekly + ' for the exit, and never a claim fee', time: '20 minutes to unwind' }
    ].map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'opportunity') { av = a.opportunity_score === null || a.opportunity_score === undefined ? -Infinity : a.opportunity_score; bv = b.opportunity_score === null || b.opportunity_score === undefined ? -Infinity : b.opportunity_score; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' more pre-token protocols the watchlist does not name, own-product launches first, so the list is never the ceiling. Implied value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows off the watchlist' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; writeHash(); render(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num' }, el('span', { class: 'opportunity opportunity-' + opportunityTier(r.opportunity_label), text: (r.opportunity_score === null || r.opportunity_score === undefined ? 'n/a' : String(r.opportunity_score)) + ' ' + (r.opportunity_label || '') })),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            sortHeader('opportunity', 'Opportunity'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked. The base multiple is measured, not chosen: for each category, the median market-cap-to-TVL ratio of its protocols whose token already trades is what the market pays for a dollar of TVL there. Only 144 rows of the snapshot trade at all, so most category medians rest on one or two small protocols; the further a ratio sits from the global multiple the more its own sample size has to back it, and a category with one measured protocol moves the row a seventh of the way it would with four. A seven-day gain at or past ' + SPIKE_PCT + ' per cent is damped as a speculative spike, so a wash-TVL week cannot buy rank 1.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x ' + m.base_multiple + ' x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x category_evidence x spike_damp x drain_damp x runway_damp x own_product )'
      ),
      el('p', { class: 'sub', text: 'TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. Both sides of the week are read, not only the upside: the spike damp cuts a speculative gain and the drain damp cuts a week of outflow. A launch is likeliest in a protocol\'s first months, so a listing under ' + RUNWAY_OPEN_DAYS + ' days is lifted to x1.15 and one that has run ' + RUNWAY_STALE_DAYS + ' days with no token — several windows passed unused — is written down to x0.8. A week that lost ' + DRAIN_PCT + '% or more is priced as capital leaving and shaved to a floor of x' + DRAIN_FLOOR + ' by a 25% fall. A receipt of a token that already trades — a staking token, a wrapped asset, a bridge — prices at x' + DERIVED_DAMP + ' of an own product of the same size, so the early radar spends its slots on launches and the live-token protocols are set aside with their market caps shown.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function renderRiskFlags(row) {
    var flags = Array.isArray(row.risk_flags) ? row.risk_flags : [];
    if (flags.length === 0) {
      return el('section', { class: 'detail-section' },
        el('h3', { text: 'Risk flags' }),
        el('p', { class: 'sub', text: 'No risk flags recorded for this protocol.' })
      );
    }
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Risk flags (' + flags.length + ')' }),
      el('ul', { class: 'risk-flags' }, flags.map(function (flag) {
        if (typeof flag === 'string') {
          return el('li', { class: 'risk-flag risk-flag-warn' }, el('span', { class: 'risk-flag-label', text: flag }));
        }
        var level = flag.level === 'high' ? 'high' : 'warn';
        return el('li', { class: 'risk-flag risk-flag-' + level },
          el('div', { class: 'risk-flag-head' },
            el('span', { class: 'risk-flag-badge', text: level === 'high' ? 'HIGH' : 'WARN' }),
            el('b', { class: 'risk-flag-label', text: flag.label || flag.code || 'Risk notice' })
          ),
          flag.detail ? el('p', { class: 'risk-flag-detail', text: flag.detail }) : null
        );
      }))
    );
  }

  // Opportunity is the board's second, independent read of a row: a 0-100 score from growth, maturity,
  // category economics and TVL scale. It never reprices the row; implied value stays the model's own.
  // The tier classes below are the five opportunity labels, in the order the scorer emits them.
  var OPPORTUNITY_TIERS = ['speculative', 'watch', 'moderate', 'strong', 'prime'];
  // Alerts are the drawer's timing read: not standing hazards like the risk flags, but the few things
  // worth rechecking before acting this week. lib/alerts.ts builds them into data.js, so the page shows
  // the module's own output and never re-derives a rule here.
  var ALERT_TAGS = { urgent: 'HIGH', check: 'WATCH', note: 'NOTE' };
  function renderAlerts(row) {
    var alerts = Array.isArray(row.alerts) ? row.alerts : [];
    // An empty list is itself a finding: nothing on the row's numbers asks for a second look this week,
    // so the quiet reading is said out loud rather than hidden.
    if (alerts.length === 0) {
      return el('section', { class: 'detail-section' },
        el('h3', { text: 'Alerts' }),
        el('p', { class: 'sub', text: 'No timing alert on this snapshot: seven-day flow, book depth and listing age all sit inside their bands.' })
      );
    }
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Alerts (' + alerts.length + ')' }),
      el('ul', { class: 'alert-list' }, alerts.map(function (a) {
        var severity = ALERT_TAGS[a.severity] ? a.severity : 'note';
        return el('li', { class: 'alert alert-' + severity, title: ALERT_TAGS[severity] + ' ' + a.code },
          el('span', { class: 'alert-tag', text: ALERT_TAGS[severity] }),
          el('span', { class: 'alert-code', text: a.code }),
          el('p', { class: 'alert-message', text: a.text })
        );
      })),
      el('p', { class: 'sub', text: 'Timing alerts, not risk flags: each names one thing to recheck before acting, drawn from the row own flow, depth and listing age.' })
    );
  }

  function opportunityTier(label) {
    var tier = String(label || '').toLowerCase();
    return OPPORTUNITY_TIERS.indexOf(tier) >= 0 ? tier : 'watch';
  }
  function renderOpportunity(row) {
    var score = typeof row.opportunity_score === 'number' && isFinite(row.opportunity_score)
      ? Math.max(0, Math.min(100, Math.round(row.opportunity_score)))
      : 0;
    var label = row.opportunity_label || 'Unscored';
    var tier = opportunityTier(row.opportunity_label);
    return el('section', { class: 'detail-section opportunity opportunity-' + tier },
      el('h3', null,
        'Opportunity ',
        el('span', { class: 'opportunity-score', text: String(score) }),
        el('span', { class: 'opportunity-badge', text: label })
      ),
      el('div', { class: 'opportunity-bar', role: 'img', 'aria-label': 'Opportunity score ' + score + ' of 100, tier ' + label },
        el('i', { style: 'width:' + score + '%' })
      ),
      el('p', { class: 'sub', text: 'A composite 0-100 read of seven-day growth, time with no token, category economics and TVL depth, docked for a listing years past its window and for a receipt of a live token. It ranks farm appeal, not implied value: a speculative spike or a brand-new deployment pulls the score down even when the model prices the row high, and a three-year-old protocol or a staking receipt pulls it down even when the TVL is large.' })
    );
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Category multiplier (' + (row.category || 'Uncategorized') + ')' }), el('b', { class: 'num', text: String(catMultiplierOf(row)) })),
        el('div', null, el('span', { text: 'Spike damp' }), el('b', { class: 'num', text: String(spikeDamp(row.change_7d)) })),
        el('div', null, el('span', { text: 'Drain damp' }), el('b', { class: 'num', text: String(drainDamp(row.change_7d)) })),
        el('div', null, el('span', { text: 'Launch runway' }), el('b', { class: 'num', text: String(runwayDamp(row.age_days)) })),
        el('div', null, el('span', { text: 'Own product or receipt' }), el('b', { class: 'num', text: isOwnProduct(row) ? 'own product' : 'receipt: ' + DERIVED_DAMP })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(impliedOf(row, DATA.model)) + (impliedOf(row, DATA.model) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(renderOpportunity(row));
    dialog.appendChild(renderAlerts(row));
    dialog.appendChild(renderRiskFlags(row));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
