// End-to-end check of the site against a local chain: walks one batch through
// all eight stages in a real browser, with a stand-in wallet backed by anvil.
//
//   anvil --port 8546 &                       # local chain, unlocked dev accounts
//   node website/tests/e2e.mjs                # needs `playwright` resolvable (npm i playwright)
//
// Env: ANVIL_URL, CHROME_PATH (a Chromium binary), SHOTS (dir for screenshots).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..');
const repo = path.resolve(site, '..');
const ANVIL = process.env.ANVIL_URL ?? 'http://127.0.0.1:8546';
const SHOTS = process.env.SHOTS;
// anvil's well-known dev accounts 0 and 1 (public test keys, never funded on a real network)
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const OWNER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const STRANGER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

// A fresh contract per run, built from the repo's own source.
const out = execFileSync('forge', [
  'create', 'contracts/coffeebase/SupplyChain.sol:SupplyChain', '--root', repo, '--contracts', 'contracts',
  '--out', path.join(process.env.TMPDIR ?? '/tmp', 'kopitrace-out'), '--cache-path', path.join(process.env.TMPDIR ?? '/tmp', 'kopitrace-cache'),
  '--use', '0.8.4', '--optimize', '--optimizer-runs', '200', '--rpc-url', ANVIL, '--private-key', OWNER_KEY, '--broadcast', '--json',
], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const contract = JSON.parse(out).deployedTo;

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const file = path.join(site, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
// Point the site at the local chain instead of Sepolia.
await context.route('**/js/config.js', (r) => r.fulfill({
  contentType: 'text/javascript',
  body: `export const CONFIG = ${JSON.stringify({
    chainId: 31337, chainName: 'Sepolia', currency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrl: ANVIL, explorer: 'https://explorer.invalid', contract, deployBlock: 0, logChunk: 40000,
  })};`,
}));
// Stand-in wallet: signs with anvil's unlocked accounts, starts on the wrong network.
await context.addInitScript(({ anvil, account }) => {
  const state = { account, chain: '0x1', handlers: {} };
  window.__wallet = state;
  let id = 0;
  window.ethereum = {
    on: (name, fn) => { (state.handlers[name] ??= []).push(fn); },
    removeListener: () => {},
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [state.account];
      if (method === 'eth_chainId') return state.chain;
      if (method === 'wallet_switchEthereumChain') {
        state.chain = params[0].chainId;
        (state.handlers.chainChanged ?? []).forEach((fn) => fn(state.chain));
        return null;
      }
      const res = await fetch(anvil, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
      const json = await res.json();
      if (json.error) throw Object.assign(new Error(json.error.message), json.error);
      return json.result;
    },
  };
}, { anvil: ANVIL, account: OWNER });

const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };
const step = (name) => console.log(`ok  ${name}`);

try {
  // Home on an empty contract.
  await page.goto(base);
  await page.getByRole('heading', { name: 'No batches yet' }).waitFor();
  await shot('01-home-empty');
  step('home shows the empty state');

  // Unknown batch code.
  await page.getByLabel('Batch code (UPC)').fill('abc');
  await page.getByRole('button', { name: 'Trace batch' }).click();
  await page.getByText('digits only').waitFor();
  await page.getByLabel('Batch code (UPC)').fill('4242');
  await page.getByRole('button', { name: 'Trace batch' }).click();
  await page.getByRole('heading', { name: 'No batch with code 4242' }).waitFor();
  step('lookup validates input and reports an unknown code');

  // Workspace: connect -> wrong network -> switch -> roles.
  await page.goto(`${base}#/workspace`);
  await page.locator('main').getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Browser wallet/ }).click();
  await page.locator('main').getByRole('button', { name: 'Switch to Sepolia' }).click();
  await page.getByRole('heading', { name: 'Harvest a new batch' }).waitFor();
  assert.equal(await page.locator('.role-chip.held').count(), 4, 'the deployer holds all four roles');
  step('connect, switch network, roles detected');

  // Harvest, with hostile text to prove chain data is escaped.
  await page.waitForFunction(() => document.getElementById('h-upc').value === '1001'); // first suggested code
  await page.getByLabel('Farm name').fill('<img src=x onerror="window.__xss=1">Puntang');
  await page.getByLabel('About the farm').fill('West Java, 1400 masl');
  await page.getByLabel('Latitude').fill('200');
  await page.getByLabel('Longitude').fill('107.6');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.getByText('Latitude must be a number between -90 and 90.').waitFor();
  await page.getByLabel('Latitude').fill('-7.11');
  await page.getByLabel('Tasting notes').fill('Brown sugar, orange peel');
  await shot('02-workspace');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.waitForURL(/#\/batch\/1001$/);
  await page.getByRole('heading', { name: 'Harvested', level: 1 }).waitFor();
  assert.equal(await page.evaluate(() => window.__xss), undefined, 'farm name must not run as HTML');
  await page.getByText('<img src=x onerror="window.__xss=1">Puntang').waitFor();
  step('harvest validates, creates the batch, escapes chain text');

  // Re-using a code is refused before any transaction.
  await page.goto(`${base}#/workspace`);
  await page.getByLabel('Batch code (UPC)').fill('1001');
  await page.getByLabel('Farm name').fill('Dup');
  await page.getByLabel('Latitude').fill('1');
  await page.getByLabel('Longitude').fill('1');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.getByText('Batch code 1001 is already in use').waitFor();
  step('an existing batch code cannot be overwritten');

  // Walk the batch through the remaining seven stages.
  await page.goto(`${base}#/batch/1001`);
  const action = page.locator('#action');
  for (const [button, next] of [['Mark as processed', 'Processed'], ['Mark as packed', 'Packed']]) {
    await action.getByRole('button', { name: button }).click();
    await page.getByRole('heading', { name: next, level: 1 }).waitFor();
  }
  await action.getByRole('button', { name: 'Put up for sale' }).click();
  await action.getByText('Enter a price above zero').waitFor();
  await action.getByLabel('Asking price').fill('0.25');
  await action.getByRole('button', { name: 'Put up for sale' }).click();
  await page.getByRole('heading', { name: 'For sale', level: 1 }).waitFor();
  await shot('03-batch-for-sale');

  await action.getByRole('button', { name: 'Buy for 0.25 ETH' }).click();
  await page.getByRole('heading', { name: 'Sold', level: 1 }).waitFor();
  // The contract sends anything above the price to the zero address, so the
  // site must attach exactly the price.
  const buy = (await rpc('eth_getBlockByNumber', ['latest', true])).transactions.at(-1);
  assert.equal(buy.to.toLowerCase(), contract.toLowerCase());
  assert.equal(BigInt(buy.value), 25n * 10n ** 16n, 'buy attaches exactly 0.25 ETH');
  step('buy pays exactly the asking price');

  for (const [button, next] of [['Mark as shipped', 'Shipped'], ['Confirm receipt', 'Received'], ['Purchase', 'Purchased']]) {
    await action.getByRole('button', { name: button, exact: true }).click();
    await page.getByRole('heading', { name: next, level: 1 }).waitFor();
  }
  await action.getByRole('heading', { name: 'Journey complete' }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('#activity-list li a').length === 8);
  assert.equal(await page.locator('.step-done').count(), 8);
  await shot('04-batch-complete');
  step('all eight stages signed, activity lists 8 events');

  // A wallet without roles is told so instead of being offered a failing button.
  await page.goto(`${base}#/workspace`);
  await page.getByLabel('Batch code (UPC)').fill('1002');
  await page.getByLabel('Farm name').fill('Gunung Halu');
  await page.getByLabel('Latitude').fill('-7.02');
  await page.getByLabel('Longitude').fill('107.2');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.waitForURL(/#\/batch\/1002$/);
  await page.evaluate((a) => { window.__wallet.account = a; window.__wallet.handlers.accountsChanged.forEach((fn) => fn([a])); }, STRANGER);
  await action.getByText('This wallet is not a farmer').waitFor();
  assert.equal(await action.getByRole('button').count(), 0, 'no sign button without the role');
  step('role gate shown to a wallet without the role');

  // The owner grants that wallet the farmer role; it can then sign.
  await page.evaluate((a) => { window.__wallet.account = a; window.__wallet.handlers.accountsChanged.forEach((fn) => fn([a])); }, OWNER);
  await page.goto(`${base}#/workspace`);
  await page.getByLabel('Wallet address').fill('0x1234');
  await page.getByRole('button', { name: 'Grant role' }).click();
  await page.getByText('not a valid Ethereum address').waitFor();
  await page.getByLabel('Wallet address').fill(STRANGER);
  await page.getByRole('button', { name: 'Grant role' }).click();
  await page.getByText('Role granted.').waitFor();
  await page.getByLabel('Wallet address').fill(STRANGER);
  await page.getByRole('button', { name: 'Grant role' }).click();
  await page.getByText('already a farmer').waitFor();
  await page.evaluate((a) => { window.__wallet.account = a; window.__wallet.handlers.accountsChanged.forEach((fn) => fn([a])); }, STRANGER);
  await page.goto(`${base}#/batch/1002`);
  await action.getByRole('button', { name: 'Mark as processed' }).click();
  await page.getByRole('heading', { name: 'Processed', level: 1 }).waitFor();
  step('granting a role lets the new wallet sign');

  // Home lists both batches with live stats.
  await page.goto(base);
  await page.locator('.batch-card').nth(1).waitFor();
  assert.deepEqual(await page.locator('#stats dd').allTextContents(), ['2', '10', '1']);
  assert.equal(await page.evaluate(() => window.__xss), undefined, 'cards must not run chain text as HTML');
  await shot('05-home');
  step('home lists batches and counts');

  // Small screen and dark scheme, for the screenshots.
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('06-home-mobile');
  await page.goto(`${base}#/batch/1001`);
  await action.getByRole('heading', { name: 'Journey complete' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  await shot('07-batch-mobile');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot('08-batch-dark');
  step('phone layout has no sideways scroll');

  assert.deepEqual(problems, [], 'no console or page errors');
  console.log('PASS');
} catch (error) {
  await shot('zz-failure');
  console.error(problems.join('\n'));
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}

async function rpc(method, params) {
  const res = await fetch(ANVIL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await res.json()).result;
}
