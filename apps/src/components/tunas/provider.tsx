"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { BaseError, type Address, type Hash } from 'viem'
import { actionCall, deploymentProfile, injectedWallet, loadDeployment, quoteSale, readSnapshot, sameAccount, verifyDeployment, verifyWalletDeployment, walletAccessEnabled,
  type Action, type SellerAction, type Deployment, type PendingTransaction, type Quote, type Snapshot } from '@/lib/tunas/client'
import { alphaActionCall, readAlphaSlot, type AlphaAction } from '@/lib/tunas/alpha'
import { bidIssue, canClaimRaw, nextSaleStep, salePreview } from '@/lib/tunas/domain'
import { locateTransaction, replacementReason, type ReplacementReason } from '@/lib/tunas/recovery'
import { rememberPayout, salePayment, walletWethPayment } from '@/lib/tunas/payout'

export const actionLabels = {
  approveNft: 'Approve NFT', wrap: 'Wrap withdrawal', approveReceipt: 'Approve receipt units', approvePermit: 'Approve sale access',
  quote: 'Get quote', sell: 'Confirm in wallet', claim: 'Claim payout', claimRaw: 'Claim ETH',
  redeem: 'Redeem WETH', unwrap: 'Return NFT',
  takeStock: 'Get test withdrawal', finalizeStock: 'Finalize test withdrawal', prepareStock: 'Prepare test withdrawal',
  postStockBid: 'Fund bid', retireStock: 'Retire stock', wrapReserveEth: 'Wrap test ETH',
  approveReserveWeth: 'Approve reserve funding', fundReserve: 'Fund reserve',
}
type Tx = { phase: string; message: string; hash?: Hash; action?: string; requestId?: string;
  units?: string; sale?: { units: bigint; payment: bigint; retained: bigint | null }; payout?: bigint; gasNeeded?: bigint }
