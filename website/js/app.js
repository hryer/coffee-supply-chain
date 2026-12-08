// Pages and interactions. All chain access goes through chain.js.
import { CONFIG } from './config.js';
import {
  STAGES, ROLES, wallet, getItem, getEvents, getBalance, getBlockTime, getRoles, summarizeBatches, journeyOf,
  listWallets, connect, reconnect, disconnect, switchChain, onRightChain, onWalletChange, refreshRoles,
  send, explainError, formatEth, parseEth, isAddress, sameAddress,
} from './chain.js';

const view = document.getElementById('view');
const walletButton = document.getElementById('wallet-button');
const walletDialog = document.getElementById('wallet-dialog');
const toastRegion = document.getElementById('toasts');

const ZERO = '0x0000000000000000000000000000000000000000';
const CARDS_PER_PAGE = 9;

// Everything read from the contract is text typed by strangers: escape it all.
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const txUrl = (hash) => `${CONFIG.explorer}/tx/${hash}`;
const eth = (wei) => `${formatEth(wei)} ETH`;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function addressHtml(address) {
  if (sameAddress(address, ZERO)) return '<span class="muted">Not yet</span>';
  const you = wallet.account && sameAddress(address, wallet.account) ? ' <span class="you">You</span>' : '';
  return `<span class="addr"><a href="${CONFIG.explorer}/address/${address}" target="_blank" rel="noopener" title="${address}">${short(address)}</a>` +
    `<button type="button" class="icon-button" data-copy="${address}" aria-label="Copy address ${address}">${icon('copy')}</button>${you}</span>`;
}

function toast(message) {
  const el = document.createElement('p');
  el.className = 'toast';
  el.textContent = message;
  toastRegion.append(el);
  setTimeout(() => el.remove(), 4000);
}

// ---------------------------------------------------------------- routing

// Each render gets a ticket; async work checks it is still the latest before painting.
let ticket = 0;
let page = { name: 'home' };

function route() {
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  ticket += 1;
  if (name === 'batch' && /^\d{1,30}$/.test(arg ?? '')) page = { name: 'batch', upc: arg };
  else if (name === 'workspace') page = { name: 'workspace' };
  else page = { name: 'home', scrollTo: name === 'batches' || name === 'how' ? name : null };
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const active = a.dataset.nav === (page.name === 'batch' ? 'batches' : page.scrollTo ?? page.name);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  ({ home: renderHome, batch: renderBatch, workspace: renderWorkspace })[page.name](ticket);
}

function loadFailed(error, retryLabel = 'Try again') {
  return `<div class="notice notice-error" role="alert"><p>${esc(explainError(error))}</p>` +
    `<button type="button" class="btn btn-quiet" data-action="reload">${retryLabel}</button></div>`;
}

// ---------------------------------------------------------------- home

