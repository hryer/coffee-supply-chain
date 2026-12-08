// Pages and interactions. All chain access goes through chain.js.
import { CONFIG } from './config.js';
import {
  STAGES, ROLES, IMAGE, wallet, getItem, getEvents, getBalance, getBlockTime, getRoles, getOwner, getImage, toImageUrl,
  summarizeBatches, journeyOf, listWallets, connect, reconnect, disconnect, switchChain, onRightChain, onWalletChange,
  refreshRoles, send, explainError, formatEth, parseEth, isAddress, sameAddress,
} from './chain.js';

const view = document.getElementById('view');
const walletButton = document.getElementById('wallet-button');
const walletDialog = document.getElementById('wallet-dialog');
const toastRegion = document.getElementById('toasts');

const ZERO = '0x0000000000000000000000000000000000000000';
const ROWS_PER_PAGE = 20;
const UPC = /^[1-9]\d{0,29}$/;

// Everything read from the contract is text typed by strangers: escape it all.
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const txUrl = (hash) => `${CONFIG.explorer}/tx/${hash}`;
const eth = (wei) => `${formatEth(wei)} ETH`;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const when = (seconds) => `<time datetime="${new Date(seconds * 1000).toISOString()}">${dateFormat.format(seconds * 1000)}</time>`;
const roleName = (key) => ROLES[key].label.toLowerCase();
const nextStage = (state) => STAGES[state + 1];
const mayMove = (state) => Boolean(nextStage(state) && wallet.roles?.[nextStage(state).role]);

function addressHtml(address) {
  if (sameAddress(address, ZERO)) return '<span class="muted">Not yet</span>';
  const you = wallet.account && sameAddress(address, wallet.account) ? ' <span class="you">You</span>' : '';
  return `<span class="addr"><a href="${CONFIG.explorer}/address/${address}" target="_blank" rel="noopener" title="${address}">${short(address)}</a>` +
    `<button type="button" class="icon-button" data-copy="${address}" aria-label="Copy address ${address}">${icon('copy')}</button>${you}</span>`;
}

const stagePill = (state) => `<span class="pill pill-${STAGES[state].role}">${icon(STAGES[state].icon)}${STAGES[state].name}</span>`;
const progressBar = (state) => `<span class="progress" role="img" aria-label="Step ${state + 1} of ${STAGES.length}">${STAGES.map((_, i) => `<i class="${i <= state ? 'on' : ''}"></i>`).join('')}</span>`;

function toast(message) {
  const el = document.createElement('p');
  el.className = 'toast';
  el.textContent = message;
  toastRegion.append(el);
  setTimeout(() => el.remove(), 4000);
}

const loadFailed = (error) => `<div class="notice notice-error" role="alert"><p>${esc(explainError(error))}</p>` +
  '<button type="button" class="btn btn-quiet btn-small" data-action="reload">Try again</button></div>';

const emptyState = (title, text, action = '') => `<div class="empty"><img src="assets/empty.svg" alt="" width="160" height="120">
  <h2>${title}</h2><p>${text}</p>${action}</div>`;

// Items fetched this session. Dropped after every transaction we send.
const itemCache = new Map();
function cachedItem(upc) {
  const key = String(upc);
  if (!itemCache.has(key)) itemCache.set(key, getItem(key).catch((error) => { itemCache.delete(key); throw error; }));
  return itemCache.get(key);
}

// ---------------------------------------------------------------- routing

// Each render gets a ticket; async work checks it is still the latest before painting.
let ticket = 0;
let page = { name: 'overview' };
const pages = { overview: renderOverview, batches: renderBatches, batch: renderBatch, new: renderNew, access: renderAccess };

function route() {
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  ticket += 1;
  if (name === 'batch' && UPC.test(arg ?? '')) page = { name: 'batch', upc: arg };
  else if (name === 'batches') page = { name: 'batches', filter: arg || 'all', limit: ROWS_PER_PAGE };
  else if (name === 'new' || name === 'access') page = { name };
  else page = { name: 'overview' };
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === (page.name === 'batch' ? 'batches' : page.name)) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  pages[page.name](ticket);
}

const pageHead = (title, sub, actions = '') => `<div class="page-head"><div><h1>${title}</h1><p class="muted">${sub}</p></div><div class="page-actions">${actions}</div></div>`;

// ---------------------------------------------------------------- overview

