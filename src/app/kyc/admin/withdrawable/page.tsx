'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ethers } from 'ethers';
import { useConnect } from 'wagmi';
import { injected } from 'wagmi/connectors';
import {
  JSAVIOR_CONTRACT_ADDRESS,
  JSAVIOR_CONTRACT_ABI,
  isP2pEscrowOwner,
} from '@/config/web3Config';
import { useEthersSigner } from '@/hooks/useEthersSigner';
import '../../../p2p/p2p.css';

type IndexedUsersResponse = {
  users?: string[];
  error?: string;
};

type BalanceRow = {
  wallet: string;
  claimable: bigint;
};

const READ_BATCH_SIZE = 8;

function formatTokenAmount(raw: bigint, decimals: number): string {
  const [whole = '0', fraction = ''] = ethers.formatUnits(raw, decimals).split('.');
  const trimmedFraction = fraction.replace(/0+$/, '').slice(0, 6);
  const formattedWhole = BigInt(whole).toLocaleString('en-US');
  return trimmedFraction ? `${formattedWhole}.${trimmedFraction}` : formattedWhole;
}

export default function WithdrawableBalancesPage() {
  const { address, isConnected, signer, chainId } = useEthersSigner();
  const { connect: connectWallet } = useConnect();
  const [rows, setRows] = useState<BalanceRow[]>([]);
  const [decimals, setDecimals] = useState(18);
  const [blockNumber, setBlockNumber] = useState<number | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const isOwner = isP2pEscrowOwner(address);

  const loadBalances = useCallback(async () => {
    if (!isOwner) {
      setError('Connect the configured project owner wallet to view these balances.');
      return;
    }
    if (chainId !== 56) {
      setError('Switch the connected wallet to BSC Mainnet (chain ID 56).');
      return;
    }
    if (!signer?.provider) {
      setError('Wallet provider unavailable. Reconnect the owner wallet and try again.');
      return;
    }

    setLoading(true);
    setError(null);
    setRows([]);
    setBlockNumber(null);
    setProgress({ done: 0, total: 0 });

    try {
      const response = await fetch('/api/stats/users', { cache: 'no-store' });
      const indexedUsers = (await response.json()) as IndexedUsersResponse;
      if (!response.ok) {
        throw new Error(indexedUsers.error || 'Could not load registered wallet addresses.');
      }
      if (!Array.isArray(indexedUsers.users) || indexedUsers.users.length === 0) {
        throw new Error(
          indexedUsers.error ||
            'No registered wallet addresses were returned. Check that the BSCScan API key and user index are available.',
        );
      }

      const wallets = [...new Set(indexedUsers.users.map((wallet) => {
        if (!ethers.isAddress(wallet)) {
          throw new Error('The registered wallet index contains an invalid address.');
        }
        return ethers.getAddress(wallet);
      }))];

      const provider = signer.provider;
      const snapshotBlock = await provider.getBlockNumber();
      const contract = new ethers.Contract(
        JSAVIOR_CONTRACT_ADDRESS,
        JSAVIOR_CONTRACT_ABI,
        provider,
      );
      const tokenDecimals = Number(await contract.decimals.staticCall({ blockTag: snapshotBlock }));
      const loadedRows: BalanceRow[] = [];
      setProgress({ done: 0, total: wallets.length });

      for (let start = 0; start < wallets.length; start += READ_BATCH_SIZE) {
        const batch = wallets.slice(start, start + READ_BATCH_SIZE);
        const results = await Promise.all(
          batch.map(async (wallet) => {
            const dashboard = await contract.dashboardMegaView.staticCall(wallet, {
              blockTag: snapshotBlock,
            });
            if (!Boolean(dashboard.registered)) return null;
            return {
              wallet,
              claimable: BigInt(dashboard.claimable),
            } satisfies BalanceRow;
          }),
        );
        loadedRows.push(...results.filter((row): row is BalanceRow => row !== null));
        setProgress({ done: Math.min(start + batch.length, wallets.length), total: wallets.length });
      }

      loadedRows.sort((left, right) => {
        if (left.claimable === right.claimable) return left.wallet.localeCompare(right.wallet);
        return left.claimable > right.claimable ? -1 : 1;
      });
      setRows(loadedRows);
      setDecimals(tokenDecimals);
      setBlockNumber(snapshotBlock);
    } catch (e) {
      const err = e as { shortMessage?: string; message?: string };
      setError(err.shortMessage || err.message || 'Could not load all registered users’ withdrawable balances.');
    } finally {
      setLoading(false);
    }
  }, [chainId, isOwner, signer]);

  useEffect(() => {
    if (isOwner && signer && chainId === 56) void loadBalances();
  }, [chainId, isOwner, loadBalances, signer]);

  const totalClaimable = useMemo(
    () => rows.reduce((total, row) => total + row.claimable, BigInt(0)),
    [rows],
  );
  const visibleRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? rows.filter((row) => row.wallet.toLowerCase().includes(query)) : rows;
  }, [rows, search]);

  const handleConnect = () => {
    setError(null);
    connectWallet(
      { connector: injected() },
      {
        onError: (e: Error) => setError(e.message || 'Could not connect the owner wallet.'),
      },
    );
  };

  return (
    <div className="fx-shell p2p-root">
      <div className="p2p-ambient" aria-hidden="true">
        <div className="p2p-ambient__orb p2p-ambient__orb--gold" />
        <div className="p2p-ambient__orb p2p-ambient__orb--emerald" />
        <div className="p2p-ambient__grid" />
      </div>

      <main className="max-w-6xl mx-auto space-y-6 relative">
        <header className="p2p-hero p-6 sm:p-8">
          <div className="p2p-hero__inner">
            <div className="flex items-center gap-2 mb-4">
              <span className="p2p-chip p2p-chip--muted">Project owner only</span>
            </div>
            <h1 className="p2p-hero__title text-3xl sm:text-4xl">User withdrawable balances</h1>
            <p className="text-sm text-[#b9b0a3] mt-3 max-w-2xl">
              Current claimable balances for registered JSAVIOR wallets, summed
              from one BSC block snapshot.
            </p>
            <a
              className="p2p-btn p2p-btn--sm p2p-btn--ghost mt-5"
              href="/kyc/admin/"
              style={{ textDecoration: 'none' }}
            >
              <span>Back to KYC approvals</span>
            </a>
          </div>
        </header>

        {!isConnected && (
          <section className="p2p-panel p-6">
            <div className="p2p-tile__label mb-2">Owner wallet required</div>
            <p className="text-sm text-[#b9b0a3] mb-4">
              Connect the configured project owner wallet to view the balance report.
            </p>
            <button type="button" className="p2p-btn" onClick={handleConnect}>
              <span>Connect Wallet</span>
            </button>
          </section>
        )}

        {isConnected && !isOwner && (
          <div className="p2p-alert p2p-alert--warn">
            <span className="p2p-dot" style={{ marginTop: 6 }} />
            This report is available only to the configured project owner wallet.
          </div>
        )}

        {isOwner && chainId !== 56 && (
          <div className="p2p-alert p2p-alert--warn">
            <span className="p2p-dot" style={{ marginTop: 6 }} />
            Switch the connected wallet to BSC Mainnet to load the report.
          </div>
        )}

        {error && <div className="p2p-alert p2p-alert--error">{error}</div>}

        {isOwner && chainId === 56 && (
          <>
            <section className="p2p-panel p-6">
              <div className="p2p-panel__head">
                <h2 className="p2p-panel__title">Combined claimable balance</h2>
                <button
                  type="button"
                  className="p2p-btn p2p-btn--sm p2p-btn--ghost"
                  onClick={() => void loadBalances()}
                  disabled={loading}
                >
                  <span>{loading ? `Loading ${progress.done}/${progress.total}…` : 'Refresh'}</span>
                </button>
              </div>
              <div className="p2p-tiles">
                <div className="p2p-tile">
                  <div className="p2p-tile__label">Total claimable</div>
                  <div className="p2p-tile__value">
                    {blockNumber === null
                      ? loading
                        ? 'Loading…'
                        : '—'
                      : `${formatTokenAmount(totalClaimable, decimals)} USDT`}
                  </div>
                </div>
                <div className="p2p-tile">
                  <div className="p2p-tile__label">Registered wallets</div>
                  <div className="p2p-tile__value">{rows.length.toLocaleString('en-US')}</div>
                </div>
                <div className="p2p-tile">
                  <div className="p2p-tile__label">Snapshot block</div>
                  <div className="p2p-tile__value">{blockNumber?.toLocaleString('en-US') ?? '—'}</div>
                </div>
              </div>
              <div className="p2p-alert p2p-alert--info mt-4">
                The report is UI-gated, but balances and claimable values remain publicly
                readable on-chain.
              </div>
            </section>

            <section className="p2p-panel p-6">
              <div className="p2p-panel__head">
                <h2 className="p2p-panel__title">Per-user balances</h2>
                <span className="p2p-panel__count">{visibleRows.length.toLocaleString('en-US')} shown</span>
              </div>
              <input
                className="p2p-input mb-4"
                placeholder="Filter by wallet address"
                aria-label="Filter wallets"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {loading && rows.length === 0 ? (
                <div className="p2p-bar my-4" />
              ) : rows.length === 0 && !error ? (
                <div className="p2p-empty">
                  <p className="p2p-empty__text">No registered user balances loaded yet.</p>
                </div>
              ) : (
                <div className="p2p-table-wrap">
                  <table className="p2p-table">
                    <thead>
                      <tr>
                        <th>Wallet</th>
                        <th>Withdrawable (USDT)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((row) => (
                        <tr key={row.wallet}>
                          <td className="p2p-addr">{row.wallet}</td>
                          <td className="p2p-num">{formatTokenAmount(row.claimable, decimals)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