function renderHome(mine) {
  document.title = 'Kopitrace · Coffee traced from farm to cup';
  const byRole = Object.entries(ROLES).map(([key, role]) => {
    const steps = STAGES.filter((s) => s.role === key);
    return `<li class="hand hand-${key}">
      <span class="hand-art">${icon(`role-${key}`)}</span>
      <h3>${role.label}</h3>
      <ol>${steps.map((s) => `<li>${icon(s.icon)}<span><strong>${s.name}</strong>${s.blurb}</span></li>`).join('')}</ol>
    </li>`;
  }).join('');

  view.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <p class="eyebrow">Farm to cup · recorded on ${CONFIG.chainName}</p>
        <h1>Know where your coffee has been.</h1>
        <p class="lede">Every batch gets a code at harvest. Each hand it passes through signs the next step on Ethereum, so the journey on the bag is one nobody can rewrite.</p>
        <form class="lookup" id="lookup" novalidate>
          <label for="lookup-upc">Batch code (UPC)</label>
          <div class="lookup-row">
            <input id="lookup-upc" name="upc" inputmode="numeric" autocomplete="off" placeholder="e.g. 1001" aria-describedby="lookup-error">
            <button class="btn btn-primary" type="submit">Trace batch</button>
          </div>
          <p class="field-error" id="lookup-error" role="alert"></p>
        </form>
        <dl class="stats" id="stats" aria-live="polite">
          <div><dt>Batches</dt><dd>–</dd></div><div><dt>Steps signed</dt><dd>–</dd></div><div><dt>Reached the cup</dt><dd>–</dd></div>
        </dl>
      </div>
      <img class="hero-art" src="assets/hero.svg" alt="" width="720" height="560">
    </section>

    <section class="how" id="how" aria-labelledby="how-title">
      <p class="eyebrow">How it works</p>
      <h2 id="how-title">Eight steps, four hands</h2>
      <ol class="hands">${byRole}</ol>
    </section>

    <section class="batches" id="batches" aria-labelledby="batches-title">
      <div class="section-head">
        <div><p class="eyebrow">Live from the contract</p><h2 id="batches-title">Latest batches</h2></div>
        <a class="btn btn-quiet" href="#/workspace">Harvest a batch ${icon('arrow')}</a>
      </div>
      <div id="batch-list"><ul class="cards" aria-busy="true">${'<li class="card skeleton"></li>'.repeat(3)}</ul></div>
    </section>`;

  if (page.scrollTo) document.getElementById(page.scrollTo).scrollIntoView();
  else window.scrollTo(0, 0);
  loadBatchList(mine, CARDS_PER_PAGE);
}

async function loadBatchList(mine, limit) {
  const list = document.getElementById('batch-list');
  try {
    const events = await getEvents();
    if (mine !== ticket) return;
    const batches = summarizeBatches(events);
    const stats = [batches.length, events.length, batches.filter((b) => b.stage === 7).length];
    document.querySelectorAll('#stats dd').forEach((dd, i) => { dd.textContent = stats[i]; });
    if (!batches.length) {
      list.innerHTML = `<div class="empty"><img src="assets/empty.svg" alt="" width="160" height="120">
        <h3>No batches yet</h3><p>The first harvest will show up here.</p>
        <a class="btn btn-primary" href="#/workspace">Harvest the first batch</a></div>`;
      return;
    }
    const shown = batches.slice(0, limit);
    const items = await Promise.all(shown.map((b) => getItem(b.upc)));
    if (mine !== ticket) return;
    const cards = items.filter(Boolean).map(batchCard).join('');
    const more = batches.length > limit
      ? `<button type="button" class="btn btn-quiet more" data-action="more-batches" data-limit="${limit + CARDS_PER_PAGE}">Show more</button>` : '';
    list.innerHTML = `<ul class="cards">${cards}</ul>${more}`;
  } catch (error) {
    if (mine === ticket) list.innerHTML = loadFailed(error);
  }
}

function progressBar(state) {
  return `<span class="progress" role="img" aria-label="Step ${state + 1} of ${STAGES.length}">${STAGES.map((_, i) => `<i class="${i <= state ? 'on' : ''}"></i>`).join('')}</span>`;
}

function batchCard(item) {
  const stage = STAGES[item.state];
  return `<li class="card batch-card">
    <a href="#/batch/${item.upc}" class="card-link">
      <span class="card-top"><span class="upc">UPC ${item.upc}</span><span class="badge badge-${stage.role}">${icon(stage.icon)}${stage.name}</span></span>
      <strong class="card-title">${esc(item.farmName) || 'Unnamed farm'}</strong>
      <span class="card-notes">${esc(item.notes) || 'No tasting notes'}</span>
      ${progressBar(item.state)}
    </a>
  </li>`;
}

// ---------------------------------------------------------------- batch

async function renderBatch(mine) {
  const { upc } = page;
  document.title = `Batch ${upc} · Kopitrace`;
  view.innerHTML = `<p class="crumbs"><a href="#/batches">Batches</a><span aria-hidden="true">/</span>Batch ${upc}</p>
    <div class="card skeleton tall" aria-busy="true"></div>`;
  window.scrollTo(0, 0);
  let item;
  try {
    item = await getItem(upc);
  } catch (error) {
    if (mine === ticket) view.innerHTML = loadFailed(error);
    return;
  }
  if (mine !== ticket) return;
  page.item = item;
  if (!item) {
    view.innerHTML = `<div class="empty"><img src="assets/empty.svg" alt="" width="160" height="120">
      <h1>No batch with code ${upc}</h1><p>Nothing has been harvested under this code on ${CONFIG.chainName}. Check the number on the bag.</p>
      <a class="btn btn-primary" href="#/batches">See latest batches</a></div>`;
    return;
  }

  const stage = STAGES[item.state];
  const next = STAGES[item.state + 1];
  const steps = STAGES.map((s, i) => {
    const status = i < item.state || !next ? 'done' : i === item.state ? 'current' : 'todo';
    const label = { done: 'Done', current: 'Current step', todo: 'Not yet' }[status];
    return `<li class="step step-${status}"${status === 'current' ? ' aria-current="step"' : ''}>
      <span class="step-dot">${icon(status === 'done' ? 'check' : s.icon)}</span>
      <span class="step-name">${s.name}</span><span class="step-who">${ROLES[s.role].label}</span>
      <span class="sr-only">${label}</span></li>`;
  }).join('');

  const coords = /^-?\d+(\.\d+)?$/.test(item.latitude) && /^-?\d+(\.\d+)?$/.test(item.longitude)
    ? `<a href="https://www.openstreetmap.org/?mlat=${item.latitude}&mlon=${item.longitude}#map=10/${item.latitude}/${item.longitude}" target="_blank" rel="noopener">${item.latitude}, ${item.longitude} ${icon('pin')}</a>`
    : `${esc(item.latitude) || '–'}, ${esc(item.longitude) || '–'}`;

  view.innerHTML = `
    <p class="crumbs"><a href="#/batches">Batches</a><span aria-hidden="true">/</span>Batch ${upc}</p>
    <div class="batch-layout">
      <section class="card status" aria-labelledby="status-title">
        <p class="eyebrow">Batch ${upc} · status</p>
        <h1 id="status-title">${stage.name}</h1>
        <p class="lede">${next ? `Step ${item.state + 1} of ${STAGES.length}. Next, a ${ROLES[next.role].label.toLowerCase()} signs “${next.name}”.` : 'All eight steps are signed. This coffee reached its drinker.'}</p>
        <ol class="stepper">${steps}</ol>

        <div class="facts">
          <div class="fact-block">
            <h2>${icon('cherry')} Origin</h2>
            <dl>
              <div><dt>Farm</dt><dd>${esc(item.farmName) || '–'}</dd></div>
              <div><dt>About</dt><dd>${esc(item.farmInfo) || '–'}</dd></div>
              <div><dt>Coordinates</dt><dd>${coords}</dd></div>
              <div><dt>Tasting notes</dt><dd>${esc(item.notes) || '–'}</dd></div>
            </dl>
          </div>
          <div class="fact-block">
            <h2>${icon('link')} On the ledger</h2>
            <dl>
              <div><dt>Asking price</dt><dd>${item.state >= 3 ? `${eth(item.price)} <span class="muted">test funds</span>` : '<span class="muted">Not priced yet</span>'}</dd></div>
              <div><dt>Farmer</dt><dd>${addressHtml(item.farmer)}</dd></div>
              <div><dt>Distributor</dt><dd>${addressHtml(item.distributor)}</dd></div>
              <div><dt>Retailer</dt><dd>${addressHtml(item.retailer)}</dd></div>
              <div><dt>Consumer</dt><dd>${addressHtml(item.consumer)}</dd></div>
              <div><dt>SKU / product ID</dt><dd>${item.sku} / ${item.productId}</dd></div>
            </dl>
          </div>
        </div>
      </section>

      <div class="side">
        <section class="card action" id="action" aria-live="polite"></section>
        <section class="card activity" aria-labelledby="activity-title">
          <h2 id="activity-title">Activity</h2>
          <ol id="activity-list"><li class="muted">Reading the event log…</li></ol>
        </section>
      </div>
    </div>`;
  paintAction();
  loadActivity(mine, upc);
}

async function loadActivity(mine, upc) {
  const list = document.getElementById('activity-list');
  try {
    const journey = journeyOf(await getEvents(), upc).reverse();
    const times = await Promise.all(journey.map((e) => getBlockTime(e.block)));
    if (mine !== ticket) return;
    list.innerHTML = journey.map((e, i) => `<li>
        <span class="activity-dot">${icon(STAGES[e.stage].icon)}</span>
        <span><strong>${STAGES[e.stage].name}</strong>
        <time datetime="${new Date(times[i] * 1000).toISOString()}">${dateFormat.format(times[i] * 1000)}</time></span>
        <a href="${txUrl(e.tx)}" target="_blank" rel="noopener" aria-label="View the ${STAGES[e.stage].name} transaction">${icon('external')}</a>
      </li>`).join('') || '<li class="muted">No events found yet. They appear a few seconds after a step is signed.</li>';
  } catch (error) {
    if (mine === ticket) list.innerHTML = `<li class="field-error">${esc(explainError(error))}</li>`;
  }
}

// The one thing this visitor can do next for the batch on screen:
// connect -> switch network -> (needs role) -> sign the step.
function paintAction() {
  const box = document.getElementById('action');
  const { item } = page;
  if (!box || !item) return;
  const next = STAGES[item.state + 1];
  if (!next) {
    box.innerHTML = `<span class="action-art">${icon('cup')}</span><h2>Journey complete</h2>
      <p>Every step of this batch is signed and public. Nothing more to do here.</p>`;
    return;
  }
  const role = ROLES[next.role].label;
  const head = `<p class="eyebrow">Next step</p><h2>${next.name}</h2><p>${next.blurb} Signed by a <strong>${role.toLowerCase()}</strong>.</p>`;
  const status = '<p class="tx-status" id="tx-status" role="status"></p>';

  if (!wallet.account) {
    box.innerHTML = `${head}<button type="button" class="btn btn-primary btn-block" data-action="open-wallet">Connect wallet</button>
      <p class="hint">Only needed to sign a step. Tracing is open to everyone.</p>`;
  } else if (!onRightChain()) {
    box.innerHTML = `${head}<button type="button" class="btn btn-primary btn-block" data-action="switch-chain">Switch to ${CONFIG.chainName}</button>
      <p class="hint">Your wallet is on another network.</p>${status}`;
  } else if (!wallet.roles) {
    box.innerHTML = `${head}<p class="hint">Checking what this wallet may sign…</p>`;
  } else if (!wallet.roles[next.role]) {
    box.innerHTML = `${head}<div class="notice"><p>This wallet is not a ${role.toLowerCase()}, so it cannot sign this step. Any existing ${role.toLowerCase()} can grant the role from their workspace.</p></div>
      <a class="btn btn-quiet btn-block" href="#/workspace">Open workspace</a>`;
  } else if (next.fn === 'sellItem') {
    box.innerHTML = `${head}<form id="sell-form" novalidate>
        <label for="price">Asking price</label>
        <div class="input-unit"><input id="price" name="price" inputmode="decimal" autocomplete="off" placeholder="0.01" aria-describedby="price-hint tx-status"><span>ETH</span></div>
        <p class="hint" id="price-hint">${CONFIG.chainName} test ETH. It has no real-world value.</p>
        <button type="submit" class="btn btn-primary btn-block">${next.verb}</button>${status}
      </form>`;
  } else if (next.fn === 'buyItem') {
    box.innerHTML = `${head}<p class="price">${eth(item.price)} <span class="muted">test funds, paid to the farmer</span></p>
      <button type="button" class="btn btn-primary btn-block" data-action="step">Buy for ${eth(item.price)}</button>${status}`;
  } else {
    box.innerHTML = `${head}<button type="button" class="btn btn-primary btn-block" data-action="step">${next.verb}</button>${status}`;
  }
}

// Runs one wallet transaction behind `button`: locks it, narrates the wallet
// and network waits, and puts any error next to it. Returns the receipt or null.
async function runTx(button, statusEl, fn, args, value) {
  const label = button.innerHTML;
  button.disabled = true;
  button.classList.add('is-busy');
  button.textContent = 'Confirm in your wallet…';
  statusEl.className = 'tx-status';
  statusEl.textContent = '';
  try {
    return await send(fn, args, {
      value,
      onSubmitted: (hash) => {
        button.textContent = 'Waiting for the network…';
        statusEl.innerHTML = `Signed. <a href="${txUrl(hash)}" target="_blank" rel="noopener">View transaction</a>`;
      },
    });
  } catch (error) {
    statusEl.className = 'tx-status is-error';
    statusEl.textContent = explainError(error);
    button.disabled = false;
    button.classList.remove('is-busy');
    button.innerHTML = label;
    return null;
  }
}

async function signStep(button, priceWei) {
  const { item, upc } = page;
  const next = STAGES[item.state + 1];
  const statusEl = document.getElementById('tx-status');
  let value;
  if (next.fn === 'buyItem') {
    // Pay the exact price: the contract sends any excess to the zero address
    // (its refund targets consumerID, which is still unset at this stage).
    value = item.price;
    const balance = await getBalance(wallet.account).catch(() => null);
    if (balance !== null && balance <= value) {
      statusEl.className = 'tx-status is-error';
      statusEl.textContent = `This wallet holds ${eth(balance)}, which does not cover ${eth(value)} plus network fees.`;
      return;
    }
  }
  const args = next.fn === 'sellItem' ? [upc, priceWei] : [upc];
  const receipt = await runTx(button, statusEl, next.fn, args, value);
  if (!receipt || page.upc !== upc) return;
  toast(`Batch ${upc} is now “${next.name}”.`);
  route();
}

// ---------------------------------------------------------------- workspace

async function renderWorkspace(mine) {
  document.title = 'Workspace · Kopitrace';
  window.scrollTo(0, 0);
  const intro = `<p class="eyebrow">Workspace</p><h1>Sign your part of the journey</h1>`;
  if (!wallet.account || !onRightChain()) {
    const need = wallet.account
      ? `<p>Your wallet is on another network.</p><button type="button" class="btn btn-primary" data-action="switch-chain">Switch to ${CONFIG.chainName}</button><p class="tx-status" id="tx-status" role="status"></p>`
      : `<p>Connect the wallet that holds your farmer, distributor, retailer or consumer role.</p><button type="button" class="btn btn-primary" data-action="open-wallet">Connect wallet</button>`;
    view.innerHTML = `<section class="gate">${intro}<img src="assets/empty.svg" alt="" width="160" height="120">${need}</section>`;
    return;
  }
  if (!wallet.roles) {
    view.innerHTML = `<section class="gate">${intro}<div class="card skeleton" aria-busy="true"></div></section>`;
    return;
  }

  const held = Object.keys(ROLES).filter((k) => wallet.roles[k]);
  const roleChips = Object.entries(ROLES).map(([key, role]) =>
    `<li class="role-chip ${wallet.roles[key] ? 'held' : ''}">${icon(`role-${key}`)}<span><strong>${role.label}</strong>${wallet.roles[key] ? 'You hold this role' : 'Not granted'}</span></li>`).join('');

  const harvest = wallet.roles.farmer ? `
      <form class="card form" id="harvest-form" novalidate>
        <h2>${icon('cherry')} Harvest a new batch</h2>
        <p class="hint">Creates the batch on-chain with you as its farmer. Payment for it will come to ${short(wallet.account)}.</p>
        <div class="field"><label for="h-upc">Batch code (UPC)</label>
          <input id="h-upc" name="upc" inputmode="numeric" autocomplete="off" required aria-describedby="h-upc-hint"><p class="hint" id="h-upc-hint">A whole number that is not in use yet.</p></div>
        <div class="field"><label for="h-farm">Farm name</label><input id="h-farm" name="farmName" maxlength="60" required autocomplete="organization"></div>
        <div class="field"><label for="h-info">About the farm</label><input id="h-info" name="farmInfo" maxlength="160" placeholder="Region, altitude, variety"></div>
        <div class="field-pair">
          <div class="field"><label for="h-lat">Latitude</label><input id="h-lat" name="latitude" inputmode="decimal" placeholder="-7.1608" required></div>
          <div class="field"><label for="h-lng">Longitude</label><input id="h-lng" name="longitude" inputmode="decimal" placeholder="107.4020" required></div>
        </div>
        <div class="field"><label for="h-notes">Tasting notes</label><textarea id="h-notes" name="notes" maxlength="240" rows="2" placeholder="Brown sugar, orange peel, cocoa"></textarea></div>
        <button type="submit" class="btn btn-primary">Harvest batch</button>
        <p class="tx-status" id="harvest-status" role="status"></p>
      </form>` : `
      <div class="card form"><h2>${icon('cherry')} Harvest a new batch</h2>
        <div class="notice"><p>Only farmers start a batch. Ask an existing farmer to grant ${short(wallet.account)} the role.</p></div></div>`;

  const grant = held.length ? `
      <form class="card form" id="grant-form" novalidate>
        <h2>${icon('key')} Grant a role</h2>
        <p class="hint">Holders of a role can hand it to another wallet. There is no undo: only that wallet can give the role up.</p>
        <div class="field"><label for="g-role">Role</label>
          <select id="g-role" name="role">${held.map((k) => `<option value="${k}">${ROLES[k].label}</option>`).join('')}</select></div>
        <div class="field"><label for="g-address">Wallet address</label>
          <input id="g-address" name="address" autocomplete="off" spellcheck="false" placeholder="0x…" required></div>
        <button type="submit" class="btn btn-primary">Grant role</button>
        <p class="tx-status" id="grant-status" role="status"></p>
      </form>` : '';

  view.innerHTML = `
    <section class="workspace">
      ${intro}
      <ul class="role-chips">${roleChips}</ul>
      ${held.length ? '' : `<div class="notice"><p>${short(wallet.account)} holds no role in this supply chain yet, so it can trace batches but not sign steps. Ask a current role holder to grant one from this page.</p></div>`}
      <section class="queue" aria-labelledby="queue-title">
        <h2 id="queue-title">Waiting on you</h2>
        <div id="queue"><p class="muted">Looking for batches you can move…</p></div>
      </section>
      <div class="forms">${harvest}${grant}</div>
    </section>`;

  try {
    const batches = summarizeBatches(await getEvents());
    if (mine !== ticket) return;
    const upcField = document.getElementById('h-upc');
    if (upcField && !upcField.value) {
      upcField.value = (batches.reduce((max, b) => (BigInt(b.upc) > max ? BigInt(b.upc) : max), 1000n) + 1n).toString();
    }
    const waiting = batches.filter((b) => STAGES[b.stage + 1] && wallet.roles[STAGES[b.stage + 1].role]);
    document.getElementById('queue').innerHTML = waiting.length
      ? `<ul class="queue-list">${waiting.slice(0, 12).map((b) => {
        const next = STAGES[b.stage + 1];
        return `<li><a href="#/batch/${b.upc}"><span class="upc">UPC ${b.upc}</span><span>${STAGES[b.stage].name}</span>
          <span class="queue-next">${icon(next.icon)}${next.verb} ${icon('arrow')}</span></a></li>`;
      }).join('')}</ul>`
      : '<p class="muted">Nothing is waiting on your roles right now.</p>';
  } catch (error) {
    if (mine === ticket) document.getElementById('queue').innerHTML = loadFailed(error);
  }
}

function fieldError(form, statusId, message, field) {
  const statusEl = document.getElementById(statusId);
  statusEl.className = 'tx-status is-error';
  statusEl.textContent = message;
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
  if (field) {
    form.elements[field].setAttribute('aria-invalid', 'true');
    form.elements[field].focus();
  }
}

async function submitHarvest(form) {
  const data = Object.fromEntries(new FormData(form));
  const fail = (message, field) => fieldError(form, 'harvest-status', message, field);
  const upc = data.upc.trim();
  if (!/^[1-9]\d{0,29}$/.test(upc)) return fail('The batch code must be a whole number above zero.', 'upc');
  if (!data.farmName.trim()) return fail('Give the farm a name.', 'farmName');
  const inRange = (text, limit) => /^-?\d{1,3}(\.\d+)?$/.test(text) && Math.abs(Number(text)) <= limit;
  if (!inRange(data.latitude.trim(), 90)) return fail('Latitude must be a number between -90 and 90.', 'latitude');
  if (!inRange(data.longitude.trim(), 180)) return fail('Longitude must be a number between -180 and 180.', 'longitude');

  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  // The contract would silently overwrite an existing batch, so check first.
  let existing;
  try {
    existing = await getItem(upc);
  } catch (error) {
    button.disabled = false;
    return fail(explainError(error));
  }
  if (existing) {
    button.disabled = false;
    return fail(`Batch code ${upc} is already in use. Pick another.`, 'upc');
  }
  const args = [upc, wallet.account, data.farmName.trim(), data.farmInfo.trim(), data.latitude.trim(), data.longitude.trim(), data.notes.trim()];
  const receipt = await runTx(button, document.getElementById('harvest-status'), 'harvestItem', args);
  if (!receipt) return;
  toast(`Batch ${upc} harvested.`);
  location.hash = `#/batch/${upc}`;
}