function renderOverview(mine) {
  document.title = 'Overview · Coffee Tracer';
  view.innerHTML = `
    ${pageHead('Overview', `Coffee batches tracked from farm to cup on ${CONFIG.chainName}.`, `<a class="btn btn-primary" href="#/new">${icon('plus')}New batch</a>`)}
    <section class="banner card">
      <div>
        <h2>Every hand signs its step</h2>
        <p>A batch gets a code at harvest. The farmer, distributor, retailer and consumer each sign their part on Ethereum, so anyone can check where a bag has been.</p>
        <a class="btn btn-quiet btn-small" href="#/batches">Browse batches ${icon('arrow')}</a>
      </div>
      <img src="assets/hero.svg" alt="" width="720" height="560">
    </section>
    <dl class="kpis" id="kpis" aria-live="polite">
      ${['Batches', 'In progress', 'Reached the cup', 'Steps signed'].map((label) => `<div class="card kpi"><dt>${label}</dt><dd>–</dd></div>`).join('')}
    </dl>
    <section class="card panel" aria-labelledby="pipeline-title">
      <div class="panel-head"><h2 id="pipeline-title">Pipeline</h2><p class="muted">Batches currently at each stage, and who signs it.</p></div>
      <ol class="pipeline" id="pipeline">${STAGES.map((s, i) => `<li><a href="#/batches/stage-${i}" class="stage stage-${s.role}">
        <span class="stage-icon">${icon(s.icon)}</span><strong>${s.name}</strong><span class="stage-who">${ROLES[s.role].label}</span><span class="stage-count" data-stage="${i}">–</span></a></li>`).join('')}</ol>
    </section>
    <div class="split">
      <section class="card panel" aria-labelledby="queue-title">
        <div class="panel-head"><h2 id="queue-title">Needs your signature</h2></div>
        <div id="queue"><p class="muted pad">Loading…</p></div>
      </section>
      <section class="card panel" aria-labelledby="recent-title">
        <div class="panel-head"><h2 id="recent-title">Recent activity</h2></div>
        <ol class="feed" id="recent"><li class="muted">Reading the event log…</li></ol>
      </section>
    </div>`;
  loadOverview(mine);
}

async function loadOverview(mine) {
  try {
    const events = await getEvents();
    if (mine !== ticket) return;
    const batches = summarizeBatches(events);
    const done = batches.filter((b) => b.stage === 7).length;
    const stats = [batches.length, batches.length - done, done, events.filter((e) => e.stage !== IMAGE).length];
    document.querySelectorAll('#kpis dd').forEach((dd, i) => { dd.textContent = stats[i]; });
    document.querySelectorAll('[data-stage]').forEach((el) => {
      el.textContent = batches.filter((b) => b.stage === Number(el.dataset.stage)).length;
    });
    paintQueue(batches);

    const recent = events.filter((e) => e.stage !== IMAGE).slice(-8).reverse();
    const times = await Promise.all(recent.map((e) => getBlockTime(e.block)));
    if (mine !== ticket) return;
    document.getElementById('recent').innerHTML = recent.map((e, i) => `<li>
        <span class="feed-dot">${icon(STAGES[e.stage].icon)}</span>
        <span><a href="#/batch/${e.upc}">Batch ${e.upc}</a> marked <strong>${STAGES[e.stage].name}</strong>${when(times[i])}</span>
        <a class="icon-link" href="${txUrl(e.tx)}" target="_blank" rel="noopener" aria-label="View the transaction for batch ${e.upc}, ${STAGES[e.stage].name}">${icon('external')}</a>
      </li>`).join('') || '<li class="muted">Nothing has been signed yet.</li>';
  } catch (error) {
    if (mine === ticket) document.getElementById('recent').innerHTML = `<li>${loadFailed(error)}</li>`;
  }
}

function paintQueue(batches) {
  const box = document.getElementById('queue');
  if (!box) return;
  if (!wallet.account) {
    box.innerHTML = `<div class="pad"><p class="muted">Connect the wallet that holds your role to see the batches waiting on you.</p>
      <button type="button" class="btn btn-quiet btn-small" data-action="open-wallet">Connect wallet</button></div>`;
    return;
  }
  if (!wallet.roles) {
    box.innerHTML = '<p class="muted pad">Checking your roles…</p>';
    return;
  }
  const waiting = batches.filter((b) => mayMove(b.stage));
  box.innerHTML = waiting.length
    ? `<ul class="queue-list">${waiting.slice(0, 6).map((b) => `<li><a href="#/batch/${b.upc}">
        <span class="mono">${b.upc}</span>${stagePill(b.stage)}<span class="queue-next">${nextStage(b.stage).verb} ${icon('arrow')}</span></a></li>`).join('')}</ul>
      ${waiting.length > 6 ? `<a class="more-link" href="#/batches/mine">All ${waiting.length} waiting on you ${icon('arrow')}</a>` : ''}`
    : `<p class="muted pad">${Object.values(wallet.roles).some(Boolean) ? 'Nothing is waiting on your roles right now.' : 'This wallet holds no role yet. <a href="#/access">Roles &amp; access</a>'}</p>`;
}

