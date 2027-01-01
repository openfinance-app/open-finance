# Transactions

← [Wiki Home](HOME.md)

---

## Overview

Transactions are the primary record of financial activity. Each transaction belongs to one account and can be split across categories and internal transfers, linked to a payee, tagged, or annotated with notes and attachments.

![Transactions List](screenshots/transactions.png)

---

## Transaction Types

| Type     | Description                                  |
| -------- | -------------------------------------------- |
| Income   | Money received (salary, interest, dividends) |
| Expense  | Money spent                                  |
| Transfer | Movement between two of your accounts        |

---

## Core Fields

| Field              | Notes                                               |
| ------------------ | --------------------------------------------------- |
| Date               | The date the transaction occurred                   |
| Amount             | The transaction value                               |
| Type               | Income, Expense, or Transfer                        |
| Category           | Optional; drives budget tracking and insights       |
| Payee              | Optional; link to the payee registry                |
| Payment Method     | How the payment was made (see below)                |
| Notes              | Free text for your own reference                    |
| Tags               | Labels you can use to filter and group transactions |
| External Reference | Bank or broker reference ID for reconciliation      |

---

## Payment Methods

| Method         | Description                   |
| -------------- | ----------------------------- |
| Cash           | Physical currency             |
| Cheque         | Paper cheque                  |
| Credit Card    | Credit card                   |
| Debit Card     | Debit card                    |
| Bank Transfer  | Wire or bank transfer         |
| Deposit        | Direct deposit (e.g., salary) |
| Standing Order | Recurring scheduled payment   |
| Direct Debit   | Authorised automatic debit    |
| Online         | Online payment (PayPal, etc.) |
| Other          | Catch-all                     |

---

## Filter by category

Open **Filters** and select one or more entries under **Category**. A transaction matches any selected category. You can include **Uncategorized** alongside named categories. **Include subcategories** applies to every selected category. Choose **All categories** to clear just this selection.

A split payment appears once in the list. The summary adds only its matching lines, even when both a parent and its subcategory are selected. For example, if €12 of a €40 payment matches your selection, the expense total includes €12. Expand the payment to see where the remaining €28 went.

Opening a category or **Other** from the cash flow diagram keeps the dashboard's date range. **Last 7 days** and **Last 30 days** include today, so a seven-day view ending May 26 starts May 20.

## Clone a transaction

On the **Transactions** page, open the **⋯** menu on a card and choose **Clone transaction**. The add form opens with today's date and the original transaction's editable details. Review the amount and other fields, then select **Create Transaction**. Cancelling leaves the original unchanged and creates no entry.

Choose **Clone transfer** on either side of a transfer to repeat it in the same direction. For a transfer within a split payment, **Clone full payment** copies the entire payment, including its split lines. Saving creates new linked entries.

The new transaction starts unreconciled. Attachments, bank references and review status stay with the original. Foreign-currency amounts use the rate for the new date.

---

## Split Transactions

Use **Split transaction** when one statement entry pays for several things. For example, a €220 debit could cover a €200 refundable deposit and €20 in fees.

1. Select the paying account, choose **Expense** and enter the full €220.
2. Select **Split transaction**. Set one line to **Expense**, choose a category for the fees and enter €20.
3. Set the other line to **Transfer to**, choose the account that tracks the deposit and enter €200. If that account uses another currency, enter the amount credited in that currency too.
4. Save once. Expand the split badge to inspect the two lines. The paying account shows one €220 debit. The deposit account shows one linked €200 credit. Spending is €20.

To find these payments, open **Filters**, expand **More filters** and select **Split transactions**. Each payment appears once. Expand it to see the categories on its individual lines. This also applies to imported and bank-synced payments that originally had a single category.

Enter positive amounts on all lines. **Income** and **Transfer from** add money. **Expense** and **Transfer to** subtract it. The net must match the statement amount and direction exactly. For example, a €100 purchase with a €15 refund can share one €85 expense. Each line can have a note and tags. A split needs at least one expense or income line. Use a regular transfer to move money between accounts with no income or expense.

Expand a payment in the list or open its **Splits** tab. Select **Transfer to** or **Transfer from** followed by the account name to see the entry in the other account. Select **View split payment** there to return to the breakdown. Both links work across account filters. Close the details to return to the same list.

To change an amount or remove a transfer, edit the split payment. **Edit full payment** on the other account opens the same form. Deleting the payment removes all linked transfers. To keep the payment and change the allocation, edit its lines instead.

When importing Skrooge JSON, expand a split in the preview to see which account received or sent the transfer. Open Finance links a mixed payment when the group has two accounts on the same date, a single identifiable transfer line and a matching posting in the other account. You can review the categories, notes and tags before importing. To change the amounts, edit the full payment in **Transactions** after import.

---

## Correcting a linked purchase payment

When you change the amount of a payment linked to a physical asset or a property, review the figures and choose what else should change. For example, suppose a €1,000 purchase was recorded with €200 paid from your account and €800 paid directly to the seller by the lender. Your statement shows a €250 payment.

| Choice | Purchase price | Amount financed |
| --- | ---: | ---: |
| **Adjust the purchase price** | €1,050 | €800 |
| **Adjust the loan balance** | €1,000 | €750 |
| **Change only the payment** | €1,000 | €800 |

