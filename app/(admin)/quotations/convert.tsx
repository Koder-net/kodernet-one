'use client'

// Turns a quotation into an invoice (QT8). An advance already received is recorded with it.
import { useState } from 'react'
import Link from 'next/link'
import { FileCheck2 } from 'lucide-react'
import { usePolling } from '@/components/hooks'
import { Button, Field, Input, Modal, Select, adminFetch } from '@/components/ui'
import { fmtMoney } from '@/lib/format.ts'
import { colomboDate } from '@/lib/input.ts'

export function ConvertModal({
  quotation,
  onClose,
  onConverted,
}: {
  quotation: { id: string; number: number | null; customerName: string; total: string; advanceAmount: string }
  onClose: () => void
  onConverted: (invoiceNumber: string) => void
}) {
  const accountsRes = usePolling<{ accounts: { id: string; name: string; balance: string }[] }>('/api/admin/accounts')
  const accounts = accountsRes.data?.accounts ?? []

  const [amount, setAmount] = useState(quotation.advanceAmount === '0.00' ? '' : quotation.advanceAmount)
  const [method, setMethod] = useState('cash')
  const [chosenAccount, setChosenAccount] = useState('')
  const [paidOn, setPaidOn] = useState(() => colomboDate(new Date()))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const accountId = chosenAccount || accounts[0]?.id || ''
  const paying = amount.trim() !== ''

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const res = await adminFetch<{ number: string }>(
        `/api/admin/quotations/${encodeURIComponent(quotation.id)}/convert`,
        {
          method: 'POST',
          body: JSON.stringify(paying ? { amount, method, paidOn, accountId } : {}),
        }
      )
      onConverted(res.number)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not convert the quotation')
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Convert to invoice">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p className="text-sm text-muted-foreground">
          {quotation.number ? `Quotation ${quotation.number}` : 'This quotation'} for{' '}
          <b className="text-foreground">{quotation.customerName}</b>, total{' '}
          <b className="tabular-nums text-foreground">{fmtMoney(quotation.total)}</b>, moves to Invoices with the same
          items and prices. An invoice cannot be edited, only voided.
        </p>

        <Field label="Advance received (Rs.)" hint="Leave empty if nothing has been paid yet.">
          <Input value={amount} onChange={setAmount} placeholder="0" />
        </Field>

        {paying && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Method">
                <Select value={method} onChange={setMethod}>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank transfer</option>
                  <option value="card">Card</option>
                  <option value="cheque">Cheque</option>
                </Select>
              </Field>
              <Field label="Paid on">
                <Input type="date" value={paidOn} onChange={setPaidOn} />
              </Field>
            </div>
            {accounts.length > 0 ? (
              <Field label="Deposit to account">
                <Select value={accountId} onChange={setChosenAccount}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({fmtMoney(a.balance)})
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              !accountsRes.loading && (
                <p role="alert" className="rounded-2xl bg-warn/10 px-4 py-3 text-sm text-warn">
                  No accounts exist yet.{' '}
                  <Link href="/accounts" className="font-semibold underline">
                    Create an account
                  </Link>{' '}
                  first, or clear the advance.
                </p>
              )
            )}
          </>
        )}

        {error && (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" icon={FileCheck2} disabled={busy || (paying && !accountId)}>
            {busy ? 'Converting…' : 'Create invoice'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
