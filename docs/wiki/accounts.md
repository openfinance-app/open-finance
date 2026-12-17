# Accounts

← [Wiki Home](HOME.md)

---

## Overview

Accounts are the foundation of Open-Finance. Every transaction, import, and budget is linked to an account. Accounts represent your real-world bank accounts, investment accounts, wallets, and other financial containers.

![Accounts Overview](screenshots/accounts.png)

---

## Account Types

| Type           | Description                                         | Bank sync |
| -------------- | --------------------------------------------------- | --------- |
| Checking       | Day-to-day spending account                         | Yes       |
| Savings        | High-interest or emergency fund account             | Yes       |
| Locked Capital | Funds locked for a period, such as a term deposit   | Yes       |
| Credit Card    | Revolving credit facility                           | No        |
| Investment     | Brokerage or retirement account                     | No        |
| Cash           | Physical cash holdings                              | No        |
| Other          | Accounts outside the categories above               | Yes       |

Manage loans under [Liabilities](liabilities.md).

---

## Creating an Account

Go to **Dashboard → Accounts → New Account** and fill in the following:

| Field           | Notes                                            |
| --------------- | ------------------------------------------------ |
| Name            | A label for this account (e.g., "Main Checking") |
| Type            | Select from the account types above              |
| Currency        | Defaults to your base currency                   |
| Opening Balance | The starting balance when you begin tracking     |

Optional fields include your account number, the linked financial institution, and free-text notes.

---

## Bank connections

In a self-hosted installation, open **Import → Bank sync** in the sidebar or **Accounts → Bank connections**. Each user connects their own provider. You can sync reported balances and booked transactions with **Checking**, **Savings**, **Locked Capital** and **Other** accounts. Leave cash, credit cards, loans and investment accounts unlinked. Pending transactions and investment holdings are excluded.

For **Locked Capital**, bank sync compares the reported balance with the cash balance in Open-Finance. Any holdings you track separately still count toward the account’s total value.

### Before connecting

Serve Open-Finance over HTTPS. In an installation with field encryption enabled, the user's existing encryption key protects the connection. In an installation without field encryption, generate a separate key with `openssl rand -hex 32`, set `BANK_SYNC_KEY` to that value in the server environment or Compose `.env`, and restart the service. Keep the key stable and separate from database backups. Losing it requires reconnecting. Bank connections are disabled in the shared demo.

### Find your bank

Select **Connect a bank**. On your first visit, the dialog opens automatically. If you already know which provider to use, select **Manual connection** to see all providers and go straight to setup. You can do this before typing or while search results are visible. **Back** returns to your search.

To compare providers for a specific bank, use the search field.

1. Type your bank’s name, a familiar abbreviation or a BIC. Search covers all countries. Your saved country puts local matches first among equally good results.
2. Select your bank. Check the country, branch or sign-in domain if several results share a name.
3. Choose a provider. The list shows the services that reported support for that entry, with free personal access first and paid subscriptions below. **Beta** indicates experimental Enable Banking support. The list shows when it was checked. If providers were checked on different dates, use the information icon for their individual dates.
4. Follow the selected provider’s instructions. **Back** returns to the choices and **Change bank** restores your search.

Open-Finance first checks the [directory included with your release](../../openfinance-ui/public/bank-directory.json). If it finds no match or the file is unavailable, your server checks the providers after you pause typing. Some providers receive your search term. Enter only a bank name or BIC. Keep bank logins, account numbers and setup tokens for the appropriate setup screen.

You can select a bank as soon as it appears. More providers may join the list while you compare them. For a local result, **Check other providers** appears when a relevant directory is partial and has no listing for the bank. This sends the selected bank’s name to those providers. **Try again** retries a failed lookup without losing the other results. **United States or Canada** means the provider does not identify a single country for this listing.

[Coverage varies by provider](../../scripts/bank-directory/README.md). Some providers limit live results by country or number of matches. If your bank is missing, try the regional name or select **Manual connection**. Verify support for your branch and account type before subscribing.

### Choose a provider