In all three cases the bank debit becomes €250. A price correction preserves separate dated appraisals. The loan option requires a single matching direct draw and respects the amount already repaid. A separate deposit from the lender stays on its own statement entry.

## Removing a payment

**Delete** reverses the selected payment's effect on balances. A purchase payment can be linked to an asset or property. To reverse the whole purchase and its financing, open that item and review [Undo purchase](history.md#undo-a-purchase). For an eligible deletion, use [Operation History](history.md) to restore the payment.

## Review AI edits

The [built-in AI assistant](ai-assistant.md#suggest-a-transaction-edit) asks for permission in chat before submitting suggestions. A sparkle icon marks each affected transaction on the Dashboard and in Transactions. Hover over the icon, focus it with the keyboard or tap it to see **AI edit pending**.

Open the transaction to compare the original and proposed values. To see all suggestions, select **Review edits** or use the **Pending AI edits** filter.

**Approve edit** applies the changes and updates any affected balances. **Discard suggestion** removes the suggestion and keeps the original transaction.

To review several suggestions together, check individual transactions or choose **Select visible** on the current page. Choose **Approve** or **Discard** in the toolbar, review the listed changes, then select **Confirm**. Only selected transactions with pending suggestions appear in the confirmation. You can undo an approval in one step in [Operation History](history.md).

If a transaction or category changed, the whole approval stops. Uncheck outdated suggestions to approve the rest. You can discard the outdated suggestions and request new ones.

Bank sync confirmation is separate. Automatically posted bank transactions already affect balances while they await confirmation.

## Bulk Edit

Select multiple transactions in the list view and apply a shared category, tag, payee, or date adjustment to all of them at once. This saves time when categorising a batch of imported transactions.

---

## Transfer Transactions

Creating a transfer links two accounts together:

1. A debit is recorded on the source account.
2. A credit is recorded on the destination account.

Deleting either record removes both. The transfer pair appears as a single linked item in each account’s ledger.

### Correct a transfer

Choose **Edit transfer** on either entry. Check **Date sent** and **Date received** against your statements. If the money arrived a day later, correcting the debit keeps the existing receipt date. For a foreign-currency cash transfer, changing only the receipt date keeps the amount credited. Changing the sending date can change the exchange rate.

### Correct an investment transfer

Open **Edit transfer** from either account. **Linked amounts** recalculates the opposite field as you type.

| Transfer | What changes |
| --- | --- |
| Cash purchase | Change the amount paid to recalculate the units bought, or change the units to recalculate the payment. An imported portfolio valuation can differ from the cash cost. |
| Sale | Change the units sold to recalculate the net proceeds, or change the proceeds to recalculate the units sold. |
| Swap | Change either quantity to recalculate the other. The trade value sets the cost of the units received. It follows the units sent until you edit it separately. No cash moves. |

For example, selling 2 units for €90 implies €45 per unit. Changing the proceeds to €135 updates the sale to 3 units. If you actually sold 2 units for €135, choose **Enter exact amounts** and enter both figures from your statement.

Open Finance shows the source of the price. It compares the recorded rate with independent prices and exchange rates saved for the trade date. If either is missing, linked edits keep the recorded rate. A difference of 10% or more triggers a warning. If the original execution price is unverified and the rates differ that much, linked edits use the dated estimate. A known execution price takes precedence. You can apply the proposed amount explicitly or keep the recorded amounts. Opening the form, editing a note or correcting only the dates preserves the recorded trade.

Choose **Set price and fee** to use an execution price from your statement. A fixed fee is included in the cash paid for a purchase, deducted from the cash received on a sale or deducted from the units received in a swap. Open Finance counts it once. **Restore recorded amounts** discards your changes to the trade before saving.

Later transactions may require some of the units. The editor shows the limit if the correction would leave the holding short. If a correction fails, both accounts keep their existing entries. Use [Operation History](history.md) to undo a saved correction.

### Convert an existing transaction

Use this when only one account has the payment. Conversion creates a new entry in the other account. If both entries already exist, converting one would duplicate the other.

1. Edit a standalone expense or income and set **Type** to **Transfer**. Choosing **Bank Transfer** as the payment method alone does not link accounts.
2. For an expense, choose **To Account**. For income, choose **From Account**. The account on the original transaction stays in place.
3. If prompted, enter the amount shown on the other account’s statement in its currency.
4. Select **Convert to transfer**.

The original keeps its attachments, bank references and reconciliation status. The new entry starts unreconciled. Conversion clears the category and excludes the pair from income and spending totals. **Undo** restores the original and removes the new entry in one step.

Split payments and transactions already linked to another operation must be edited through their existing links.

---

## Transaction Archiving

Transactions older than three years are automatically archived by the system. Archived transactions:

- Are excluded from the main transaction list by default.
- Are still searchable via the global search bar.

This keeps your active transaction list fast and manageable without losing historical data.

---

## Related Pages

- [Transaction Rules](transaction-rules.md)
- [Recurring Transactions](recurring-transactions.md)
- [Categories](categories.md)
- [Payees](payees.md)
- [Import & Export](import-export.md)
- [Global Search](search.md)
