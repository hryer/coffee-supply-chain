// Everything that touches the blockchain: reads over a public RPC, writes
// through the visitor's wallet. No DOM in here.
import { CONFIG } from './config.js';

const { ethers } = window;

const ABI = [
  'function harvestItem(uint256 upc, address originFarmerID, string originFarmName, string originFarmInformation, string originFarmLatitude, string originFarmLongitude, string productNotes)',
  'function processItem(uint256 upc)',
  'function packItem(uint256 upc)',
  'function sellItem(uint256 upc, uint256 price)',
  'function buyItem(uint256 upc) payable',
  'function shipItem(uint256 upc)',
  'function receiveItem(uint256 upc)',
  'function purchaseItem(uint256 upc)',
  'function fetchItemBufferOne(uint256 upc) view returns (uint256 itemSKU, uint256 itemUPC, address ownerID, address originFarmerID, string originFarmName, string originFarmInformation, string originFarmLatitude, string originFarmLongitude)',
  'function fetchItemBufferTwo(uint256 upc) view returns (uint256 itemSKU, uint256 itemUPC, uint256 productID, string productNotes, uint256 productPrice, uint256 itemState, address distributorID, address retailerID, address consumerID)',
  'function isFarmer(address) view returns (bool)',
  'function isDistributor(address) view returns (bool)',
  'function isRetailer(address) view returns (bool)',
  'function isConsumer(address) view returns (bool)',
  'function addFarmer(address)',
  'function addDistributor(address)',
  'function addRetailer(address)',
  'function addConsumer(address)',
  'function renounceFarmer()',
  'function renounceDistributor()',
  'function renounceRetailer()',
  'function renounceConsumer()',
  'function addProductImage(uint256 upc, string productImage)',
  'function kill()',
  'event Harvested(uint256 upc)',
  'event Processed(uint256 upc)',
  'event Packed(uint256 upc)',
  'event ForSale(uint256 upc)',
  'event Sold(uint256 upc)',
  'event Shipped(uint256 upc)',
  'event Received(uint256 upc)',
  'event Purchased(uint256 upc)',
  'event SavedImage(uint256 upc)',
];

// The contract's State enum, in order. `role` and `fn` say who moves a batch
// INTO this stage and with which call.
export const STAGES = [
  { name: 'Harvested', role: 'farmer', fn: 'harvestItem', verb: 'Harvest', icon: 'cherry', blurb: 'Cherries picked at the farm.' },
  { name: 'Processed', role: 'farmer', fn: 'processItem', verb: 'Mark as processed', icon: 'mill', blurb: 'Pulped, washed and dried.' },
  { name: 'Packed', role: 'farmer', fn: 'packItem', verb: 'Mark as packed', icon: 'sack', blurb: 'Bagged and labelled with its UPC.' },
  { name: 'For sale', role: 'farmer', fn: 'sellItem', verb: 'Put up for sale', icon: 'tag', blurb: 'The farmer sets a price.' },
  { name: 'Sold', role: 'distributor', fn: 'buyItem', verb: 'Buy this batch', icon: 'coin', blurb: 'A distributor pays the farmer.' },
  { name: 'Shipped', role: 'distributor', fn: 'shipItem', verb: 'Mark as shipped', icon: 'truck', blurb: 'On the road to the retailer.' },
  { name: 'Received', role: 'retailer', fn: 'receiveItem', verb: 'Confirm receipt', icon: 'shop', blurb: 'The retailer takes delivery.' },
  { name: 'Purchased', role: 'consumer', fn: 'purchaseItem', verb: 'Purchase', icon: 'cup', blurb: 'In the hands of the drinker.' },
];
// Event name -> stage index. SavedImage is not a stage: it gets IMAGE.
export const IMAGE = -1;
const STAGE_BY_EVENT = {
  ...Object.fromEntries(['Harvested', 'Processed', 'Packed', 'ForSale', 'Sold', 'Shipped', 'Received', 'Purchased'].map((e, i) => [e, i])),
  SavedImage: IMAGE,
};