async function submitGrant(form) {
  const data = Object.fromEntries(new FormData(form));
  const fail = (message, field) => fieldError(form, 'grant-status', message, field);
  const address = data.address.trim();
  if (!isAddress(address)) return fail('That is not a valid Ethereum address. It should be 0x followed by 40 characters.', 'address');
  const role = ROLES[data.role];
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  let roles;
  try {
    roles = await getRoles(address);
  } catch (error) {
    button.disabled = false;
    return fail(explainError(error));
  }
  if (roles[data.role]) {
    button.disabled = false;
    return fail(`That wallet is already a ${role.label.toLowerCase()}.`, 'address');
  }
  const receipt = await runTx(button, document.getElementById('grant-status'), role.add, [address]);
  if (!receipt) return;
  toast(`${short(address)} is now a ${role.label.toLowerCase()}.`);
  form.reset();
  button.disabled = false;
  button.classList.remove('is-busy');
  button.textContent = 'Grant role';
  const statusEl = document.getElementById('grant-status');
  statusEl.className = 'tx-status is-ok';
  statusEl.innerHTML = `Role granted. <a href="${txUrl(receipt.hash)}" target="_blank" rel="noopener">View transaction</a>`;
  if (sameAddress(address, wallet.account)) refreshRoles();
}

// ---------------------------------------------------------------- wallet UI

