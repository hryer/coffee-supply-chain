// End-to-end check of the site against a local chain: walks one batch through
// all eight stages in a real browser and exercises every contract function the
// site exposes, with a stand-in wallet backed by anvil.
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
  '--out', path.join(process.env.TMPDIR ?? '/tmp', 'coffeetracer-out'), '--cache-path', path.join(process.env.TMPDIR ?? '/tmp', 'coffeetracer-cache'),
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

const stageIs = (name) => page.locator('.page-head .pill', { hasText: name }).waitFor();
const useAccount = (a) => page.evaluate((account) => {
  window.__wallet.account = account;
  window.__wallet.handlers.accountsChanged.forEach((fn) => fn([account]));
}, a);
const kpis = () => page.locator('#kpis dd').allTextContents();

try {
  // Overview and batches on an empty contract.
  await page.goto(base);
  await page.waitForFunction(() => document.querySelector('#kpis dd')?.textContent === '0');
  await page.goto(`${base}#/batches`);
  await page.getByRole('heading', { name: 'No batches yet' }).waitFor();
  await shot('01-batches-empty');
  step('empty contract shows empty states');

  // Top-bar lookup.
  const lookup = page.getByLabel('Find a batch by its code');
  await lookup.fill('abc');
  await lookup.press('Enter');
  await page.getByText('digits only').waitFor();
  await lookup.fill('4242');
  await lookup.press('Enter');
  await page.getByRole('heading', { name: 'No batch with code 4242' }).waitFor();
  step('lookup validates input and reports an unknown code');

  // New batch: connect -> wrong network -> switch -> form.
  await page.goto(`${base}#/new`);
  await page.locator('main').getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Browser wallet/ }).click();
  await page.locator('main').getByRole('button', { name: 'Switch to Sepolia' }).click();
  await page.getByRole('button', { name: 'Harvest batch' }).waitFor();
  step('connect, switch network, farmer form shown');

  // Harvest, with hostile text to prove chain data is escaped.
  await page.waitForFunction(() => document.getElementById('h-upc').value === '1001'); // first suggested code
  assert.equal(await page.getByLabel('Farmer wallet').inputValue(), OWNER, 'payout defaults to the connected wallet');
  await page.getByLabel('Farm name').fill('<img src=x onerror="window.__xss=1">Puntang');
  await page.getByLabel('About the farm').fill('West Java, 1400 masl');
  await page.getByLabel('Latitude').fill('200');
  await page.getByLabel('Longitude').fill('107.6');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.getByText('Latitude must be a number between -90 and 90.').waitFor();
  await page.getByLabel('Latitude').fill('-7.11');
  await page.getByLabel('Tasting notes').fill('Brown sugar, orange peel');
  await page.getByLabel('Farmer wallet').fill('0x12');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.getByText('The farmer wallet is not a valid Ethereum address.').waitFor();
  await page.getByLabel('Farmer wallet').fill(OWNER);
  await shot('02-new-batch');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.waitForURL(/#\/batch\/1001$/);
  await stageIs('Harvested');
  assert.equal(await page.evaluate(() => window.__xss), undefined, 'farm name must not run as HTML');
  await page.getByText('<img src=x onerror="window.__xss=1">Puntang').waitFor();
  step('harvest validates, creates the batch, escapes chain text');

  // Re-using a code is refused before any transaction.
  await page.goto(`${base}#/new`);
  await page.getByLabel('Batch code (UPC)').fill('1001');
  await page.getByLabel('Farm name').fill('Dup');
  await page.getByLabel('Latitude').fill('1');
  await page.getByLabel('Longitude').fill('1');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.getByText('Batch code 1001 is already in use').waitFor();
  step('an existing batch code cannot be overwritten');

  // Photo links: only https and ipfs are accepted, and ipfs goes through a gateway.
  const links = await page.evaluate(async () => {
    const { toImageUrl } = await import('./js/chain.js');
    return ['ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', 'https://example.org/a.png', 'http://example.org/a.png', 'javascript:alert(1)', 'data:image/svg+xml,<svg onload=alert(1)>', '']
      .map(toImageUrl);
  });
  assert.deepEqual(links, ['https://ipfs.io/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', 'https://example.org/a.png', null, null, null, null]);

  // Walk the batch through the remaining seven stages, attaching a photo on the way.
  await page.goto(`${base}#/batch/1001`);
  const action = page.locator('#action');
  for (const [button, next] of [['Mark as processed', 'Processed'], ['Mark as packed', 'Packed']]) {
    await action.getByRole('button', { name: button }).click();
    await stageIs(next);
  }
  await page.getByLabel('Photo link').fill('javascript:alert(1)');
  await page.getByRole('button', { name: 'Attach photo' }).click();
  await page.getByText('Enter a link that starts with ipfs:// or https://.').waitFor();
  await page.getByLabel('Photo link').fill('https://photos.invalid/puntang.jpg');
  await page.getByRole('button', { name: 'Attach photo' }).click();
  await page.locator('#activity-list').getByText('Photo attached').waitFor();
  await page.getByText('Photo link did not load').waitFor(); // read back from chain, host does not exist
  step('farmer attaches a photo link; unsafe links refused');

  await action.getByRole('button', { name: 'Put up for sale' }).click();
  await action.getByText('Enter a price above zero').waitFor();
  await action.getByLabel('Asking price').fill('0.25');
  await action.getByRole('button', { name: 'Put up for sale' }).click();
  await stageIs('For sale');
  await shot('03-batch-for-sale');

  await action.getByRole('button', { name: 'Buy for 0.25 ETH' }).click();
  await stageIs('Sold');
  // The contract sends anything above the price to the zero address, so the
  // site must attach exactly the price.
  const buy = (await rpc('eth_getBlockByNumber', ['latest', true])).transactions.at(-1);
  assert.equal(buy.to.toLowerCase(), contract.toLowerCase());
  assert.equal(BigInt(buy.value), 25n * 10n ** 16n, 'buy attaches exactly 0.25 ETH');
  step('buy pays exactly the asking price');

  for (const [button, next] of [['Mark as shipped', 'Shipped'], ['Confirm receipt', 'Received'], ['Purchase', 'Purchased']]) {
    await action.getByRole('button', { name: button, exact: true }).click();
    await stageIs(next);
  }
  await action.getByRole('heading', { name: 'Journey complete' }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('#activity-list li a').length === 9); // 8 stages + photo
  assert.equal(await page.locator('.step-done').count(), 8);
  await shot('04-batch-complete');
  step('all eight stages signed, activity lists them');

  // A wallet without roles is told so instead of being offered a failing button.
  await page.goto(`${base}#/new`);
  await page.getByLabel('Batch code (UPC)').fill('1002');
  await page.getByLabel('Farm name').fill('Gunung Halu');
  await page.getByLabel('Latitude').fill('-7.02');
  await page.getByLabel('Longitude').fill('107.2');
  await page.getByRole('button', { name: 'Harvest batch' }).click();
  await page.waitForURL(/#\/batch\/1002$/);
  await stageIs('Harvested');
  await useAccount(STRANGER);
  await action.getByText('This wallet is not a farmer').waitFor();
  assert.equal(await action.getByRole('button').count(), 0, 'no sign button without the role');
  assert.equal(await page.getByLabel('Photo link').count(), 0, 'no photo form without the farmer role');
  await page.goto(`${base}#/new`);
  await page.getByText('Only farmers start a batch').waitFor();
  await page.goto(`${base}#/access`);
  await page.locator('.role-card').nth(3).waitFor();
  assert.equal(await page.locator('.role-card.held').count(), 0);
  assert.equal(await page.getByText('Contract owner').count(), 0, 'kill panel hidden from non-owners');
  step('role gates shown to a wallet without roles');

  // Roles & access as the owner: grant, check, and the wallet can then sign.
  await useAccount(OWNER);
  await page.locator('.role-card.held').nth(3).waitFor();
  await shot('05-access');
  const grant = page.locator('#grant-form');
  await grant.getByLabel('Wallet address').fill('0x1234');
  await grant.getByRole('button', { name: 'Grant role' }).click();
  await page.getByText('not a valid Ethereum address').waitFor();
  await grant.getByLabel('Wallet address').fill(STRANGER);
  await grant.getByRole('button', { name: 'Grant role' }).click();
  await page.getByText('Role granted.').waitFor();
  await grant.getByLabel('Wallet address').fill(STRANGER);
  await grant.getByRole('button', { name: 'Grant role' }).click();
  await page.getByText('already a farmer').waitFor();
  const check = page.locator('#check-form');
  await check.getByLabel('Wallet address').fill(STRANGER);
  await check.getByRole('button', { name: 'Check roles' }).click();
  await check.locator('.check-list li.yes').waitFor();
  assert.deepEqual(await check.locator('.check-list li.yes').allTextContents(), ['Farmer: held']);
  await useAccount(STRANGER);
  await page.goto(`${base}#/batch/1002`);
  await action.getByRole('button', { name: 'Mark as processed' }).click();
  await stageIs('Processed');
  step('grant and check roles; the new farmer can sign');

  // Giving a role up needs a second click, then the role is gone.
  await page.goto(`${base}#/access`);
  await page.locator('.role-card.held').waitFor();
  await page.getByRole('button', { name: 'Give up role' }).click();
  await page.getByRole('button', { name: 'Confirm: give up' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.role-card').length === 4 && !document.querySelector('.role-card.held'));
  assert.equal(await rpc('eth_call', [{ to: contract, data: `0xb9429069${STRANGER.slice(2).toLowerCase().padStart(64, '0')}` }, 'latest']), `0x${'0'.repeat(64)}`, 'isFarmer(stranger) is false on-chain');
  step('renounce removes the role');

  // Overview and the batches table reflect both batches.
  await useAccount(OWNER);
  await page.goto(base); // a full reload: the stand-in wallet starts on the wrong network again
  await page.getByRole('button', { name: 'Switch to Sepolia' }).click();
  await page.waitForFunction(() => document.querySelector('#kpis dd')?.textContent === '2');
  assert.deepEqual(await kpis(), ['2', '1', '1', '10']);
  assert.equal(await page.locator('[data-stage="1"]').textContent(), '1', 'one batch at Processed');
  await page.locator('#queue .queue-list li').waitFor();
  await page.locator('#recent li a.icon-link').nth(7).waitFor();
  assert.equal(await page.evaluate(() => window.__xss), undefined, 'lists must not run chain text as HTML');
  await shot('06-overview');
  await page.goto(`${base}#/batches`);
  await page.locator('.table tbody tr').nth(1).waitFor();
  assert.deepEqual(await page.locator('.tabs .count').allTextContents(), ['2', '1', '1', '1']);
  await shot('07-batches');
  await page.getByRole('link', { name: /Completed/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('.table tbody tr').length === 1);
  await page.locator('.table tbody tr a', { hasText: '1001' }).click();
  await stageIs('Purchased');
  step('overview and batches table show live data');

  // The owner-only kill(): two clicks, and (post-Cancun) the contract stays.
  await page.goto(`${base}#/access`);
  await page.getByRole('button', { name: 'Call kill()' }).click();
  await page.getByRole('button', { name: 'Confirm: call kill()' }).click();
  await page.getByText('kill() was called.').waitFor();
  assert.notEqual(await rpc('eth_getCode', [contract, 'latest']), '0x', 'contract code is still there');
  step('owner can call kill()');

  // Small screen and dark scheme.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [hash, name] of [['#/', '08-overview-mobile'], ['#/batches', '09-batches-mobile'], ['#/batch/1001', '10-batch-mobile'], ['#/access', '11-access-mobile']]) {
    await page.goto(`${base}${hash}`);
    await page.waitForTimeout(700);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll on a phone at ${hash}`);
    await shot(name);
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${base}#/batch/1002`);
  await stageIs('Processed');
  await page.waitForTimeout(300);
  await shot('12-batch-dark');
  step('phone layout has no sideways scroll');

  // The photo host in this test does not exist; that failed image request is expected.
  const unexpected = problems.filter((p) => !/ERR_NAME_NOT_RESOLVED|photos\.invalid/.test(p));
  assert.deepEqual(unexpected, [], 'no console or page errors');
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