export const ROLES = {
  farmer: { label: 'Farmer', check: 'isFarmer', add: 'addFarmer', renounce: 'renounceFarmer' },
  distributor: { label: 'Distributor', check: 'isDistributor', add: 'addDistributor', renounce: 'renounceDistributor' },
  retailer: { label: 'Retailer', check: 'isRetailer', add: 'addRetailer', renounce: 'renounceRetailer' },
  consumer: { label: 'Consumer', check: 'isConsumer', add: 'addConsumer', renounce: 'renounceConsumer' },
};

const readProvider = new ethers.JsonRpcProvider(CONFIG.rpcUrl, CONFIG.chainId, { staticNetwork: true });
const reader = new ethers.Contract(CONFIG.contract, ABI, readProvider);

export const formatEth = (wei) => ethers.formatEther(wei);
export const parseEth = (text) => ethers.parseEther(text);
export const isAddress = (text) => ethers.isAddress(text);
export const sameAddress = (a, b) => a.toLowerCase() === b.toLowerCase();

// ---------------------------------------------------------------- reads

// A batch as the contract stores it, or null when the UPC was never harvested
// (the contract's sku counter starts at 1, so sku 0 means "no such item").
// Public RPCs sit behind load balancers whose nodes can trail each other by a
// block or two. For a short while after one of our own transactions, reads are
// pinned to the block it landed in and retried until the node has it, so the
// page never shows the state from before the visitor's own action.
let pinned = { block: 0, until: 0 };
async function read(call) {
  if (Date.now() > pinned.until) return call({});
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await call({ blockTag: pinned.block });
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }
}

export async function getItem(upc) {
  const [one, two] = await read((at) => Promise.all([reader.fetchItemBufferOne(upc, at), reader.fetchItemBufferTwo(upc, at)]));
  if (one.itemSKU === 0n) return null;
  return {
    upc: one.itemUPC,
    sku: one.itemSKU,
    owner: one.ownerID,
    farmer: one.originFarmerID,
    farmName: one.originFarmName,
    farmInfo: one.originFarmInformation,
    latitude: one.originFarmLatitude,
    longitude: one.originFarmLongitude,
    productId: two.productID,
    notes: two.productNotes,
    price: two.productPrice,
    state: Number(two.itemState),
    distributor: two.distributorID,
    retailer: two.retailerID,
    consumer: two.consumerID,
  };
}

export async function getRoles(account) {
  const keys = Object.keys(ROLES);
  const held = await read((at) => Promise.all(keys.map((k) => reader[ROLES[k].check](account, at))));
  return Object.fromEntries(keys.map((k, i) => [k, held[i]]));
}

export const getBalance = (account) => readProvider.getBalance(account);

// The deployer, who alone can call kill(). `contractOwner` has no getter, so
// read its storage slot: the four role sets take slots 0-3, the owner slot 4.
let owner = null;
export async function getOwner() {
  owner ??= ethers.getAddress(ethers.dataSlice(await readProvider.getStorage(CONFIG.contract, 4), 12));
  return owner;
}

// The picture a farmer attached with addProductImage, as a URL safe to put in
// an <img>, or null. The contract stores the link but has no getter for it, so
// it is read back from the calldata of the batch's latest SavedImage transaction.
const imageByTx = new Map();
export async function getImage(journey) {
  const saved = journey.filter((e) => e.stage === IMAGE).at(-1);
  if (!saved) return null;
  if (!imageByTx.has(saved.tx)) {
    const tx = await readProvider.getTransaction(saved.tx);
    let link = null;
    try {
      const call = reader.interface.parseTransaction({ data: tx.data });
      if (call?.name === 'addProductImage') link = call.args.productImage;
    } catch {
      // sent through another contract: the link is not recoverable from here
    }
    imageByTx.set(saved.tx, toImageUrl(link));
  }
  return imageByTx.get(saved.tx);
}