// ---------------------------------------------------------------- batches

const TABS = [['all', 'All'], ['active', 'In progress'], ['done', 'Completed'], ['mine', 'Waiting on me']];

function renderBatches(mine) {
  document.title = 'Batches · Coffee Tracer';
  const stage = /^stage-([0-7])$/.exec(page.filter);
  if (!stage && !TABS.some(([key]) => key === page.filter)) page.filter = 'all';
  view.innerHTML = `
    ${pageHead('Batches', 'Every batch harvested on this contract, newest first.', `<a class="btn btn-primary" href="#/new">${icon('plus')}New batch</a>`)}
    <div class="tabs" role="navigation" aria-label="Filter batches">
      ${TABS.map(([key, label]) => `<a href="#/batches/${key}"${page.filter === key ? ' aria-current="true"' : ''}>${label}<span class="count" data-tab="${key}"></span></a>`).join('')}
      ${stage ? `<a href="#/batches/${page.filter}" aria-current="true">${STAGES[stage[1]].name}<span class="count" data-tab="${page.filter}"></span></a>` : ''}
    </div>
    <div id="batch-table"><div class="card skeleton tall" aria-busy="true"></div></div>`;
  loadBatches(mine);
}

function matches(filter, b) {
  if (filter === 'active') return b.stage < 7;
  if (filter === 'done') return b.stage === 7;
  if (filter === 'mine') return mayMove(b.stage);
  if (filter.startsWith('stage-')) return b.stage === Number(filter.slice(6));
  return true;
}

async function loadBatches(mine) {
  const box = document.getElementById('batch-table');
  try {
    const batches = summarizeBatches(await getEvents());
    if (mine !== ticket) return;
    document.querySelectorAll('[data-tab]').forEach((el) => {
      el.textContent = batches.filter((b) => matches(el.dataset.tab, b)).length;
    });
    const rows = batches.filter((b) => matches(page.filter, b));
    if (!rows.length) {
      if (!batches.length) box.innerHTML = emptyState('No batches yet', 'The first harvest will show up here.', '<a class="btn btn-primary" href="#/new">Harvest the first batch</a>');
      else if (page.filter === 'mine' && !wallet.account) box.innerHTML = emptyState('Connect a wallet', 'Batches waiting on your roles appear once your wallet is connected.', '<button type="button" class="btn btn-primary" data-action="open-wallet">Connect wallet</button>');
      else box.innerHTML = emptyState('Nothing here', 'No batch matches this filter right now.', '<a class="btn btn-quiet" href="#/batches">Show all batches</a>');
      return;
    }
    const shown = rows.slice(0, page.limit);
    const items = (await Promise.all(shown.map((b) => cachedItem(b.upc)))).filter(Boolean);
    if (mine !== ticket) return;
    box.innerHTML = `<div class="card table-card"><table class="table">
        <thead><tr><th scope="col">Batch</th><th scope="col">Farm</th><th scope="col">Stage</th><th scope="col">Progress</th><th scope="col">Price</th><th scope="col">Next step</th></tr></thead>
        <tbody>${items.map(batchRow).join('')}</tbody>
      </table></div>
      <p class="table-foot muted">Showing ${items.length} of ${rows.length}${rows.length > page.limit ? ' <button type="button" class="btn btn-quiet btn-small" data-action="more-batches">Show more</button>' : ''}</p>`;
  } catch (error) {
    if (mine === ticket) box.innerHTML = loadFailed(error);
  }
}

function batchRow(item) {
  const next = nextStage(item.state);
  return `<tr>
    <th scope="row" data-label="Batch"><a class="row-link mono" href="#/batch/${item.upc}">${item.upc}</a></th>
    <td data-label="Farm"><span class="cell-main">${esc(item.farmName) || 'Unnamed farm'}</span><span class="cell-sub">${esc(item.notes) || 'No tasting notes'}</span></td>
    <td data-label="Stage">${stagePill(item.state)}</td>
    <td data-label="Progress">${progressBar(item.state)}<span class="cell-sub">${item.state + 1} of ${STAGES.length}</span></td>
    <td data-label="Price">${item.state >= 3 ? eth(item.price) : '<span class="muted">–</span>'}</td>
    <td data-label="Next step">${next ? `<span class="cell-main">${next.name}</span><span class="cell-sub">${ROLES[next.role].label}${mayMove(item.state) ? ' · <strong class="you">You</strong>' : ''}</span>` : '<span class="muted">Complete</span>'}</td>
  </tr>`;
}

// ---------------------------------------------------------------- batch

