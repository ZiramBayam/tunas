"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { Address, Hash } from 'viem'
import { actionCall, deploymentProfile, injectedWallet, loadDeployment, quoteSale, readSnapshot, sameAccount, verifyDeployment, verifyWalletDeployment,
  type Action, type Deployment, type PendingTransaction, type Quote, type Snapshot } from '@/lib/tunas/client'
import { bidIssue, canClaimRaw, nextSaleStep, salePreview } from '@/lib/tunas/domain'
import { locateTransaction, replacementReason, type ReplacementReason } from '@/lib/tunas/recovery'

export const actionLabels = {
  approveNft: 'Approve NFT', wrap: 'Wrap NFT', approveReceipt: 'Approve receipt', approvePermit: 'Approve router in Permit2',
  quote: 'Get quote', sell: 'Confirm in wallet', claim: 'Claim to wrapper', claimRaw: 'Claim ETH',
  redeem: 'Redeem WETH', unwrap: 'Return NFT',
}
type Tx = { phase: string; message: string; hash?: Hash; action?: string }
const storageKey = (deployment: string, account: string) => 'tunas:tx:' + deployment + ':' + account.toLowerCase()
function message(error: unknown) {
  const text = String((error as { shortMessage?: string; message?: string })?.shortMessage || (error as Error)?.message || error)
  if (/reject|denied|4001/i.test(text)) return 'The request was rejected in your wallet.'
  if (/insufficient funds/i.test(text)) return 'You need ETH for gas before the sale. The sale pays WETH once it confirms.'
  return text.length > 250 ? text.slice(0, 250) : text
}
function useTunasState() {
  const [deployment, setDeployment] = useState<Deployment | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [account, setAccount] = useState<Address>()
  const [network, setNetwork] = useState<number>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [walletError, setWalletError] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [tx, setTx] = useState<Tx>({ phase: 'idle', message: '' })
  const [busy, setBusy] = useState(false)
  const [draftVersion, setDraftVersion] = useState(0)
  const accountRef = useRef<Address | undefined>(undefined)
  const readVersion = useRef(0)
  const busyRef = useRef(false)
  const mounted = useRef(true)
  const deploymentIdRef = useRef<string | undefined>(undefined)

  const refresh = useCallback(async () => {
    const version = ++readVersion.current
    const currentAccount = accountRef.current
    setLoading(true); setError('')
    try {
      const d = await loadDeployment()
      const data = await readSnapshot(d, currentAccount)
      if (!mounted.current || version !== readVersion.current) return null
      if (deploymentIdRef.current && deploymentIdRef.current !== d.manifest.deploymentId) setDraftVersion(value => value + 1)
      deploymentIdRef.current = d.manifest.deploymentId
      setDeployment(d)
      setSnapshot(data)
      return { d, data }
    } catch (reason) {
      if (mounted.current && version === readVersion.current) {
        setSnapshot(null); setError('Could not verify deployment data. ' + message(reason))
      }
      return null
    } finally { if (mounted.current && version === readVersion.current) setLoading(false) }
  }, [])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const timer = setInterval(() => { if (!busyRef.current) void refresh() }, 15000)
    return () => { mounted.current = false; ++readVersion.current; clearInterval(timer) }
  }, [refresh])

  useEffect(() => {
    const provider = window.ethereum
    if (!provider) return
    const reset = (addresses: readonly string[]) => {
      accountRef.current = addresses[0] as Address | undefined
      setAccount(accountRef.current); setSnapshot(null); setDraftVersion(value => value + 1)
      setTx({ phase: 'idle', message: '' }); setWalletError(''); void refresh()
    }
    const networkChanged = (id: string) => {
      setNetwork(Number(id)); setSnapshot(null); setDraftVersion(value => value + 1)
      setTx({ phase: 'idle', message: '' }); void refresh()
    }
    provider.on('accountsChanged', reset)
    provider.on('chainChanged', networkChanged)
    Promise.all([provider.request({ method: 'eth_accounts' }), provider.request({ method: 'eth_chainId' })])
      .then(([addresses, id]) => { if (mounted.current) { setNetwork(Number(id)); reset(addresses) } }).catch(() => {})
    return () => { provider.removeListener('accountsChanged', reset); provider.removeListener('chainChanged', networkChanged) }
  }, [refresh])

  async function connect() {
    setConnecting(true); setWalletError('')
    try {
      const wallet = injectedWallet()
      const accounts = await wallet.requestAddresses()
      accountRef.current = accounts[0]
      setAccount(accounts[0]); setNetwork(await wallet.getChainId()); setDraftVersion(value => value + 1)
      await refresh()
    } catch (reason) { setWalletError(message(reason)) } finally { setConnecting(false) }
  }
  async function switchNetwork() {
    try {
      const wallet = injectedWallet(deployment)
      try { await wallet.switchChain({ id: deploymentProfile.chainId }) }
      catch (reason) {
        if ((reason as { code?: number }).code !== 4902 && !/not.*added|unrecognized|4902/i.test(message(reason))) throw reason
        await wallet.addChain({ chain: wallet.chain })
        await wallet.switchChain({ id: deploymentProfile.chainId })
      }
      setNetwork(await wallet.getChainId()); setDraftVersion(value => value + 1); await refresh()
    } catch (reason) { setWalletError(message(reason)) }
  }
  function disconnect() {
    accountRef.current = undefined; setAccount(undefined); setNetwork(undefined); setSnapshot(null)
    setDraftVersion(value => value + 1); setTx({ phase: 'idle', message: '' }); void refresh()
  }
  async function walletGuard(expected: Address, d: Deployment) {
    const wallet = injectedWallet(d)
    const [accounts, id] = await Promise.all([wallet.getAddresses(), wallet.getChainId()])
    if (!sameAccount(accounts[0], expected) || !sameAccount(accountRef.current, expected)) throw new Error('The wallet account changed. Review the action again.')
    if (id !== d.manifest.chainId) throw new Error('Switch your wallet to ' + deploymentProfile.walletLabel + '.')
    await verifyDeployment(d)
    await verifyWalletDeployment(d)
    return wallet
  }
  async function track(d: Deployment, pending: PendingTransaction) {
    const key = storageKey(pending.deploymentId, pending.account)
    const located = await locateTransaction(d.client, pending)
    let replacement: ReplacementReason | null = located.reason
    let current = { ...pending, hash: located.hash }
    localStorage.setItem(key, JSON.stringify(current))
    const display = (state: Tx) => { if (sameAccount(accountRef.current, pending.account)) setTx(state) }
    const receipt = await d.client.waitForTransactionReceipt({ hash: current.hash, timeout: 45000,
      replacement: Number.isSafeInteger(pending.nonce) ? { from: pending.account, nonce: pending.nonce!, to: pending.to, input: pending.input, value: 0n } : undefined,
      onReplaced: event => {
        replacement = pending.to && pending.input ? replacementReason(pending, event.transaction) : event.reason
        current = { ...current, hash: event.transaction.hash }
        localStorage.setItem(key, JSON.stringify(current))
        display({ phase: replacement, hash: current.hash, action: pending.action,
          message: replacement === 'repriced' ? 'The transaction was sped up. Waiting for the replacement hash.' : 'The transaction was replaced. Checking the result.' })
      } })
    localStorage.removeItem(key)
    if (replacement === 'cancelled' || replacement === 'replaced') {
      display({ phase: replacement, hash: receipt.transactionHash, action: pending.action,
        message: replacement === 'cancelled' ? 'The transaction was cancelled in your wallet.' : 'A different transaction replaced the original action.' })
      await refresh(); return
    }
    if (receipt.status !== 'success') {
      display({ phase: 'reverted', hash: receipt.transactionHash, action: pending.action, message: 'The transaction reverted. Check the latest state before trying again.' })
      await refresh(); return
    }
    display({ phase: 'refreshing', hash: receipt.transactionHash, action: pending.action, message: 'The transaction succeeded. Refreshing balances and status.' })
    const result = await refresh()
    const confirmedAction = pending.action === 'sell' ? 'Sale' : actionLabels[pending.action]
    display({ phase: result ? 'complete' : 'confirmed', hash: receipt.transactionHash, action: pending.action,
      message: result ? confirmedAction + ' confirmed. On-chain data updated.' : 'The transaction confirmed. Refresh to check the latest data.' })
  }
  useEffect(() => {
    if (!account || !deployment || busyRef.current) return
    try {
      const pending = JSON.parse(localStorage.getItem(storageKey(deployment.manifest.deploymentId, account)) || 'null') as PendingTransaction | null
      if (pending && /^0x[\da-fA-F]{64}$/.test(pending.hash) && pending.deploymentId === deployment.manifest.deploymentId && sameAccount(account, pending.account) &&
          deployment.manifest.receipts.some(item => item.receipt.toLowerCase() === pending.receipt.toLowerCase() && item.requestId === pending.requestId)) {
        setTx({ phase: 'unknown_or_timeout', hash: pending.hash, action: pending.action, message: 'A saved transaction needs review before you submit another one.' })
      }
    } catch { /* Invalid local metadata never authorizes a transaction. */ }
  }, [account, deployment])

  async function recover() {
    if (!deployment || !account || busyRef.current) return
    const value = localStorage.getItem(storageKey(deployment.manifest.deploymentId, account))
    if (!value) { await refresh(); return }
    busyRef.current = true; setBusy(true)
    try { await track(deployment, JSON.parse(value)) }
    catch { setTx(previous => ({ ...previous, phase: 'unknown_or_timeout', message: 'The transaction status is unknown. Check the hash before trying again.' })) }
    finally { busyRef.current = false; setBusy(false) }
  }
  async function getQuote(requestId: string, units: bigint) {
    if (!account || busyRef.current) return null
    busyRef.current = true; setBusy(true)
    try {
      const result = await refresh()
      if (!result) throw new Error('Could not verify deployment data.')
      const state = result.data.requests.find(item => item.requestId === requestId)!
      if (nextSaleStep(state, units, false) !== 'quote') throw new Error('Finish wrapping and approvals before getting a quote.')
      await walletGuard(account, result.d)
      const quote = await quoteSale(result.d, state, units, account)
      await walletGuard(account, result.d)
      setTx({ phase: 'idle', message: 'The quote is ready. Review the amount before selling.' })
      return quote
    } catch (reason) { setTx({ phase: 'simulation_failed', message: message(reason) }); return null }
    finally { busyRef.current = false; setBusy(false) }
  }
  async function execute(action: Action, requestId: string, units: bigint, acceptedQuote?: Quote) {
    if (!account || busyRef.current || tx.phase === 'unknown_or_timeout') return
    const currentAccount = account
    let submitted: PendingTransaction | null = null
    busyRef.current = true; setBusy(true)
    setTx({ phase: 'validating', action, message: 'Checking deployment, state, and transaction simulation.' })
    try {
      const result = await refresh()
      if (!result) throw new Error('Could not verify deployment data.')
      const { d, data } = result
      const state = data.requests.find(item => item.requestId === requestId)
      if (!state) throw new Error('The request is missing from the active deployment.')
      const wallet = await walletGuard(currentAccount, d)
      let freshQuote = acceptedQuote
      if (['approveNft', 'wrap', 'approveReceipt', 'approvePermit', 'sell'].includes(action)) {
        const issue = bidIssue(state)
        if (issue) throw new Error(issue)
        salePreview(state, units)
        if (nextSaleStep(state, units, Boolean(acceptedQuote)) !== action) throw new Error('The next action changed. Review the current state.')
        if (action === 'sell') {
          const latest = await quoteSale(d, state, units, currentAccount)
          if (!acceptedQuote || latest.deploymentId !== acceptedQuote.deploymentId || latest.units !== acceptedQuote.units || latest.price !== acceptedQuote.price || latest.until !== acceptedQuote.until ||
              latest.output !== acceptedQuote.output || latest.receipt.toLowerCase() !== acceptedQuote.receipt.toLowerCase())
            throw new Error('The bid terms changed. Get and review a new quote before selling.')
          freshQuote = latest
        }
      }
      if (action === 'claimRaw' && !canClaimRaw(state)) throw new Error('A direct ETH claim is unavailable.')
      if (action === 'claim' && (!state.wrapped || !state.finalized || state.claimed || state.settled || state.closed)) throw new Error('Claim to wrapper is unavailable.')
      if (action === 'redeem' && (!state.settled || units <= 0n || units > state.balance)) throw new Error('The requested amount cannot be redeemed.')
      if (action === 'unwrap' && (!state.wrapped || state.settled || state.closed || state.supply === 0n || state.balance !== state.supply)) throw new Error('Returning the NFT requires the entire outstanding supply.')
      const call = await actionCall(d, action, state, currentAccount, units, freshQuote)
      await d.client.call({ ...call, account: currentAccount })
      const gas = await d.client.estimateGas({ ...call, account: currentAccount })
      const gasPrice = await d.client.getGasPrice()
      if (data.walletEth === null || data.walletEth < gas * 120n / 100n * gasPrice) throw new Error('You need more ETH for gas.')
      // Confirm recovery storage is available before opening the signing prompt.
      const key = storageKey(d.manifest.deploymentId, currentAccount)
      localStorage.setItem(key + ':check', '1'); localStorage.removeItem(key + ':check')
      await walletGuard(currentAccount, d)
      const nonce = await d.client.getTransactionCount({ address: currentAccount, blockTag: 'pending' })
      const fromBlock = (await d.client.getBlockNumber({ cacheTime: 0 })).toString()
      setTx({ phase: 'awaiting_wallet', action, message: 'Review and approve the transaction in your wallet.' })
      const hash = await wallet.sendTransaction({ ...call, account: currentAccount, nonce, gas: gas * 120n / 100n })
      submitted = { deploymentId: d.manifest.deploymentId, account: currentAccount, receipt: state.receipt, requestId, action, hash,
        nonce, fromBlock, to: call.to, input: call.data }
      localStorage.setItem(storageKey(submitted.deploymentId, currentAccount), JSON.stringify(submitted))
      const actual = await d.client.getTransaction({ hash }).catch(() => null)
      if (actual && actual.from.toLowerCase() === currentAccount.toLowerCase()) {
        submitted.nonce = actual.nonce
        localStorage.setItem(storageKey(submitted.deploymentId, currentAccount), JSON.stringify(submitted))
      }
      setTx({ phase: 'submitted', hash, action, message: 'Transaction submitted. Waiting for confirmation.' })
      await track(d, submitted)
    } catch (reason) {
      if (sameAccount(accountRef.current, currentAccount)) setTx({ phase: submitted ? 'unknown_or_timeout' : /rejected/.test(message(reason)) ? 'wallet_rejected' : 'simulation_failed',
        action, hash: submitted?.hash, message: submitted ? 'The transaction status is unknown. Check the hash before trying again.' : message(reason) })
      if (!submitted) await refresh()
    } finally { busyRef.current = false; setBusy(false) }
  }
  return { deployment, snapshot, account, network, profile: deploymentProfile, loading, error, walletError, connecting, tx, busy, draftVersion,
    refresh, connect, switchNetwork, disconnect, execute, getQuote, recover }
}
const TunasContext = createContext<ReturnType<typeof useTunasState> | null>(null)
export function TunasProvider({ children }: { children: React.ReactNode }) {
  const state = useTunasState()
  return <TunasContext.Provider value={state}>{children}</TunasContext.Provider>
}
export function useTunas() {
  const context = useContext(TunasContext)
  if (!context) throw new Error('TunasProvider is required.')
  return context
}
