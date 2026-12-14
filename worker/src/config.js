// Launch fills `ca`; links stay null until the target exists (no dead links on the site).
export const CONFIG = {
  name: 'Yselo',
  ticker: 'YSELO',
  ca: '{CA}',
  chainId: 4663,
  chainName: 'Robinhood Chain',
  explorer: 'https://robinhoodchain.blockscout.com',
  pons: 'https://ponsfamily.com/launchpad/{CA}',
  links: {
    x: 'https://x.com/yselorobin',
    github: 'https://github.com/Yselo-Agents/yselo',
    npm: 'https://www.npmjs.com/package/yselo-cli',
  },
  // name -> address; token page sections render only for configured contracts
  contracts: {
    YseloBounties: '0x6020bd1e43cd7905e8663700c75769c9bb030cd1',
    YseloFeeBurner: '0x9cd1c87a1a8402fc7a470122e60f5ca9ab9eff8e',
  },
};

export const isLaunched = () => /^0x[0-9a-fA-F]{40}$/.test(CONFIG.ca);