async function renderBatch(mine) {
  const { upc } = page;
  document.title = `Batch ${upc} · Coffee Tracer`;
  const back = `<a class="back" href="#/batches">${icon('back')}Batches</a>`;
  view.innerHTML = `${back}<div class="card skeleton tall" aria-busy="true"></div>`;
  let item;
  try {
    item = await cachedItem(upc);
  } catch (error) {
    if (mine === ticket) view.innerHTML = back + loadFailed(error);
    return;
  }
  if (mine !== ticket) return;
  page.item = item;
  if (!item) {
    view.innerHTML = back + emptyState(`No batch with code ${upc}`, `Nothing has been harvested under this code on ${CONFIG.chainName}. Check the number on the bag.`, '<a class="btn btn-primary" href="#/batches">See all batches</a>');
    return;
  }

  const next = nextStage(item.state);
  const steps = STAGES.map((s, i) => {
    const status = i < item.state || !next ? 'done' : i === item.state ? 'current' : 'todo';
    const label = { done: 'Done', current: 'Current step', todo: 'Not yet' }[status];
    return `<li class="step step-${status}"${status === 'current' ? ' aria-current="step"' : ''}>
      <span class="step-dot">${icon(status === 'done' ? 'check' : s.icon)}</span>
      <span class="step-name">${s.name}</span><span class="step-who">${ROLES[s.role].label}</span>
      <span class="sr-only">${label}</span></li>`;
  }).join('');

  const numeric = /^-?\d+(\.\d+)?$/;
  const coords = numeric.test(item.latitude) && numeric.test(item.longitude)
    ? `<a href="https://www.openstreetmap.org/?mlat=${item.latitude}&mlon=${item.longitude}#map=10/${item.latitude}/${item.longitude}" target="_blank" rel="noopener">${item.latitude}, ${item.longitude} ${icon('pin')}</a>`
    : `${esc(item.latitude) || '–'}, ${esc(item.longitude) || '–'}`;
  const row = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

  view.innerHTML = `
    ${back}
    <div class="page-head">
      <div><h1>Batch <span class="mono">${upc}</span> ${stagePill(item.state)}</h1>
        <p class="muted">${next ? `Step ${item.state + 1} of ${STAGES.length}. Next, a ${roleName(next.role)} signs “${next.name}”.` : 'All eight steps are signed. This coffee reached its drinker.'}</p></div>
    </div>
    <section class="card panel" aria-label="Journey"><ol class="stepper">${steps}</ol></section>
    <div class="detail">
      <div class="detail-main">
        <section class="card panel" aria-labelledby="origin-title">
          <div class="panel-head"><h2 id="origin-title">${icon('cherry')}Origin</h2></div>
          <dl class="facts">
            ${row('Farm', esc(item.farmName) || '–')}${row('About', esc(item.farmInfo) || '–')}
            ${row('Coordinates', coords)}${row('Farmer', addressHtml(item.farmer))}
          </dl>
        </section>
        <section class="card panel" aria-labelledby="product-title">
          <div class="panel-head"><h2 id="product-title">${icon('sack')}Product</h2></div>
          <div class="product">
            <div class="photo" id="photo"><span class="photo-empty">${icon('image')}No photo yet</span></div>
            <dl class="facts">
              ${row('Tasting notes', esc(item.notes) || '–')}
              ${row('Asking price', item.state >= 3 ? `${eth(item.price)} <span class="muted">test funds</span>` : '<span class="muted">Not priced yet</span>')}
              ${row('SKU', item.sku)}${row('Product ID', item.productId)}
            </dl>
          </div>
          <div id="photo-form"></div>
        </section>
        <section class="card panel" aria-labelledby="custody-title">
          <div class="panel-head"><h2 id="custody-title">${icon('link')}Chain of custody</h2></div>
          <dl class="facts">
            ${row('Current holder', addressHtml(item.owner))}${row('Distributor', addressHtml(item.distributor))}
            ${row('Retailer', addressHtml(item.retailer))}${row('Consumer', addressHtml(item.consumer))}
          </dl>
        </section>
      </div>
      <div class="detail-side">
        <section class="card panel action" id="action" aria-live="polite"></section>
        <section class="card panel" aria-labelledby="activity-title">
          <div class="panel-head"><h2 id="activity-title">Activity</h2></div>
          <ol class="feed" id="activity-list"><li class="muted">Reading the event log…</li></ol>
        </section>
      </div>
    </div>`;
  paintAction();
  paintPhotoForm();
  loadActivity(mine, upc);
}

