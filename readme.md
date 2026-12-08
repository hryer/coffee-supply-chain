# Coffee supply chain

A coffee batch tracked from harvest to cup on Ethereum. Four roles (farmer,
distributor, retailer, consumer) each sign their steps on the `SupplyChain`
contract; anyone can trace a batch by its UPC.

**Live demo:** https://madlabs.tech/demo/coffee-supply-chain/ (Sepolia testnet)

## Website (`website/`)

Plain HTML, CSS and JS, no build step. Reads go to a public Sepolia RPC, writes
go through the visitor's wallet (EIP-6963 discovery, MetaMask and friends).

```
cd website
npm start            # serves http://localhost:8080
```

- `js/config.js`: chain, RPC, contract address and deploy block. The only file to
  edit after redeploying the contract.
- `js/chain.js`: all blockchain access. `js/app.js`: pages and interactions.
- `vendor/`: ethers v6, self-hosted. `assets/`: logo, illustrations, font.
- `tests/e2e.mjs`: walks a batch through all eight stages in a real browser
  against a local chain and exercises every contract function. Needs
  [Foundry](https://getfoundry.sh):

```
anvil --port 8546 &
cd website && npm install && npx playwright install chromium && npm test
```

The site ("Coffee Tracer") covers every function of the contract: the eight
stage steps, the product photo link, the role checks, grants and renounces, and
the owner-only `kill()`.

CI and deploy (`.github/workflows/website-image.yml`): every pull request and
every push to `main` that touches the site or the contracts runs the e2e test.
On `main`, a green test builds `ghcr.io/hryer/coffee-supply-chain-web`;
the VPS polls for the new image and rolls it out (`hryer/vps-infra`, project
`coffee-supply-chain`).

## Contract on Sepolia

| | |
|---|---|
| SupplyChain | [0x21A12617bE4e039c03f54397A9Af26021bF8BD12](https://sepolia.etherscan.io/address/0x21A12617bE4e039c03f54397A9Af26021bF8BD12) |
| Deploy tx | [0xf044f9d8…823df5](https://sepolia.etherscan.io/tx/0xf044f9d8c33ef9fde0b6d92ed5720dd478f810df9c7fd9ed6c00ae870a823df5) (block 12296937) |
| Compiler | solc 0.8.4, optimizer 200 runs |

`SupplyChain` inherits the four role contracts, so it is the only deployment the
site needs. Batches 1001 to 1004 are seeded at different stages. Roles are
handed out by existing holders (Roles & access page, "Grant a role").

Redeploy with Foundry (no Truffle needed):

```
forge create contracts/coffeebase/SupplyChain.sol:SupplyChain --contracts contracts \
  --use 0.8.4 --optimize --optimizer-runs 200 --rpc-url <sepolia rpc> --private-key <key> --broadcast
```

Known contract behaviour the site works around:

- `buyItem` sends anything paid above the price to the zero address (the refund
  targets `consumerID`, which is unset at that stage). The site always pays the
  exact price.
- `harvestItem` has no access check and overwrites an existing UPC. The site
  only offers it to farmers and refuses a UPC that is already in use.
- `productImage` is stored by `addProductImage` but no getter returns it. The
  site reads the link back from the transaction that set it (found through the
  `SavedImage` event) and only shows `https://` and `ipfs://` links.
- `kill()` calls `selfdestruct`, which since the Cancun upgrade only sends the
  contract's ETH to the owner; the contract and its batches stay.

The Rinkeby deployment listed further down is historical: Rinkeby was shut down
in 2023. Every Sepolia transaction (deploy, role grants, seeded batches) is
listed below it.

# Project details [UML based]

## Activity Diagram
![](/designArchitecture/activity_diagram.png)

## Data Modeling
![](/designArchitecture/data_modeling.png)

## Sequence Diagram
![](/designArchitecture/sequence_diagram.png)

## State Diagram
![](/designArchitecture/state_diagram.png)

# Libraries & Depdencies
## *Depedencies*
- truffle@5.4.1
- Solidity compiler version '0.8.2'
- Solidity version >=0.6.8

## *Libraries*
- @truffle/hdwallet-provider: "^1.4.3" <br>
libraries for connecting to rinkeby & infura

- "dotenv": "^10.0.0" <br>
libraries for the env

- "truffle-assertions": "^0.9.2" <br>
libraries testing smart contract with latest best practices
# *Prerequisites & Steps*

## *ask to the repository owner or use your env to try*
- change `.env.example` into `.env` and fill it with your environments
## *Launch Ganache Local or you can use Ganache GUI*
```
ganache-cli -m "spirit supply whale amount human item harsh scare congress discover talent hamster"
```

## *check your ganache port*
```
put your ganache port into .env
```
## *Delete build folder if any*
```
rm -rf build
```

## *Compile your smart contract*
```

truffle compile
```
## *Migrate Contract* 
```
truffle migrate --reset
```
## *Migrate Contract into Rinkeby* 
```
truffle migrate --network rinkeby
```

## *Testing truffle code*
```
truffle test
```
![](/screenshoot/test.png)

## *
## Contract Creations ( Rinkeby )
* FarmerRole
    * TX : [0x1b2395624acac62a5dad5a16cab15b326be8d3c60aaf9d17f379f0197a1b2ae1](https://rinkeby.etherscan.io/tx/0x1b2395624acac62a5dad5a16cab15b326be8d3c60aaf9d17f379f0197a1b2ae1)
    * Contract Address : [0x24D79082085Ae98B131D0c6B8D1C8E5cC71DD3aF](https://rinkeby.etherscan.io/address/0x24D79082085Ae98B131D0c6B8D1C8E5cC71DD3aF)

* DistributorRole
    * TX : [0x1cdfd110a64021c0d7f327d90c3907a88f330b9ffa732d702939c830eb3a3ab5](https://rinkeby.etherscan.io/tx/0x1cdfd110a64021c0d7f327d90c3907a88f330b9ffa732d702939c830eb3a3ab5)
    * Contract Address : [0x5A3C37D1372a9E0fB140E1D2DfDD933b31f05CBf](https://rinkeby.etherscan.io/address/0x5A3C37D1372a9E0fB140E1D2DfDD933b31f05CBf)

* RetailerRole
    * TX : [0xef72d7803351bc57ed13e243e22ec98dd31d44447fcb9144796f24dcc58235f8](https://rinkeby.etherscan.io/tx/0xef72d7803351bc57ed13e243e22ec98dd31d44447fcb9144796f24dcc58235f8)
    * Contract Address : [0x4A1b1bF10d8DDb25414a2C4c09a378DE54d557e9](https://rinkeby.etherscan.io/address/0x4A1b1bF10d8DDb25414a2C4c09a378DE54d557e9)

* ConsumerRole
    * TX : [0x9f139ef746b12953d24aacfcac44355d6ddf0759cf948caff17b51a230c5e9bf](https://rinkeby.etherscan.io/tx/0x9f139ef746b12953d24aacfcac44355d6ddf0759cf948caff17b51a230c5e9bf)
    * Contract Address : [0x0312Bae303B4608A52420C154389fBfEccddB1C7](https://rinkeby.etherscan.io/address/0x0312Bae303B4608A52420C154389fBfEccddB1C7)

* SupplyChain
    * TX : [0xce79a2fc5db0dfdb030ea9d0fcf1b8a083bd2cc23955f0199fe5b0e2a1788f57](https://rinkeby.etherscan.io/tx/0xce79a2fc5db0dfdb030ea9d0fcf1b8a083bd2cc23955f0199fe5b0e2a1788f57)
    * Contract Address : [0x18489712ae1797F76Da2d1723CB9a540265eA444](https://rinkeby.etherscan.io/address/0x18489712ae1797F76Da2d1723CB9a540265eA444)

* Ownable
    * TX : [0xa4a69288b6011e984dd763530346384d750ddd73151636f98802e4e3f78a9425](https://rinkeby.etherscan.io/tx/0xa4a69288b6011e984dd763530346384d750ddd73151636f98802e4e3f78a9425)
    * Contract Address : [0x385C5910e38D5638E9eaAfF938E7E8FE231D0462](https://rinkeby.etherscan.io/address/0x385C5910e38D5638E9eaAfF938E7E8FE231D0462)

## Contract Creations ( Sepolia )

Rinkeby was shut down in 2023, so the live demo runs on Sepolia. `SupplyChain`
inherits `FarmerRole`, `DistributorRole`, `RetailerRole` and `ConsumerRole`, and
ownership is built in, so one deployment replaces the six above.

* SupplyChain
    * TX : [0xf044f9d8c33ef9fde0b6d92ed5720dd478f810df9c7fd9ed6c00ae870a823df5](https://sepolia.etherscan.io/tx/0xf044f9d8c33ef9fde0b6d92ed5720dd478f810df9c7fd9ed6c00ae870a823df5)
    * Contract Address : [0x21A12617bE4e039c03f54397A9Af26021bF8BD12](https://sepolia.etherscan.io/address/0x21A12617bE4e039c03f54397A9Af26021bF8BD12)
    * Block : 12296937
    * Deployer / owner : [0x038E7a00815FF49Aa2790a3eAEe20bFC0e36fa4C](https://sepolia.etherscan.io/address/0x038E7a00815FF49Aa2790a3eAEe20bFC0e36fa4C)
    * Compiler : solc 0.8.4, optimizer on, 200 runs (deployed with Foundry `forge create`)
    * Website : https://madlabs.tech/demo/coffee-supply-chain/

### Role grants ( Sepolia )

The deployer receives all four roles in the deploy transaction. The others were granted afterwards:

* Distributor → seeded Distributor wallet [0x277B8418b3249Ab7294389F7d7614538E631512c](https://sepolia.etherscan.io/address/0x277B8418b3249Ab7294389F7d7614538E631512c)
    * TX : [0x130c7162015e3a54a84633a90f2c3b20e58e5c087d66495d9f58be1d93abcfcc](https://sepolia.etherscan.io/tx/0x130c7162015e3a54a84633a90f2c3b20e58e5c087d66495d9f58be1d93abcfcc)
* Retailer → seeded Retailer wallet [0xdC41f4214344d4086B7c0d82def2dC22cFb6C4ff](https://sepolia.etherscan.io/address/0xdC41f4214344d4086B7c0d82def2dC22cFb6C4ff)
    * TX : [0x4d5537865298811fa9f8dc22a5442b6c1f93fd9ff721822662b9df85f07e36ae](https://sepolia.etherscan.io/tx/0x4d5537865298811fa9f8dc22a5442b6c1f93fd9ff721822662b9df85f07e36ae)
* Consumer → seeded Consumer wallet [0x54d7d44405E80c7CcE50A958276273c4b6491992](https://sepolia.etherscan.io/address/0x54d7d44405E80c7CcE50A958276273c4b6491992)
    * TX : [0xa64b446f53fa7dcfd1b83340d47006e757f3fe4c5ce88a3ed1abf9bc73a525b7](https://sepolia.etherscan.io/tx/0xa64b446f53fa7dcfd1b83340d47006e757f3fe4c5ce88a3ed1abf9bc73a525b7)
* Farmer → demo wallet [0xCc389A3221654250b1Db5b387740322CF7D8da0d](https://sepolia.etherscan.io/address/0xCc389A3221654250b1Db5b387740322CF7D8da0d)
    * TX : [0xb28739b00509d28b38bf308363ce6b8f0d64359b263cb1d8270b154c918d8d63](https://sepolia.etherscan.io/tx/0xb28739b00509d28b38bf308363ce6b8f0d64359b263cb1d8270b154c918d8d63)
* Distributor → demo wallet [0xCc389A3221654250b1Db5b387740322CF7D8da0d](https://sepolia.etherscan.io/address/0xCc389A3221654250b1Db5b387740322CF7D8da0d)
    * TX : [0xbf66d15a2828b5b9b581f027b350b96856dec6b1d606652ca8fe3a900fa176c6](https://sepolia.etherscan.io/tx/0xbf66d15a2828b5b9b581f027b350b96856dec6b1d606652ca8fe3a900fa176c6)
* Retailer → demo wallet [0xCc389A3221654250b1Db5b387740322CF7D8da0d](https://sepolia.etherscan.io/address/0xCc389A3221654250b1Db5b387740322CF7D8da0d)
    * TX : [0xfa3d6dea092475199e2a5da3de7dfa50cfaac68069e0383965e6a8a1a67c047d](https://sepolia.etherscan.io/tx/0xfa3d6dea092475199e2a5da3de7dfa50cfaac68069e0383965e6a8a1a67c047d)
* Consumer → demo wallet [0xCc389A3221654250b1Db5b387740322CF7D8da0d](https://sepolia.etherscan.io/address/0xCc389A3221654250b1Db5b387740322CF7D8da0d)
    * TX : [0x814ead962e20eb192f7caf7526816ff6c02291a7d9d8b095e13cab1ed0786452](https://sepolia.etherscan.io/tx/0x814ead962e20eb192f7caf7526816ff6c02291a7d9d8b095e13cab1ed0786452)

### Seeded batches ( Sepolia )

Four batches, left at different stages so every page of the site has data.

* Batch 1001, now Purchased (journey complete)
    * Harvested : [0xc41438e4d8235e1db496f186cec9cfd133c2db1a88ff6c5135a620eea722c3a6](https://sepolia.etherscan.io/tx/0xc41438e4d8235e1db496f186cec9cfd133c2db1a88ff6c5135a620eea722c3a6)
    * Processed : [0x888ae3707f18794f75f31463891154038ac39a367a78916277a8a70fd3999ab5](https://sepolia.etherscan.io/tx/0x888ae3707f18794f75f31463891154038ac39a367a78916277a8a70fd3999ab5)
    * Packed : [0xcf40e1ee58e45c63895191dc69aad2d23a8340cd49b91fd979d27f830365e255](https://sepolia.etherscan.io/tx/0xcf40e1ee58e45c63895191dc69aad2d23a8340cd49b91fd979d27f830365e255)
    * For sale : [0x10567ba9f27794a15eb18f1a2970e9b38261e98b7c887ea362c3458ef6bb2d55](https://sepolia.etherscan.io/tx/0x10567ba9f27794a15eb18f1a2970e9b38261e98b7c887ea362c3458ef6bb2d55)
    * Sold : [0x3a3f18310c0d89122506b5d99c2a79a49c941f5a642078dc4c940dd5ecb36278](https://sepolia.etherscan.io/tx/0x3a3f18310c0d89122506b5d99c2a79a49c941f5a642078dc4c940dd5ecb36278)
    * Shipped : [0x254017b4e74756558c9ccbfd927e824a758252be65b3f1b5fad01cc972649fa9](https://sepolia.etherscan.io/tx/0x254017b4e74756558c9ccbfd927e824a758252be65b3f1b5fad01cc972649fa9)
    * Received : [0x6629c26c70507ae54140d7be791341d04cc4a0d1303b7fd09ae10a31592635b4](https://sepolia.etherscan.io/tx/0x6629c26c70507ae54140d7be791341d04cc4a0d1303b7fd09ae10a31592635b4)
    * Purchased : [0x595e33b0f1556bf0abf08c94c3f46bd7451b2eac8f69965516525d178b9bac95](https://sepolia.etherscan.io/tx/0x595e33b0f1556bf0abf08c94c3f46bd7451b2eac8f69965516525d178b9bac95)

* Batch 1002, now Shipped
    * Harvested : [0x151072c0af971dc429c3dd856668ffcd15ac1f6cbe08b627afdc6bf4994d7317](https://sepolia.etherscan.io/tx/0x151072c0af971dc429c3dd856668ffcd15ac1f6cbe08b627afdc6bf4994d7317)
    * Processed : [0x03cea7d2f04089ab0ecf3d39b552f99f5db5ff18ef2eee9a866205574793cb9f](https://sepolia.etherscan.io/tx/0x03cea7d2f04089ab0ecf3d39b552f99f5db5ff18ef2eee9a866205574793cb9f)
    * Packed : [0xae9d3014a271cc755a1bd3c80dd488d511fbc419f40ed80cc0b844c944d6f5be](https://sepolia.etherscan.io/tx/0xae9d3014a271cc755a1bd3c80dd488d511fbc419f40ed80cc0b844c944d6f5be)
    * For sale : [0x72edb7fd3e39990dcd7e85791ce34c6322d3d5e6656e6221e49d82c14d9a8b50](https://sepolia.etherscan.io/tx/0x72edb7fd3e39990dcd7e85791ce34c6322d3d5e6656e6221e49d82c14d9a8b50)
    * Sold : [0x5c93dd7b25654648faa4c921886de17c9d3fdb753d1b61ebe4bb9cbd4b42c2be](https://sepolia.etherscan.io/tx/0x5c93dd7b25654648faa4c921886de17c9d3fdb753d1b61ebe4bb9cbd4b42c2be)
    * Shipped : [0xcbb9c4e60649e2b93813eb05a9eeb050ac7a8ff5b531306147126c7ade79cfe7](https://sepolia.etherscan.io/tx/0xcbb9c4e60649e2b93813eb05a9eeb050ac7a8ff5b531306147126c7ade79cfe7)

* Batch 1003, now For sale
    * Harvested : [0x9a985c7f420d5c245ca3c3afb2d21d12e6e3c9c948b11fe6cc85443621d69f8d](https://sepolia.etherscan.io/tx/0x9a985c7f420d5c245ca3c3afb2d21d12e6e3c9c948b11fe6cc85443621d69f8d)
    * Processed : [0x6965941df71dc218cc060e89e01c3afc7989aad6a659f38131c1bd6ac0021afe](https://sepolia.etherscan.io/tx/0x6965941df71dc218cc060e89e01c3afc7989aad6a659f38131c1bd6ac0021afe)
    * Packed : [0x0ab6fb309337f48da5e0d21d6cb775b34d6b96bdd36b3f22c6a472d713c79c4d](https://sepolia.etherscan.io/tx/0x0ab6fb309337f48da5e0d21d6cb775b34d6b96bdd36b3f22c6a472d713c79c4d)
    * For sale : [0x457a4deeeabacee78228fb6a618dc658c3c31d55c54ec4596281db1ec320a400](https://sepolia.etherscan.io/tx/0x457a4deeeabacee78228fb6a618dc658c3c31d55c54ec4596281db1ec320a400)

* Batch 1004, now Harvested
    * Harvested : [0xb9e23f06b6436cafbe0984aa54ac33eaa98f6f5a6bdb721c307c1e4623e432d8](https://sepolia.etherscan.io/tx/0xb9e23f06b6436cafbe0984aa54ac33eaa98f6f5a6bdb721c307c1e4623e432d8)