// Accepts https:// and ipfs:// links only; anything else (javascript:, data:, http:) is refused.
export function toImageUrl(link) {
  const text = String(link ?? '').trim();
  const ipfs = /^ipfs:\/\/(?:ipfs\/)?([A-Za-z0-9]{46,100}(?:\/[\w.\-/%]*)?)$/.exec(text);
  if (ipfs) return `https://ipfs.io/ipfs/${ipfs[1]}`;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const blockTimes = new Map();
export async function getBlockTime(blockNumber) {
  if (!blockTimes.has(blockNumber)) {
    const block = await readProvider.getBlock(blockNumber);
    blockTimes.set(blockNumber, block.timestamp);
  }
  return blockTimes.get(blockNumber);
}

// Every stage event the contract has emitted, oldest first:
// { stage, upc (string), block, tx, index }.
// The contract has no way to list batches, so its event log is the index.
// shortcut: scans the RPC in logChunk-sized steps and remembers the result in
// localStorage, so only new blocks are scanned per visit. A first visit costs
// (blocks since deploy / logChunk) requests; move to an indexer (The Graph,
// Ponder) once that passes ~100 requests, i.e. about 18 months of Sepolia.
const cacheKey = `coffeetracer:events:v2:${CONFIG.chainId}:${CONFIG.contract}`;
let eventState = loadEventCache();
let scanning = null;

function loadEventCache() {
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey));
    if (saved && Number.isInteger(saved.scannedTo) && Array.isArray(saved.events)) return saved;
  } catch {
    // unreadable or blocked storage: start from the deploy block
  }
  return { scannedTo: CONFIG.deployBlock - 1, events: [] };
}

export function getEvents() {
  scanning ??= scanEvents().finally(() => { scanning = null; });
  return scanning;
}

async function scanEvents() {
  // Stay a few blocks behind the head so a reorg cannot leave a stale entry cached.
  const head = (await readProvider.getBlockNumber()) - 2;
  const topics = [Object.keys(STAGE_BY_EVENT).map((name) => reader.interface.getEvent(name).topicHash)];
  for (let from = eventState.scannedTo + 1; from <= head; from += CONFIG.logChunk) {
    const to = Math.min(from + CONFIG.logChunk - 1, head);
    const logs = await readProvider.getLogs({ address: CONFIG.contract, topics, fromBlock: from, toBlock: to });
    for (const log of logs) addEvent(reader.interface.parseLog(log), log.blockNumber, log.transactionHash, log.index);
    eventState.scannedTo = to;
  }
  eventState.events.sort((a, b) => a.block - b.block || a.index - b.index);
  try {
    localStorage.setItem(cacheKey, JSON.stringify(eventState));
  } catch {
    // storage full or blocked: the next visit rescans
  }
  return eventState.events;
}

function addEvent(parsed, block, tx, index) {
  if (eventState.events.some((e) => e.tx === tx && e.index === index)) return;
  eventState.events.push({ stage: STAGE_BY_EVENT[parsed.name], upc: parsed.args.upc.toString(), block, tx, index });
}

// Adds the events of a transaction we just saw confirmed, so the UI does not
// wait for the scan's 2-block lag.
function rememberReceipt(receipt) {
  for (const log of receipt.logs) {
    let parsed = null;
    try { parsed = reader.interface.parseLog(log); } catch { /* not one of ours */ }
    if (parsed && parsed.name in STAGE_BY_EVENT) addEvent(parsed, receipt.blockNumber, receipt.hash, log.index);
  }
}

// UPCs with their latest known stage, newest batch first.
export function summarizeBatches(events) {
  const byUpc = new Map();
  for (const e of events) {
    const entry = byUpc.get(e.upc) ?? { upc: e.upc, firstBlock: e.block, lastBlock: e.block };
    // A re-harvest overwrites the item on-chain, so it restarts the journey here too.
    if (e.stage === IMAGE) continue;
    if (e.stage === 0) entry.firstBlock = e.block;
    entry.stage = e.stage;
    entry.lastBlock = e.block;
    byUpc.set(e.upc, entry);
  }
  return [...byUpc.values()].sort((a, b) => b.firstBlock - a.firstBlock || Number(BigInt(b.upc) - BigInt(a.upc)));
}