const storageKey = (deployment: string, account: string) => 'tunas:tx:' + deployment + ':' + account.toLowerCase()
const walletDisconnectKey = 'tunas:wallet-disconnected'
function message(error: unknown) {
  const text = String((error as { shortMessage?: string; message?: string })?.shortMessage || (error as Error)?.message || error)
  if (/reject|denied|4001/i.test(text)) return 'The request was rejected in your wallet.'
  if (/insufficient funds/i.test(text)) return 'You need ETH for gas before the sale. The sale pays WETH once it confirms.'
  return text.length > 250 ? text.slice(0, 250) : text
}
function rejectedByWallet(error: unknown) {
  const rejected = (cause: unknown) => (cause as { code?: number } | null)?.code === 4001
  return rejected(error) || (error instanceof BaseError && Boolean(error.walk(rejected)))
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
  const disconnected = useRef(false)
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
      setDeployment(previous => previous?.manifest.deploymentId === d.manifest.deploymentId ? previous : d)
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
    if (!walletAccessEnabled) return
    const provider = window.ethereum
    if (!provider) return
    try { disconnected.current = localStorage.getItem(walletDisconnectKey) === 'true' }
    catch { /* Keep the in-memory preference if storage is unavailable. */ }
    const reset = (addresses: readonly string[]) => {
      if (disconnected.current) return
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
    if (!disconnected.current) {
      Promise.all([provider.request({ method: 'eth_accounts' }), provider.request({ method: 'eth_chainId' })])
        .then(([addresses, id]) => {
          if (!mounted.current || disconnected.current) return
          setNetwork(Number(id)); reset(addresses)
        }).catch(() => {})
    }
    return () => { provider.removeListener('accountsChanged', reset); provider.removeListener('chainChanged', networkChanged) }
  }, [refresh])

  async function connect() {
    setConnecting(true); setWalletError('')
    try {
      const wallet = injectedWallet()
      const accounts = await wallet.requestAddresses()
      if (!accounts[0]) throw new Error('Select an account in your wallet to connect.')
      const chainId = await wallet.getChainId()
      disconnected.current = false
      try { localStorage.removeItem(walletDisconnectKey) }
      catch { /* The wallet can still connect without storage. */ }
      if (!sameAccount(accountRef.current, accounts[0])) setSnapshot(null)
      accountRef.current = accounts[0]
      setAccount(accounts[0]); setNetwork(chainId); setDraftVersion(value => value + 1)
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
  async function disconnect() {
    if (connecting || busyRef.current) return
    disconnected.current = true
    try { localStorage.setItem(walletDisconnectKey, 'true') }
    catch { /* The wallet can still revoke the site permission. */ }
    setConnecting(true); setWalletError('')
    accountRef.current = undefined; setAccount(undefined); setNetwork(undefined); setSnapshot(null)
    setDraftVersion(value => value + 1); setTx({ phase: 'idle', message: '' }); void refresh()
    try {
      await window.ethereum?.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] })
    } catch {
      setWalletError('Remove Tunas in your wallet’s connected sites to revoke access.')
    } finally {
      setConnecting(false)
    }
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
    if (!located) throw new Error('The transaction has not been found yet.')
    let replacement: ReplacementReason | null = located.reason
    let current = { ...pending, hash: located.hash }
    localStorage.setItem(key, JSON.stringify(current))
    const display = (state: Tx) => { if (sameAccount(accountRef.current, pending.account)) setTx(state) }
    const receipt = await d.client.waitForTransactionReceipt({ hash: current.hash, timeout: 45000,
      replacement: Number.isSafeInteger(pending.nonce) ? { from: pending.account, nonce: pending.nonce!, to: pending.to, input: pending.input, value: BigInt(pending.value ?? '0') } : undefined,
      onReplaced: event => {
        replacement = pending.to && pending.input ? replacementReason(pending, event.transaction) : event.reason
        current = { ...current, hash: event.transaction.hash }
        localStorage.setItem(key, JSON.stringify(current))
        display({ phase: replacement, hash: current.hash, action: pending.action,
          message: replacement === 'repriced' ? 'The transaction was sped up. Waiting for the replacement hash.' : 'The transaction was replaced. Checking the result.' })
      } })
    if (replacement === 'cancelled' || replacement === 'replaced') {
      localStorage.removeItem(key)
      display({ phase: replacement, hash: receipt.transactionHash, action: pending.action,
        message: replacement === 'cancelled' ? 'The transaction was cancelled in your wallet.' : 'A different transaction replaced the original action.' })
      await refresh(); return
    }
    if (receipt.status !== 'success') {
      localStorage.removeItem(key)
      display({ phase: 'reverted', hash: receipt.transactionHash, action: pending.action, message: 'The transaction reverted. Check the latest state before trying again.' })
      await refresh(); return
    }
    const sold = pending.action === 'sell' ? salePayment(d, receipt.logs, pending.receipt, pending.account, pending.units) : null
    const payout = pending.action === 'redeem' ? walletWethPayment(receipt.logs, d.manifest.contracts.weth, pending.receipt, pending.account) : null
    if ((pending.action === 'sell' && !sold) || (pending.action === 'redeem' && payout === null))
      throw new Error('The receipt does not verify the expected payout. Check your wallet activity.')
    if (payout !== null) rememberPayout(d, pending.account, receipt.transactionHash)
    localStorage.removeItem(key)
    display({ phase: 'refreshing', hash: receipt.transactionHash, action: pending.action, message: 'The transaction succeeded. Refreshing balances and status.' })
    const result = await refresh()
    const confirmedAction = pending.action === 'sell' ? 'Sale' : actionLabels[pending.action]
    const request = result?.data.requests.find(item => item.requestId === pending.requestId)
    display({ phase: result ? 'complete' : 'confirmed', hash: receipt.transactionHash, action: pending.action,
      requestId: pending.requestId, units: pending.units, payout: payout ?? undefined,
      sale: sold ? { ...sold, retained: request?.balance ?? null } : undefined,
      message: result ? confirmedAction + ' confirmed. On-chain data updated.' : 'The transaction confirmed. Refresh to check the latest data.' })
  }
  async function matchesPending(d: Deployment, pending: PendingTransaction, account: Address) {
    if (!(pending.action in actionLabels) || !/^\d+$/.test(pending.requestId) ||
        pending.deploymentId !== d.manifest.deploymentId || !sameAccount(account, pending.account)) return false
    if (d.manifest.environment !== 'base-sepolia-alpha')
      return d.manifest.receipts.some(item => sameAccount(item.receipt, pending.receipt) && item.requestId === pending.requestId)
    if (pending.requestId === '0')
      return ['prepareStock', 'wrapReserveEth', 'approveReserveWeth', 'fundReserve'].includes(pending.action) && sameAccount(pending.receipt, d.manifest.contracts.inventory)
    const slot = await readAlphaSlot(d, pending.requestId)
    return slot.nominal > 0n && sameAccount(slot.receipt, pending.receipt)
  }
  useEffect(() => {
    if (!account || !deployment || busyRef.current) return
    const key = storageKey(deployment.manifest.deploymentId, account)
    let active = true
    const checkPending = async () => {
      if (busyRef.current) return
      try {
        const saved = localStorage.getItem(key)
        const pending = JSON.parse(saved || 'null') as PendingTransaction | null
        if (pending && (pending.hash ? /^0x[\da-fA-F]{64}$/.test(pending.hash) : Number.isSafeInteger(pending.nonce)) &&
            await matchesPending(deployment, pending, account) && active && !busyRef.current &&
            localStorage.getItem(key) === saved) {
          setTx({ phase: 'unknown_or_timeout', hash: pending.hash, action: pending.action, requestId: pending.requestId, units: pending.units,
            message: 'A saved transaction needs review before you submit another one.' })
        } else if (!pending) {
          setTx(current => current.phase === 'unknown_or_timeout' ? { phase: 'idle', message: '' } : current)
        }
      } catch { /* Invalid local metadata never authorizes a transaction. */ }
    }
    void checkPending()
    const sync = (event: StorageEvent) => { if (event.key === key) void checkPending() }
    window.addEventListener('storage', sync)
    return () => { active = false; window.removeEventListener('storage', sync) }
  }, [account, deployment])

  async function recover() {
    if (!deployment || !account || busyRef.current) return
    const value = localStorage.getItem(storageKey(deployment.manifest.deploymentId, account))
    if (!value) { setTx({ phase: 'idle', message: '' }); await refresh(); return }
    busyRef.current = true; setBusy(true)
    try {
      const pending = JSON.parse(value) as PendingTransaction
      if (!await matchesPending(deployment, pending, account)) throw new Error('Saved transaction does not match the deployment.')
      await track(deployment, pending)
    }
    catch { setTx(previous => ({ ...previous, phase: 'unknown_or_timeout', message: 'Check the Activity tab in your wallet before trying again.' })) }
    finally { busyRef.current = false; setBusy(false) }
  }
  async function getQuote(requestId: string, units: bigint) {
    if (!account || busyRef.current) return null
    busyRef.current = true; setBusy(true)
    try {
      const result = await refresh()
      if (!result) throw new Error('Could not verify deployment data.')
      const state = result.data.requests.find(item => item.requestId === requestId)
      if (!state || nextSaleStep(state, units, false) !== 'quote') throw new Error('Finish wrapping and approvals before getting a quote.')
      await walletGuard(account, result.d)
      const quote = await quoteSale(result.d, state, units, account)
      await walletGuard(account, result.d)
      setTx({ phase: 'idle', message: 'The quote is ready. Review the amount before selling.' })
      return quote
    } catch (reason) { setTx({ phase: 'simulation_failed', message: message(reason) }); return null }
    finally { busyRef.current = false; setBusy(false) }
  }
  async function execute(action: Action, requestId: string, units: bigint, acceptedQuote?: Quote, alphaAction?: AlphaAction) {
    if (!account || busyRef.current || tx.phase === 'unknown_or_timeout') return
    const currentAccount = account
    let submitted: PendingTransaction | null = null
    let intentKey: string | undefined
    busyRef.current = true; setBusy(true)
    setTx({ phase: 'validating', action, message: 'Checking this transaction before asking for wallet confirmation.' })
    try {
      const result = await refresh()
      if (!result) throw new Error('Could not verify deployment data.')
      const { d, data } = result
      const state = data.requests.find(item => item.requestId === requestId)
      if (!state && !alphaAction) throw new Error('The request is missing from the active deployment.')
      const wallet = await walletGuard(currentAccount, d)
      let freshQuote = acceptedQuote
      if (state && ['approveNft', 'wrap', 'approveReceipt', 'approvePermit', 'sell'].includes(action)) {
        const issue = bidIssue(state)
        if (issue && action === 'sell' && acceptedQuote) {
          setTx({ phase: 'quote_expired', action, requestId, message: issue }); return
        }
        if (issue) throw new Error(issue)
        salePreview(state, units)
        if (nextSaleStep(state, units, Boolean(acceptedQuote)) !== action) throw new Error('The next action changed. Review the current state.')
        if (action === 'sell') {
          const latest = await quoteSale(d, state, units, currentAccount)
          if (!acceptedQuote || latest.deploymentId !== acceptedQuote.deploymentId || latest.units !== acceptedQuote.units || latest.price !== acceptedQuote.price || latest.until !== acceptedQuote.until ||
              latest.output !== acceptedQuote.output || latest.receipt.toLowerCase() !== acceptedQuote.receipt.toLowerCase()) {
            if (!sameAccount(accountRef.current, currentAccount)) return
            setTx({ phase: 'idle', message: '' })
            return latest
          }
          freshQuote = latest
        }
      }
      if (state && action === 'claimRaw' && !canClaimRaw(state)) throw new Error('A direct ETH claim is unavailable.')
      if (state && action === 'claim' && (!state.wrapped || !state.finalized || state.claimed || state.settled || state.closed)) throw new Error('Claim to wrapper is unavailable.')
      if (state && action === 'redeem' && (!state.settled || units <= 0n || units > state.balance)) throw new Error('The requested amount cannot be redeemed.')
      if (state && action === 'unwrap' && (!state.wrapped || state.settled || state.closed || state.supply === 0n || state.balance !== state.supply)) throw new Error('Returning the NFT requires the entire outstanding supply.')
      const call = alphaAction ? alphaActionCall(d, data, currentAccount, alphaAction)
        : await actionCall(d, action as SellerAction, state!, currentAccount, units, freshQuote)
      if (data.walletEth !== null && call.value && call.value > data.walletEth) {
        setTx({ phase: 'insufficient_gas', action, requestId, gasNeeded: call.value, message: 'Add Base Sepolia ETH to cover the funding amount and fees.' })
        return
      }
      await d.client.call({ ...call, account: currentAccount })
      const gas = await d.client.estimateGas({ ...call, account: currentAccount })
      const gasPrice = await d.client.getGasPrice()
      const gasNeeded = gas * 120n / 100n * gasPrice + (call.value ?? 0n)
      if (data.walletEth === null || data.walletEth < gasNeeded) {
        setTx({ phase: 'insufficient_gas', action, requestId, gasNeeded, message: 'Add ETH on ' + deploymentProfile.walletLabel + ' to cover wallet fees.' })
        return
      }
      const key = storageKey(d.manifest.deploymentId, currentAccount)
      await walletGuard(currentAccount, d)
      const nonce = await d.client.getTransactionCount({ address: currentAccount, blockTag: 'pending' })
      const fromBlock = (await d.client.getBlockNumber({ cacheTime: 0 })).toString()
      if (localStorage.getItem(key)) {
        setTx({ phase: 'unknown_or_timeout', action, requestId, message: 'A saved transaction needs review before you submit another one.' }); return
      }
      const intent = { deploymentId: d.manifest.deploymentId, account: currentAccount, receipt: state?.receipt ?? d.manifest.contracts.inventory, requestId, action,
        units: units.toString(), nonce, fromBlock, to: call.to, input: call.data, value: call.value?.toString() }
      localStorage.setItem(key, JSON.stringify(intent))
      submitted = intent
      intentKey = key
      setTx({ phase: 'awaiting_wallet', action, requestId, message: 'Review and confirm the request in your wallet.' })
      const hash = await wallet.sendTransaction({ ...call, account: currentAccount, nonce, gas: gas * 120n / 100n })
      submitted = { ...intent, hash }
      localStorage.setItem(key, JSON.stringify(submitted))
      const actual = await d.client.getTransaction({ hash }).catch(() => null)
      if (actual && actual.from.toLowerCase() === currentAccount.toLowerCase()) {
        submitted.nonce = actual.nonce
        localStorage.setItem(storageKey(submitted.deploymentId, currentAccount), JSON.stringify(submitted))
      }
      setTx({ phase: 'submitted', hash, action, requestId, units: units.toString(), message: 'Transaction submitted. Waiting for confirmation.' })
      await track(d, submitted)
    } catch (reason) {
      const rejected = !submitted?.hash && rejectedByWallet(reason)
      if (rejected && intentKey) { localStorage.removeItem(intentKey); submitted = null }
      const hasGasError = !submitted && /insufficient funds/i.test(String((reason as Error)?.message))
      if (sameAccount(accountRef.current, currentAccount)) setTx({ phase: submitted ? 'unknown_or_timeout' : rejected ? 'wallet_rejected' : hasGasError ? 'insufficient_gas' : 'simulation_failed',
        action, requestId, units: units.toString(), hash: submitted?.hash,
        message: submitted ? 'Check the Activity tab in your wallet before trying again.' : hasGasError
          ? 'Add ETH on ' + deploymentProfile.walletLabel + ' to cover wallet fees.' : message(reason) })
      if (!submitted) await refresh()
    } finally { busyRef.current = false; setBusy(false) }
  }
  function executeAlpha(action: AlphaAction) {
    return execute(action.kind, 'requestId' in action ? action.requestId : '0', 0n, undefined, action)
  }
  const recheckGas = async () => {
    const result = await refresh()
    const balance = result?.data.walletEth
    if (balance == null) return
    setTx(current => current.phase === 'insufficient_gas' && balance >= (current.gasNeeded ?? 1n)
      ? { phase: 'idle', message: '' } : current)
  }
  return { deployment, snapshot, account, network, profile: deploymentProfile, loading, error, walletError, connecting, tx, busy, draftVersion, recheckGas,
    refresh, connect, switchNetwork, disconnect, execute, executeAlpha, getQuote, recover }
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
