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
    github: null,
    npm: null,
  },
  // name -> address; token page sections render only for configured contracts
  contracts: {},
};

export const isLaunched = () => /^0x[0-9a-fA-F]{40}$/.test(CONFIG.ca);