function paintWalletButton() {
  if (!wallet.account) {
    walletButton.className = 'btn btn-primary';
    walletButton.textContent = 'Connect wallet';
    walletButton.dataset.action = 'open-wallet';
  } else if (!onRightChain()) {
    walletButton.className = 'btn btn-warn';
    walletButton.textContent = `Switch to ${CONFIG.chainName}`;
    walletButton.dataset.action = 'switch-chain';
  } else {
    walletButton.className = 'btn btn-quiet';
    walletButton.innerHTML = `<span class="dot" aria-hidden="true"></span>${short(wallet.account)}`;
    walletButton.setAttribute('aria-label', `Wallet ${wallet.account}, connected`);
    walletButton.dataset.action = 'open-wallet';
    return;
  }
  walletButton.removeAttribute('aria-label');
}

function openWalletDialog() {
  const body = document.getElementById('wallet-dialog-body');
  const title = document.getElementById('wallet-dialog-title');
  if (wallet.account) {
    const roles = wallet.roles ? Object.keys(ROLES).filter((k) => wallet.roles[k]).map((k) => ROLES[k].label).join(', ') || 'None yet' : 'Checking…';
    title.textContent = 'Your wallet';
    body.innerHTML = `<dl class="wallet-facts">
        <div><dt>Address</dt><dd>${addressHtml(wallet.account)}</dd></div>
        <div><dt>Network</dt><dd>${onRightChain() ? CONFIG.chainName : 'Another network'}</dd></div>
        <div><dt>Roles</dt><dd>${roles}</dd></div>
      </dl>
      <button type="button" class="btn btn-quiet btn-block" data-action="disconnect">Disconnect</button>`;
  } else {
    const wallets = listWallets();
    title.textContent = 'Connect a wallet';
    body.innerHTML = wallets.length
      ? `<p>Pick the wallet that holds your role. You will approve the connection in the wallet itself.</p>
        <ul class="wallet-list">${wallets.map((w) => `<li><button type="button" data-action="connect" data-wallet="${esc(w.id)}">
          ${/^data:image\//.test(w.icon) ? `<img src="${esc(w.icon)}" alt="" width="28" height="28">` : `<span class="wallet-fallback">${icon('wallet')}</span>`}
          <span>${esc(w.name)}</span>${icon('arrow')}</button></li>`).join('')}</ul>
        <p class="tx-status" id="connect-status" role="status"></p>`
      : `<p>No Ethereum wallet was found in this browser.</p>
        <p>Install one, such as MetaMask or Rabby, reload this page, and switch it to ${CONFIG.chainName}. You can trace any batch without a wallet.</p>
        <a class="btn btn-primary btn-block" href="https://ethereum.org/en/wallets/find-wallet/" target="_blank" rel="noopener">Find a wallet</a>`;
  }
  if (!walletDialog.open) walletDialog.showModal();
}

async function doSwitch(button) {
  const statusEl = document.getElementById('tx-status');
  button.disabled = true;
  try {
    await switchChain();
  } catch (error) {
    if (statusEl) {
      statusEl.className = 'tx-status is-error';
      statusEl.textContent = explainError(error);
    } else {
      toast(explainError(error));
    }
  } finally {
    button.disabled = false;
  }
}

async function doConnect(button) {
  const statusEl = document.getElementById('connect-status');
  const label = button.innerHTML;
  button.disabled = true;
  statusEl.className = 'tx-status';
  statusEl.textContent = 'Approve the connection in your wallet…';
  try {
    await connect(button.dataset.wallet);
    walletDialog.close();
  } catch (error) {
    statusEl.className = 'tx-status is-error';
    statusEl.textContent = explainError(error);
    button.disabled = false;
    button.innerHTML = label;
  }
}

// ---------------------------------------------------------------- events

document.addEventListener('click', (event) => {
  const copy = event.target.closest('[data-copy]');
  if (copy) {
    navigator.clipboard.writeText(copy.dataset.copy).then(() => toast('Address copied.'), () => toast('Could not copy. Select the address and copy it by hand.'));
    return;
  }
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const actions = {
    'open-wallet': openWalletDialog,
    'close-wallet': () => walletDialog.close(),
    connect: () => doConnect(target),
    disconnect: () => { disconnect(); walletDialog.close(); },
    'switch-chain': () => doSwitch(target),
    step: () => signStep(target),
    reload: route,
    'more-batches': () => loadBatchList(ticket, Number(target.dataset.limit)),
  };
  actions[target.dataset.action]?.();
});

document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.id === 'lookup') {
    const upc = form.elements.upc.value.trim();
    const error = document.getElementById('lookup-error');
    if (!/^[1-9]\d{0,29}$/.test(upc)) {
      error.textContent = 'Enter the number printed on the bag, digits only.';
      form.elements.upc.setAttribute('aria-invalid', 'true');
      form.elements.upc.focus();
      return;
    }
    location.hash = `#/batch/${upc}`;
  } else if (form.id === 'sell-form') {
    const statusEl = document.getElementById('tx-status');
    let price = 0n;
    try { price = parseEth(form.elements.price.value.trim()); } catch { price = 0n; }
    if (price <= 0n) {
      statusEl.className = 'tx-status is-error';
      statusEl.textContent = 'Enter a price above zero, for example 0.01.';
      form.elements.price.setAttribute('aria-invalid', 'true');
      form.elements.price.focus();
      return;
    }
    signStep(form.querySelector('button[type=submit]'), price);
  } else if (form.id === 'harvest-form') {
    submitHarvest(form);
  } else if (form.id === 'grant-form') {
    submitGrant(form);
  }
});

// A field stops being flagged as soon as the visitor edits it.
document.addEventListener('input', (event) => event.target.removeAttribute('aria-invalid'));

// Clicking the dimmed area around the dialog closes it.
walletDialog.addEventListener('click', (event) => {
  if (event.target === walletDialog) walletDialog.close();
});

onWalletChange(() => {
  paintWalletButton();
  if (walletDialog.open && wallet.account) openWalletDialog();
  // A transaction in flight owns its button: leave the page alone until it settles.
  if (document.querySelector('.is-busy')) return;
  if (page.name === 'batch') paintAction();
  if (page.name === 'workspace') renderWorkspace(ticket);
});

window.addEventListener('hashchange', route);

document.getElementById('contract-link').href = `${CONFIG.explorer}/address/${CONFIG.contract}`;
document.getElementById('contract-link').textContent = short(CONFIG.contract);
paintWalletButton();
route();
reconnect().catch(() => {});