| Provider | How to connect |
| --- | --- |
| [Enable Banking](https://enablebanking.com/docs/api/quick-start/) | Register the exact **Return URL** shown in Open-Finance in your application. Enter its application ID and RSA private key in PEM format. **Verify bank** checks the current list for your bank’s country using your application. Confirm the bank or choose the correct branch, then authorize access. Return in the same browser tab to link accounts. |
| [Sophtron](https://sophtron.com/Manage/Developer) | Enter your Sophtron user ID and access key. Select **Verify bank**. Open-Finance uses the selected bank’s name to look up its current login options. Confirm the result or choose the correct institution, then sign in through Sophtron. Complete any verification steps. Open-Finance forwards the bank login and any answers to Sophtron without saving them. |
| SimpleFIN | Share the desired accounts in [Lunch Flow](https://www.lunchflow.app/docs/guides/destinations/simplefin-bridge), [BankSync](https://banksync.io/docs/integrations/simplefin-setup) or [SimpleFIN Bridge](https://beta-bridge.simplefin.org/simplefin/create). Generate a one-time **SimpleFIN setup token** and paste it here. The service that issued the token determines which accounts and dates are available. If a read fails after setup, try **Sync now** before generating another token. |

**Try it without a real bank.** In **Connect a bank**, select **Manual connection** and choose a provider.

- **Enable Banking** — Register a [sandbox application](https://enablebanking.com/docs/api/sandbox/) with **Account Information** enabled. Bank sync needs no payment settings. Enter the matching application ID and PEM file. For a test without a bank login, select **Finland**, choose **Find banks**, then select **Nordea**. Continue on Enable Banking and return in the same tab to link the sample accounts. If a sandbox bank returns a server error during authorization, select **Reconnect** to retry later or try another test bank. To use your own sample data, configure **Mock ASPSP** in the Enable Banking control panel and select it in Open-Finance.
- **Sophtron** — Enter your own [Sophtron user ID and access key](https://sophtron.com/Manage/Developer). Search for `Sophtron Bank`, select **Find banks**, then choose **Sophtron Bank NoMFA**. Enter `asdf` for both the [sample bank username and password](https://github.com/sophtron/ucw-app/blob/18a06e8a23375fdf5b3f3518413fdb4d425f1e9e/packages/utils-e2e/cypress/sophtron.ts). Leave the PIN blank. Choose **Connect** and wait for **Savings** and **Primary Checking**. The simulator can generate new transactions on each refresh, even for dates you already synced.
- **SimpleFIN Bridge** — Copy a fresh one-time demo token from the [SimpleFIN Bridge developer page](https://beta-bridge.simplefin.org/info/developers) and paste it into Open-Finance.

Link a sample account to a new test account. Leave daily checks off. Disconnect when finished. Any transactions you approve will stay in that test account.

### Link accounts

1. Choose an active, unlinked Open-Finance account in the same currency or select **Create a new account**. You can search existing accounts by name, type, institution or currency. Linking an existing account keeps its type. For a new account, check the suggested **Account type** and change it if needed.
2. For a new account, check **Institution**. Open-Finance suggests the bank reported for that account. If it’s missing from your list, the form tells you it will be added when you create the account. You can select a different institution or **No institution**. If the provider omits the bank name or several institutions match, choose one yourself. Linking an existing account keeps its institution unchanged.
3. Set **Import from**. The default is 30 days ago. You can request an earlier date. The bank determines how much history it returns.
4. Choose how transactions enter the ledger and select **Link and sync**. The option applies to all accounts on this connection. You can change it later on the provider’s tab.

**Sync result** shows how many new transactions the latest sync found. Each account’s review button shows how many transactions you can review, including any saved earlier. Automatically added transactions are marked as posted on the button. To see posted entries across all connections, select **View synced transactions** at the top of the page.

On **Accounts**, a gold cloud with sync arrows marks each linked account, even while the connection is paused. On a transaction, the same icon means the entry still needs confirmation. Hover over the icon, focus it with the keyboard, or tap it to see the **Bank sync** label.

Open the account and select **Manage connection** to go straight to its row on the provider’s tab. Select the account name in **Bank connections** or **Sync result** to return to its details. Unlinking the account or disconnecting the bank removes the account badge.

### Choose when to review

| Setting | What happens after a sync |
| --- | --- |
| **Automatically add to ledger** off (default) | New entries wait for approval. Select **Review transactions** on the bank connections or transactions page. Check categories and possible duplicates, change or remove rows, or **Save for later**. Approving adds the reviewed entries without a badge. |
| **Automatically add to ledger** on | Open-Finance runs the same import rules, duplicate checks and categorization, including AI categorization if enabled. It skips duplicates and rows excluded by rules. Posted transactions affect your balance immediately and show a **Bank sync** badge until you confirm them. |

While a batch is processing, select **View progress** beside its account in the sync result dialog or the provider tab. You can close the dialog and leave the page while Open-Finance finishes the import.

Turning on automatic posting leaves saved drafts untouched. Finish any outstanding review for the account first. Incomplete provider data or a failed import may require manual review. If the server stops during processing, an interrupted automatic batch returns to review after its one-hour reservation expires and the next background check runs.

Select **Review posted transactions** beside an account in **Sync result** or **Bank connections**. The review button in **Transactions** opens the same table across all accounts. These entries are already in your ledger. Edit a row, adjust its tags and splits, or select several rows to apply a change in bulk.

- **Save changes** updates the ledger and keeps the entries marked for review. Amount changes adjust your balance.
- **Confirm** saves all edits on the page and clears the **Bank sync** badge on the checked rows. With no rows checked, it confirms the rows shown by the current filter on this page. The button shows how many you’re confirming.

Confirmation alone leaves balances and reconciliation unchanged. **View synced transactions** opens the ledger, including confirmed entries. Subsequent syncs preserve your edits and skip previously dismissed entries.

In the provider tab, compare the first entry and the bank's balance timestamp with your ledger. **Difference** is the reported bank balance minus the Open-Finance balance. For example, a bank balance of €950 and a ledger of €1,000 give a difference of −€50. Check pending reviews, missing history and the opening balance.

Balances in **Link accounts** and **Bank connections** follow your currency display, number format and decimal preferences. If a conversion rate is unavailable, you’ll see the original currency. Open-Finance calculates the difference in the account currency before converting it for display. Review and edit amounts in the original currency, as you would for a file import.

Dates follow your date format. Open-Finance uses your reporting time zone to determine today’s date and display sync times, access expiry and balance timestamps. If you follow device time, background sync uses the last device time zone seen by the server. Booking dates and balances reported with only a date stay on the day supplied by the bank.

### First opening balance

When you create an account through **Link and sync**, the first complete sync estimates the balance at the start of your selected date. It subtracts the original net booked activity from the balance reported by the bank. For example, if the bank reports €950 after €100 in deposits and €150 in withdrawals, the estimated opening balance is €1,000. The date beside the bank balance tells you when the bank measured it.

With **Automatically add to ledger** on, a usable estimate is applied as part of the first import, even if the account has no booked transactions. Leave the option off to check the estimate before posting.

Check the estimate against your statement, especially when the bank limits the history it shares or omits the balance date. You can edit the amount, enter **0** to keep the current opening balance, or **Save for later**. Approving sets the opening balance and adds the reviewed transactions together. It creates no extra income or expense. Changes to transaction amounts and skipped rows remain visible as differences.

With automatic posting off, choose **Review opening balance** if there is a balance but no activity. An incomplete first read waits for a successful sync. If the balance is missing, covers a different period or includes activity in a different currency, you may only see the transactions.

Linking an existing account and running later syncs leave its opening balance unchanged. If you linked an account before opening balance reviews were added, **Review opening balance** may appear beside its balance difference. This one-time option is available for a zero opening balance with a single fully imported bank batch and no other activity. It uses the approved amounts. Verify the estimate before approving. Your existing transactions stay in place.

### Subsequent checks

Choose the **Enable Banking**, **Sophtron** or **SimpleFIN** tab to manage its connections. A dot marks a provider with items that need attention.

- Use **Sync now** in the connection header to check all linked accounts. The header shows the last full sync and its transaction count.
- Use the **Sync this account** icon next to **Unlink account** to check just one account. Its result appears on that row. This leaves other accounts and the next daily check unchanged.
- Turn on **Check once a day** to check all linked accounts in the background. OpenFinance checks for eligible connections every 15 minutes, starting 24 hours after the last full sync attempt. After a server restart, encrypted installations wait for you to unlock your data.

All three options use the connection’s **Automatically add to ledger** setting. Each account starts at the **Import from** date you chose. Subsequent checks include a seven-day overlap with the previous successful read to catch late bookings and skip transactions already seen. If a provider needs verification or renewed consent, return to **Bank connections**.

**Pause** stops checks. **Unlink account** removes one mapping. **Disconnect** removes the saved connection and its credentials. Your local accounts, posted transactions and outstanding reviews remain available. Revoke access at the provider as well.

---

## Balance History

Open-Finance automatically calculates your account balance based on the opening balance plus all recorded transactions. Your current balance and recent changes are visible on the account summary in the Dashboard.

---

## Closing & Reopening Accounts

You can close an account without losing its history:

- **Close:** Open the account → **Edit** → set status to **Closed**. The account is hidden from active views, but all transactions are preserved.
- **Reopen:** Edit the account again and set the status back to **Active**.
- **Permanent delete:** Use **Delete Account** in the account menu. This removes the account and all its transactions permanently and cannot be undone.

---

## Transfer Transactions

When you move money between two of your accounts, Open-Finance records a matched pair of transactions — a debit on the source and a credit on the destination. Both sides appear in their respective account ledgers and are linked together. Deleting one side automatically removes both.

---

## Related Pages

- [Transactions](transactions.md)
- [Import & Export](import-export.md)
- [Financial Institutions](institutions.md)
- [Dashboard](dashboard.md)