async function loadActivity(mine, upc) {
  const list = document.getElementById('activity-list');
  try {
    const journey = journeyOf(await getEvents(), upc);
    const shown = [...journey].reverse();
    const [times, image] = await Promise.all([Promise.all(shown.map((e) => getBlockTime(e.block))), getImage(journey).catch(() => null)]);
    if (mine !== ticket) return;
    list.innerHTML = shown.map((e, i) => {
      const name = e.stage === IMAGE ? 'Photo attached' : STAGES[e.stage].name;
      return `<li><span class="feed-dot">${icon(e.stage === IMAGE ? 'image' : STAGES[e.stage].icon)}</span>
        <span><strong>${name}</strong>${when(times[i])}</span>
        <a class="icon-link" href="${txUrl(e.tx)}" target="_blank" rel="noopener" aria-label="View the ${name} transaction">${icon('external')}</a></li>`;
    }).join('') || '<li class="muted">No events found yet. They appear a few seconds after a step is signed.</li>';
    if (image) {
      const photo = document.getElementById('photo');
      photo.innerHTML = `<img src="${esc(image)}" alt="Photo of batch ${upc} attached by a farmer" loading="lazy" referrerpolicy="no-referrer">`;
      // A dead link falls back to the placeholder instead of a broken image.
      photo.querySelector('img').addEventListener('error', () => {
        photo.innerHTML = `<span class="photo-empty">${icon('image')}Photo link did not load</span>`;
      });
    }
  } catch (error) {
    if (mine === ticket) list.innerHTML = `<li class="field-error">${esc(explainError(error))}</li>`;
  }
}

// Farmers can attach (or replace) the batch photo: addProductImage.
function paintPhotoForm() {
  const box = document.getElementById('photo-form');
  if (!box) return;
  box.innerHTML = wallet.account && onRightChain() && wallet.roles?.farmer ? `
    <form id="image-form" class="inline-form" novalidate>
      <div class="field"><label for="image-link">Photo link</label>
        <input id="image-link" name="link" autocomplete="off" spellcheck="false" placeholder="ipfs://… or https://…" aria-describedby="image-hint image-status">
        <p class="hint" id="image-hint">Farmers only. The link is stored on-chain and is public. An IPFS link keeps the photo from changing later.</p></div>
      <button type="submit" class="btn btn-quiet">${icon('image')}Attach photo</button>
      <p class="tx-status" id="image-status" role="status"></p>
    </form>` : '';
}

// The one thing this visitor can do next for the batch on screen:
// connect -> switch network -> (needs role) -> sign the step.
function paintAction() {
  const box = document.getElementById('action');
  const { item } = page;
  if (!box || !item) return;
  const next = nextStage(item.state);
  if (!next) {
    box.innerHTML = `<span class="action-art">${icon('cup')}</span><h2>Journey complete</h2>
      <p class="muted">Every step of this batch is signed and public. Nothing more to do here.</p>`;
    return;
  }
  const role = roleName(next.role);
  const head = `<p class="eyebrow">Next step</p><h2>${next.name}</h2><p class="muted">${next.blurb} Signed by a <strong>${role}</strong>.</p>`;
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
    box.innerHTML = `${head}<div class="notice"><p>This wallet is not a ${role}, so it cannot sign this step. Any existing ${role} can grant the role.</p></div>
      <a class="btn btn-quiet btn-block" href="#/access">Roles &amp; access</a>`;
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
    const receipt = await send(fn, args, {
      value,
      onSubmitted: (hash) => {
        button.textContent = 'Waiting for the network…';
        statusEl.innerHTML = `Signed. <a href="${txUrl(hash)}" target="_blank" rel="noopener">View transaction</a>`;
      },
    });
    itemCache.clear();
    return receipt;
  } catch (error) {
    statusEl.className = 'tx-status is-error';
    statusEl.textContent = explainError(error);
    button.disabled = false;
    button.classList.remove('is-busy');
    button.innerHTML = label;
    return null;
  }
}

// Puts a finished button back and reports success next to it.
function settle(button, label, statusEl, receipt, message) {
  button.disabled = false;
  button.classList.remove('is-busy');
  button.innerHTML = label;
  statusEl.className = 'tx-status is-ok';
  statusEl.innerHTML = `${message} <a href="${txUrl(receipt.hash)}" target="_blank" rel="noopener">View transaction</a>`;
}