// The events of one batch's current journey (since its last harvest).
export function journeyOf(events, upc) {
  const mine = events.filter((e) => e.upc === String(upc));
  const start = mine.map((e) => e.stage).lastIndexOf(0);
  return start === -1 ? mine : mine.slice(start);
}

// ---------------------------------------------------------------- wallet

// Wallets announce themselves over EIP-6963; window.ethereum is the fallback
// for older ones.
const announced = new Map();
window.addEventListener('eip6963:announceProvider', (event) => {
  announced.set(event.detail.info.rdns || event.detail.info.uuid, event.detail);
});
window.dispatchEvent(new Event('eip6963:requestProvider'));

export function listWallets() {
  const found = [...announced.entries()].map(([id, d]) => ({ id, name: d.info.name, icon: d.info.icon, provider: d.provider }));
  if (!found.length && window.ethereum) found.push({ id: 'injected', name: 'Browser wallet', icon: '', provider: window.ethereum });
  return found;
}

export const wallet = { provider: null, account: null, chainId: null, roles: null };
const listeners = new Set();
export const onWalletChange = (fn) => listeners.add(fn);
const notify = () => listeners.forEach((fn) => fn(wallet));

const REMEMBER = 'coffeetracer:wallet';

async function adopt(entry, accounts) {
  if (wallet.provider && wallet.provider !== entry.provider) {
    wallet.provider.removeListener?.('accountsChanged', onAccounts);
    wallet.provider.removeListener?.('chainChanged', onChain);
  }
  if (wallet.provider !== entry.provider) {
    entry.provider.on?.('accountsChanged', onAccounts);
    entry.provider.on?.('chainChanged', onChain);
  }
  wallet.provider = entry.provider;
  wallet.chainId = Number(await entry.provider.request({ method: 'eth_chainId' }));
  await setAccount(accounts[0]);
  try { localStorage.setItem(REMEMBER, entry.id); } catch { /* not remembered */ }
}

async function setAccount(account) {
  wallet.account = account ? ethers.getAddress(account) : null;
  wallet.roles = null;
  notify();
  if (wallet.account) await refreshRoles();
}

export async function refreshRoles() {
  const account = wallet.account;
  if (!account) return;
  const roles = await getRoles(account);
  if (wallet.account === account) {
    wallet.roles = roles;
    notify();
  }
}

function onAccounts(accounts) {
  if (!accounts.length) disconnect();
  else setAccount(accounts[0]).catch(() => {});
}
function onChain(chainId) {
  wallet.chainId = Number(chainId);
  notify();
}

export async function connect(walletId) {
  const entry = listWallets().find((w) => w.id === walletId);
  if (!entry) throw new Error('That wallet is no longer available. Reload the page and try again.');
  const accounts = await entry.provider.request({ method: 'eth_requestAccounts' });
  await adopt(entry, accounts);
}

// Picks up a wallet the visitor connected on an earlier visit, without a prompt.
export async function reconnect() {
  let id = null;
  try { id = localStorage.getItem(REMEMBER); } catch { /* nothing remembered */ }
  const entry = id && listWallets().find((w) => w.id === id);
  if (!entry) return;
  const accounts = await entry.provider.request({ method: 'eth_accounts' });
  if (accounts.length) await adopt(entry, accounts);
}

export function disconnect() {
  wallet.provider?.removeListener?.('accountsChanged', onAccounts);
  wallet.provider?.removeListener?.('chainChanged', onChain);
  wallet.provider = null;
  wallet.account = null;
  wallet.chainId = null;
  wallet.roles = null;
  try { localStorage.removeItem(REMEMBER); } catch { /* nothing to forget */ }
  notify();
}

export const onRightChain = () => wallet.chainId === CONFIG.chainId;

