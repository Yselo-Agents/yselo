// Links stay null until the target exists (no dead links on the site).
export const CONFIG = {
  name: 'Yselo',
  ticker: 'YSELO',
  ca: '0x230e87c84c674ed36b4974af85d1aad0cf5b4ba9',
  chainId: 4663,
  chainName: 'Robinhood Chain',
  explorer: 'https://robinhoodchain.blockscout.com',
  rpc: 'https://rpc.mainnet.chain.robinhood.com',
  pons: 'https://ponsfamily.com/launchpad/0x230e87c84c674ed36b4974af85d1aad0cf5b4ba9',
  links: {
    x: 'https://x.com/yselorobin',
    github: 'https://github.com/Yselo-Agents/yselo',
    npm: 'https://www.npmjs.com/package/yselo-cli',
  },
  // name -> address; token page sections render only for configured contracts
  contracts: {
    YseloBounties: '0x6020bd1e43cd7905e8663700c75769c9bb030cd1',
  },
};

export const isLaunched = () => /^0x[0-9a-fA-F]{40}$/.test(CONFIG.ca);