async function signStep(button, priceWei) {
  const { item, upc } = page;
  const next = nextStage(item.state);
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

async function submitImage(form) {
  const { upc } = page;
  const statusEl = document.getElementById('image-status');
  const link = form.elements.link.value.trim();
  if (!toImageUrl(link)) {
    statusEl.className = 'tx-status is-error';
    statusEl.textContent = 'Enter a link that starts with ipfs:// or https://.';
    form.elements.link.setAttribute('aria-invalid', 'true');
    form.elements.link.focus();
    return;
  }
  const receipt = await runTx(form.querySelector('button[type=submit]'), statusEl, 'addProductImage', [upc, link]);
  if (!receipt || page.upc !== upc) return;
  toast(`Photo attached to batch ${upc}.`);
  route();
}

// ---------------------------------------------------------------- gate

// Pages that only make sense with a wallet on the right network show this first.
function gate(title, sub, need) {
  if (wallet.account && onRightChain() && wallet.roles) return false;
  let body;
  if (!wallet.account) body = `<p>${need}</p><button type="button" class="btn btn-primary" data-action="open-wallet">Connect wallet</button>`;
  else if (!onRightChain()) body = `<p>Your wallet is on another network.</p><button type="button" class="btn btn-primary" data-action="switch-chain">Switch to ${CONFIG.chainName}</button><p class="tx-status" id="tx-status" role="status"></p>`;
  else body = '<div class="skeleton" aria-busy="true"></div>';
  view.innerHTML = `${pageHead(title, sub)}<section class="card gate"><img src="assets/empty.svg" alt="" width="160" height="120">${body}</section>`;
  return true;
}

// ---------------------------------------------------------------- new batch

async function renderNew(mine) {
  document.title = 'New batch · Coffee Tracer';
  const sub = 'Harvest starts a batch and gives it the code that goes on the bag.';
  if (gate('New batch', sub, 'Connect a farmer wallet to harvest a batch.')) return;
  if (!wallet.roles.farmer) {
    view.innerHTML = `${pageHead('New batch', sub)}<section class="card gate"><img src="assets/empty.svg" alt="" width="160" height="120">
      <p>Only farmers start a batch, and ${short(wallet.account)} is not one yet. Any existing farmer can grant the role.</p>
      <a class="btn btn-primary" href="#/access">Roles &amp; access</a></section>`;
    return;
  }
  view.innerHTML = `${pageHead('New batch', sub)}
    <form class="card panel form" id="harvest-form" novalidate>
      <fieldset><legend>Batch</legend>
        <div class="field"><label for="h-upc">Batch code (UPC)</label>
          <input id="h-upc" name="upc" inputmode="numeric" autocomplete="off" required aria-describedby="h-upc-hint"><p class="hint" id="h-upc-hint">A whole number that is not in use yet.</p></div>
        <div class="field"><label for="h-notes">Tasting notes</label><textarea id="h-notes" name="notes" maxlength="240" rows="2" placeholder="Brown sugar, orange peel, cocoa"></textarea></div>
      </fieldset>
      <fieldset><legend>Origin</legend>
        <div class="field"><label for="h-farm">Farm name</label><input id="h-farm" name="farmName" maxlength="60" required autocomplete="organization"></div>
        <div class="field"><label for="h-info">About the farm</label><input id="h-info" name="farmInfo" maxlength="160" placeholder="Region, altitude, variety"></div>
        <div class="field-pair">
          <div class="field"><label for="h-lat">Latitude</label><input id="h-lat" name="latitude" inputmode="decimal" placeholder="-7.1608" required></div>
          <div class="field"><label for="h-lng">Longitude</label><input id="h-lng" name="longitude" inputmode="decimal" placeholder="107.4020" required></div>
        </div>
      </fieldset>
      <fieldset><legend>Payment</legend>
        <div class="field"><label for="h-farmer">Farmer wallet</label>
          <input id="h-farmer" name="farmer" autocomplete="off" spellcheck="false" value="${wallet.account}" required aria-describedby="h-farmer-hint">
          <p class="hint" id="h-farmer-hint">The distributor's payment for this batch goes to this address. It starts as your wallet.</p></div>
      </fieldset>
      <div class="form-foot"><button type="submit" class="btn btn-primary">Harvest batch</button>
        <p class="tx-status" id="harvest-status" role="status"></p></div>
    </form>`;
  try {
    const batches = summarizeBatches(await getEvents());
    const field = document.getElementById('h-upc');
    if (mine === ticket && field && !field.value) {
      field.value = (batches.reduce((max, b) => (BigInt(b.upc) > max ? BigInt(b.upc) : max), 1000n) + 1n).toString();
    }
  } catch {
    // no suggestion: the field stays empty and the visitor picks a code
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
  if (!UPC.test(upc)) return fail('The batch code must be a whole number above zero.', 'upc');
  if (!data.farmName.trim()) return fail('Give the farm a name.', 'farmName');
  const inRange = (text, limit) => /^-?\d{1,3}(\.\d+)?$/.test(text) && Math.abs(Number(text)) <= limit;
  if (!inRange(data.latitude.trim(), 90)) return fail('Latitude must be a number between -90 and 90.', 'latitude');
  if (!inRange(data.longitude.trim(), 180)) return fail('Longitude must be a number between -180 and 180.', 'longitude');
  const farmer = data.farmer.trim();
  if (!isAddress(farmer) || sameAddress(farmer, ZERO)) return fail('The farmer wallet is not a valid Ethereum address.', 'farmer');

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
  const args = [upc, farmer, data.farmName.trim(), data.farmInfo.trim(), data.latitude.trim(), data.longitude.trim(), data.notes.trim()];
  const receipt = await runTx(button, document.getElementById('harvest-status'), 'harvestItem', args);
  if (!receipt) return;
  toast(`Batch ${upc} harvested.`);
  location.hash = `#/batch/${upc}`;
}

// ---------------------------------------------------------------- roles & access

async function renderAccess(mine) {
  document.title = 'Roles & access · Coffee Tracer';
  const sub = 'Who may sign which step. Roles are handed on by the wallets that already hold them.';
  const lookup = `
    <form class="card panel form" id="check-form" novalidate>
      <div class="panel-head"><h2>${icon('search')}Check a wallet</h2></div>
      <div class="field"><label for="c-address">Wallet address</label>
        <input id="c-address" name="address" autocomplete="off" spellcheck="false" placeholder="0x…" required></div>
      <div class="form-foot"><button type="submit" class="btn btn-quiet">Check roles</button></div>
      <div id="check-result" aria-live="polite"></div>
    </form>`;

  if (!wallet.account || !onRightChain() || !wallet.roles) {
    gate('Roles & access', sub, 'Connect a wallet to see its roles, grant a role or give one up. Checking another wallet needs no connection.');
    view.insertAdjacentHTML('beforeend', `<div class="forms single">${lookup}</div>`);
    return;
  }

  const held = Object.keys(ROLES).filter((k) => wallet.roles[k]);
  const cards = Object.entries(ROLES).map(([key, role]) => {
    const has = wallet.roles[key];
    const signs = STAGES.filter((s) => s.role === key).map((s) => s.name).join(', ');
    return `<li class="card role-card ${has ? 'held' : ''}">
      <span class="role-art role-${key}">${icon(`role-${key}`)}</span>
      <div><h3>${role.label}</h3><p class="muted">Signs: ${signs}</p></div>
      ${has ? `<span class="pill pill-on">${icon('check')}Held</span>
        <button type="button" class="btn btn-quiet btn-small" data-action="renounce" data-role="${key}">Give up role</button>` : '<span class="pill">Not granted</span>'}
    </li>`;
  }).join('');

  const grant = held.length ? `
    <form class="card panel form" id="grant-form" novalidate>
      <div class="panel-head"><h2>${icon('key')}Grant a role</h2></div>
      <p class="hint">You can hand any role you hold to another wallet. You cannot take it back: only that wallet can give it up.</p>
      <div class="field"><label for="g-role">Role</label>
        <select id="g-role" name="role">${held.map((k) => `<option value="${k}">${ROLES[k].label}</option>`).join('')}</select></div>
      <div class="field"><label for="g-address">Wallet address</label>
        <input id="g-address" name="address" autocomplete="off" spellcheck="false" placeholder="0x…" required></div>
      <div class="form-foot"><button type="submit" class="btn btn-primary">Grant role</button>
        <p class="tx-status" id="grant-status" role="status"></p></div>
    </form>` : `<div class="card panel form"><div class="panel-head"><h2>${icon('key')}Grant a role</h2></div>
      <div class="notice"><p>${short(wallet.account)} holds no role, so it can trace batches but not sign steps or grant roles. Ask a current role holder to grant one.</p></div></div>`;

  view.innerHTML = `${pageHead('Roles & access', sub)}
    <ul class="role-cards">${cards}</ul>
    <p class="tx-status" id="renounce-status" role="status"></p>
    <div class="forms">${grant}${lookup}</div>
    <div id="admin"></div>`;

  // The owner-only kill switch is shown to the owner alone.
  try {
    const owner = await getOwner();
    if (mine !== ticket || !wallet.account || !sameAddress(owner, wallet.account)) return;
    document.getElementById('admin').innerHTML = `
      <section class="card panel danger" aria-labelledby="admin-title">
        <div class="panel-head"><h2 id="admin-title">${icon('alert')}Contract owner</h2></div>
        <p>This wallet deployed the contract, so it alone can call <code>kill()</code>. On today's Ethereum that sends any ETH the contract holds to you; it no longer deletes the contract or its batches.</p>
        <div class="form-foot"><button type="button" class="btn btn-danger" data-action="kill">Call kill()</button>
          <p class="tx-status" id="kill-status" role="status"></p></div>
      </section>`;
  } catch {
    // the owner panel is optional: without it the page still works
  }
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
    return fail(`That wallet is already a ${roleName(data.role)}.`, 'address');
  }
  const statusEl = document.getElementById('grant-status');
  const receipt = await runTx(button, statusEl, role.add, [address]);
  if (!receipt) return;
  toast(`${short(address)} is now a ${roleName(data.role)}.`);
  form.reset();
  settle(button, 'Grant role', statusEl, receipt, 'Role granted.');
  if (sameAddress(address, wallet.account)) refreshRoles();
}

async function submitCheck(form) {
  const result = document.getElementById('check-result');
  const address = form.elements.address.value.trim();
  if (!isAddress(address)) {
    result.innerHTML = '<p class="field-error">That is not a valid Ethereum address. It should be 0x followed by 40 characters.</p>';
    form.elements.address.setAttribute('aria-invalid', 'true');
    form.elements.address.focus();
    return;
  }
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  try {
    const roles = await getRoles(address);
    result.innerHTML = `<p class="hint">${addressHtml(address)} holds:</p><ul class="check-list">${Object.entries(ROLES).map(([key, role]) =>
      `<li class="${roles[key] ? 'yes' : 'no'}">${icon(roles[key] ? 'check' : 'close')}${role.label}<span class="sr-only">${roles[key] ? ': held' : ': not held'}</span></li>`).join('')}</ul>`;
  } catch (error) {
    result.innerHTML = `<p class="field-error">${esc(explainError(error))}</p>`;
  } finally {
    button.disabled = false;
  }
}

// Second click confirms: giving a role up cannot be undone by this wallet.
async function renounce(button) {
  const key = button.dataset.role;
  const statusEl = document.getElementById('renounce-status');
  if (button.dataset.armed !== 'yes') {
    button.dataset.armed = 'yes';
    button.classList.add('btn-danger');
    button.textContent = 'Confirm: give up';
    statusEl.className = 'tx-status';
    statusEl.textContent = `Giving up ${roleName(key)} means this wallet can no longer sign ${roleName(key)} steps. Only another ${roleName(key)} can grant it back.`;
    return;
  }
  const receipt = await runTx(button, statusEl, ROLES[key].renounce, []);
  if (!receipt) return;
  toast(`${short(wallet.account)} is no longer a ${roleName(key)}.`);
  await refreshRoles();
  route();
}

async function kill(button) {
  const statusEl = document.getElementById('kill-status');
  if (button.dataset.armed !== 'yes') {
    button.dataset.armed = 'yes';
    button.textContent = 'Confirm: call kill()';
    return;
  }
  const label = 'Call kill()';
  const receipt = await runTx(button, statusEl, 'kill', []);
  if (!receipt) return;
  delete button.dataset.armed;
  settle(button, label, statusEl, receipt, 'kill() was called.');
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
    body.innerHTML = `<dl class="facts">
        <div><dt>Address</dt><dd>${addressHtml(wallet.account)}</dd></div>
        <div><dt>Network</dt><dd>${onRightChain() ? CONFIG.chainName : 'Another network'}</dd></div>
        <div><dt>Roles</dt><dd>${roles}</dd></div>
      </dl>
      <a class="btn btn-quiet btn-block" href="#/access" data-action="close-wallet">Roles &amp; access</a>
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
    renounce: () => renounce(target),
    kill: () => kill(target),
    reload: route,
    'more-batches': () => { page.limit += ROWS_PER_PAGE; loadBatches(ticket); },
  };
  actions[target.dataset.action]?.();
});

document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.id === 'lookup') {
    const upc = form.elements.upc.value.trim();
    const error = document.getElementById('lookup-error');
    if (!UPC.test(upc)) {
      error.textContent = 'Enter the number printed on the bag, digits only.';
      form.elements.upc.setAttribute('aria-invalid', 'true');
      form.elements.upc.focus();
      return;
    }
    error.textContent = '';
    form.reset();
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
  } else if (form.id === 'harvest-form') submitHarvest(form);
  else if (form.id === 'grant-form') submitGrant(form);
  else if (form.id === 'check-form') submitCheck(form);
  else if (form.id === 'image-form') submitImage(form);
});

// A field stops being flagged as soon as the visitor edits it.
document.addEventListener('input', (event) => {
  event.target.removeAttribute('aria-invalid');
  if (event.target.id === 'lookup-upc') document.getElementById('lookup-error').textContent = '';
});

// Clicking the dimmed area around the dialog closes it.
walletDialog.addEventListener('click', (event) => {
  if (event.target === walletDialog) walletDialog.close();
});

onWalletChange(() => {
  paintWalletButton();
  if (walletDialog.open && wallet.account) openWalletDialog();
  // A transaction in flight owns its button: leave the page alone until it settles.
  if (document.querySelector('.is-busy')) return;
  if (page.name === 'batch') { paintAction(); paintPhotoForm(); } else route();
});

window.addEventListener('hashchange', route);

document.getElementById('contract-link').href = `${CONFIG.explorer}/address/${CONFIG.contract}`;
document.getElementById('contract-link').textContent = short(CONFIG.contract);
paintWalletButton();
route();
reconnect().catch(() => {});