export async function switchChain() {
  const chainId = ethers.toQuantity(CONFIG.chainId);
  try {
    await wallet.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (error) {
    // 4902: the wallet does not know this chain yet.
    if (error?.code !== 4902 && error?.data?.originalError?.code !== 4902) throw error;
    await wallet.provider.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId,
        chainName: CONFIG.chainName,
        nativeCurrency: CONFIG.currency,
        rpcUrls: [CONFIG.rpcUrl],
        blockExplorerUrls: [CONFIG.explorer],
      }],
    });
  }
  wallet.chainId = Number(await wallet.provider.request({ method: 'eth_chainId' }));
  notify();
}

// ---------------------------------------------------------------- writes

// Sends one contract call from the connected wallet and waits for it to be
// mined. `onSubmitted(hash)` fires once the wallet has signed.
// A receipt means the transaction is in a block, which is all we wait for.
// Polled on our own RPC: wallet RPCs can lag or rate-limit, and ethers'
// waitForTransaction can sit out one more block when its cached block number
// is older than the receipt (forever on a chain with no other traffic).
async function waitForReceipt(hash, timeout = 180_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const receipt = await readProvider.getTransactionReceipt(hash).catch(() => null);
    if (receipt) return receipt;
    if (Date.now() > deadline) throw new Error('The network has not confirmed this yet. Check the transaction link before trying again.');
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

export async function send(fn, args, { value, onSubmitted } = {}) {
  if (!wallet.account) throw new Error('Connect a wallet first.');
  if (!onRightChain()) throw new Error(`Switch your wallet to ${CONFIG.chainName} first.`);
  const signer = await new ethers.BrowserProvider(wallet.provider, CONFIG.chainId).getSigner(wallet.account);
  const tx = await reader.connect(signer)[fn](...args, value === undefined ? {} : { value });
  onSubmitted?.(tx.hash);
  const receipt = await waitForReceipt(tx.hash);
  if (receipt.status !== 1) throw new Error('The transaction was mined but failed. Nothing changed.');
  rememberReceipt(receipt);
  pinned = { block: receipt.blockNumber, until: Date.now() + 20_000 };
  return receipt;
}

const REVERTS = {
  'Not yet harvested': 'This batch is not at the Harvested stage any more. Reload to see where it is.',
  'Not yet Processed': 'This batch has to be processed first.',
  'Not yet Packed': 'This batch has to be packed first.',
  'Not yet ForSale': 'This batch is not for sale right now.',
  'Not yet Sold': 'This batch has to be bought by a distributor first.',
  'Not yet Shipped': 'This batch has to be shipped first.',
  'Not yet Received': 'The retailer has to receive this batch first.',
  'Your money doesnt enough to buy this item': 'The payment is lower than the asking price.',
};

// Turns a wallet or contract error into a sentence a person can act on.
export function explainError(error) {
  const code = error?.code ?? error?.info?.error?.code;
  if (code === 'ACTION_REJECTED' || code === 4001) return 'You cancelled the request in your wallet.';
  if (code === -32002) return 'Your wallet already has a request open. Open the wallet to answer it.';
  if (code === 'INSUFFICIENT_FUNDS') return `Not enough ${CONFIG.chainName} ETH in this wallet to pay for the transaction.`;
  const reason = error?.reason ?? error?.revert?.args?.[0];
  if (reason && REVERTS[reason]) return REVERTS[reason];
  if (code === 'CALL_EXCEPTION') {
    return reason
      ? `The contract refused: ${reason}`
      : 'The contract refused this action. The usual cause is that this wallet does not hold the role the step needs.';
  }
  if (code === 'TIMEOUT') return 'Still waiting for the network after 3 minutes. Check the transaction in your wallet before trying again.';
  if (code === 'NETWORK_ERROR' || code === 'SERVER_ERROR') return 'Could not reach the Sepolia network. Check your connection and try again.';
  return error?.shortMessage || error?.message || 'Something went wrong. Try again.';
}
