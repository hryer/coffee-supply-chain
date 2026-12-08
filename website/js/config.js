// The one place that says which chain and contract the site talks to.
export const CONFIG = {
  chainId: 11155111,
  chainName: 'Sepolia',
  currency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
  explorer: 'https://sepolia.etherscan.io',
  contract: '0x21A12617bE4e039c03f54397A9Af26021bF8BD12',
  // Event scans start here (the block the contract was created in).
  deployBlock: 12296937,
  // Largest block span asked for in one eth_getLogs call.
  logChunk: 40000,
};
