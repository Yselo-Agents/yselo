(() => {
  const cfg = window.YSELO || {};
  if (!cfg.bounties || !document.querySelector('[data-fund], [data-claim]')) return;

  const CHAIN_HEX = '0x' + Number(cfg.chainId).toString(16);
  const SEL = {
    fund: '9963ae8c', claim: '268b15ed', approve: '095ea7b3', allowance: 'dd62ed3e',
    balanceOf: '70a08231', stakeFor: '4bf69206',
  };
  const h = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const PR_RE = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

  // ABI
  const word = (n) => BigInt(n).toString(16).padStart(64, '0');
  const addr = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const str = (s) => {
    const hex = [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return word(hex.length / 2) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
  };
  const enc = {
    fund: (target, secs) => '0x' + SEL.fund + word(64) + word(secs) + str(target),
    claim: (id, pr) => '0x' + SEL.claim + word(id) + word(64) + str(pr),
    approve: (spender, amt) => '0x' + SEL.approve + addr(spender) + word(amt),
    allowance: (owner, spender) => '0x' + SEL.allowance + addr(owner) + addr(spender),
    balanceOf: (a) => '0x' + SEL.balanceOf + addr(a),
    stakeFor: (a) => '0x' + SEL.stakeFor + addr(a),
  };
  const parseEth = (v) => {
    const m = /^(\d+)(?:\.(\d{0,18}))?$/.exec(String(v).trim());
    if (!m) return null;
    return BigInt(m[1]) * 10n ** 18n + BigInt((m[2] || '').padEnd(18, '0'));
  };
  const fmt = (wei, dp = 4) => {
    const s = wei.toString().padStart(19, '0');
    const int = s.slice(0, -18).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const frac = s.slice(-18, -18 + dp).replace(/0+$/, '');
    return frac ? `${int}.${frac}` : int;
  };

  // Wallet
  const eth = () => window.ethereum;
  const rpc = (method, params = []) => eth().request({ method, params });
  let account = null;

  async function connect() {
    if (!eth()) throw new Error('No browser wallet found. Install MetaMask, Rabby or another EVM wallet.');
    [account] = await rpc('eth_requestAccounts');
    if ((await rpc('eth_chainId')).toLowerCase() !== CHAIN_HEX) {
      try {
        await rpc('wallet_switchEthereumChain', [{ chainId: CHAIN_HEX }]);
      } catch (e) {
        if (e.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e;
        await rpc('wallet_addEthereumChain', [{
          chainId: CHAIN_HEX, chainName: cfg.chainName,
          nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
          rpcUrls: [cfg.rpc], blockExplorerUrls: [cfg.explorer],
        }]);
      }
    }
    return account;
  }
  const read = async (to, data) => BigInt(await rpc('eth_call', [{ to, data }, 'latest']));
  async function send(tx, note) {
    status(`${note}: confirm in your wallet`);
    const hash = await rpc('eth_sendTransaction', [{ from: account, ...tx }]);
    status(`${note}: waiting for the block`, hash);
    for (let i = 0; i < 120; i++) {
      const r = await rpc('eth_getTransactionReceipt', [hash]);
      if (r) {
        if (r.status !== '0x1') throw Object.assign(new Error(`${note} reverted`), { hash });
        return hash;
      }
      await new Promise((res) => setTimeout(res, 1000));
    }
    throw Object.assign(new Error(`${note} is still pending`), { hash });
  }
  const errText = (e) => {
    if (e?.code === 4001) return 'Rejected in the wallet.';
    const m = String(e?.data?.message || e?.message || e).match(/reverted(?: with reason string)?:?\s*['"]?([^'"\n]+)/i);
    return m ? `Reverted: ${m[1]}` : String(e?.message || e).split('\n')[0];
  };

  // Dialog
  const dlg = document.createElement('dialog');
  dlg.className = 'wallet-dialog';
  document.body.appendChild(dlg);
  const txLink = (h) => `<a href="${cfg.explorer}/tx/${h}" rel="noopener">${h.slice(0, 10)}…${h.slice(-6)}</a>`;
  function status(text, hash, kind = '') {
    const el = dlg.querySelector('.wd-status');
    if (!el) return;
    el.className = `wd-status ${kind}`;
    el.innerHTML = `${text}${hash ? ` · ${txLink(hash)}` : ''}`;
  }
  function open(html) {
    dlg.innerHTML = `<form method="dialog" class="wd-close"><button aria-label="Close">Close</button></form>${html}<p class="wd-status" role="status"></p>`;
    dlg.showModal();
    return dlg;
  }
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  const busy = (btn, on) => { btn.disabled = on; };
  const done = (hash, text) => {
    status(`${text} · ${txLink(hash)}. The board updates within a minute.`, null, 'ok');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn btn-line btn-sm'; b.textContent = 'Reload';
    b.onclick = () => location.reload();
    dlg.querySelector('.wd-status').after(b);
  };

  // Fund
  document.querySelectorAll('[data-fund]').forEach((btn) => btn.addEventListener('click', () => {
    const target = btn.dataset.fund;
    open(`
<h2>Fund a fix</h2>
<p class="wd-target"><b>${h(btn.dataset.pkg)}</b> · ${h(btn.dataset.rule)}</p>
<p class="wd-note">The ETH is held by YseloBounties. A merged pull request that removes this finding pays it out, minus 5%. If nothing is merged by the deadline, you call refund and get it all back.</p>
<form class="wd-form" novalidate>
  <label>Amount, ETH<input name="amount" inputmode="decimal" value="0.01" autocomplete="off"></label>
  <label>Open for<select name="days"><option value="30">30 days</option><option value="90" selected>90 days</option><option value="180">180 days</option></select></label>
  <button class="btn" type="submit">Fund with wallet</button>
</form>
<p class="wd-meta mono">target ${h(target)}</p>`);
    const form = dlg.querySelector('.wd-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const value = parseEth(form.amount.value);
      if (value === null || value < 10n ** 15n) return status('Minimum is 0.001 ETH.', null, 'err');
      const submit = form.querySelector('button');
      busy(submit, true);
      try {
        await connect();
        const hash = await send({ to: cfg.bounties, value: '0x' + value.toString(16), data: enc.fund(target, Number(form.days.value) * 86400) }, 'Funding');
        done(hash, `Funded ${fmt(value)} ETH`);
      } catch (err) {
        status(errText(err), err.hash, 'err');
      } finally { busy(submit, false); }
    });
  }));

  // Claim
  document.querySelectorAll('[data-claim]').forEach((btn) => btn.addEventListener('click', () => {
    const id = BigInt(btn.dataset.claim);
    open(`
<h2>Claim bounty #${id}</h2>
<p class="wd-target">${h(btn.dataset.label)}</p>
<p class="wd-note">Link the pull request that fixes the finding. Claiming stakes $${cfg.ticker} until the attester reads the verdict on GitHub: merged pays the bounty and returns the stake, rejected returns the stake, spam burns it.</p>
<form class="wd-form" novalidate>
  <label class="wide">Pull request<input name="pr" placeholder="https://github.com/owner/repo/pull/123" autocomplete="off"></label>
  <button class="btn" type="submit">Connect and claim</button>
</form>
<p class="wd-meta" data-stake></p>`);
    const form = dlg.querySelector('.wd-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pr = form.pr.value.trim();
      if (!PR_RE.test(pr)) return status('Use a GitHub pull request URL: https://github.com/owner/repo/pull/123', null, 'err');
      const submit = form.querySelector('button');
      busy(submit, true);
      try {
        await connect();
        status('Reading your stake');
        const [stake, bal, allowance] = await Promise.all([
          read(cfg.bounties, enc.stakeFor(account)),
          read(cfg.ca, enc.balanceOf(account)),
          read(cfg.ca, enc.allowance(account, cfg.bounties)),
        ]);
        dlg.querySelector('[data-stake]').textContent = `Stake ${fmt(stake, 0)} $${cfg.ticker} · you hold ${fmt(bal, 0)}`;
        if (bal < stake) {
          status(`The claim stakes ${fmt(stake, 0)} $${cfg.ticker}. This wallet holds ${fmt(bal, 0)}. <a href="${cfg.pons}" rel="noopener">$${cfg.ticker} on Pons</a>`, null, 'err');
          return;
        }
        if (allowance < stake) await send({ to: cfg.ca, data: enc.approve(cfg.bounties, stake) }, `Approving ${fmt(stake, 0)} $${cfg.ticker}`);
        const hash = await send({ to: cfg.bounties, data: enc.claim(id, pr) }, 'Claiming');
        done(hash, `Claimed bounty #${id}`);
      } catch (err) {
        status(errText(err), err.hash, 'err');
      } finally { busy(submit, false); }
    });
  }));
})();
