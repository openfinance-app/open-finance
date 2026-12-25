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

Serve Open-Finance over HTTPS. If you run Docker Compose on the same computer as your browser, follow the [local HTTPS setup](../../README.md#local-https) to enable `LOCALHOST_HTTPS_ENABLED=true`. Sign in over HTTPS before starting a connection.

In an installation with field encryption enabled, the user's existing encryption key protects the connection. In an installation without field encryption, generate a separate key with `openssl rand -hex 32`, set `BANK_SYNC_KEY` to that value in the server environment or Compose `.env`, and restart the service. Keep the key stable and separate from database backups. Losing it requires reconnecting. Bank connections are disabled in the shared demo.

### Find your bank

Select **Connect a bank**. On your first visit, the dialog opens automatically. If you already know which provider to use, select **Manual connection** to see all providers and go straight to setup. You can do this before typing or while search results are visible. **Back** returns to your search.

Enter only your bank’s name or BIC. Keep account numbers, login details and setup tokens out of the search field.

1. Search for your bank by name, abbreviation or BIC. You can find banks in other countries too.
2. Select your bank. Check the country, branch or sign-in domain if several results share a name.
3. Compare the available providers. Free options appear first. **Beta** indicates experimental support. Use the information icon to check when support was last verified.
4. Follow the selected provider’s instructions. **Back** returns to the choices and **Change bank** restores your search.

Select your bank as soon as it appears. If you see **Check other providers**, you can share the bank’s name with them to find more options. **Try again** keeps the results you already have.

If you can’t find your bank, try its regional name or select **Manual connection**. Check that the provider supports your branch and account type before subscribing.

### Choose a provider

| Provider | How to connect |
| --- | --- |
| [Enable Banking](https://enablebanking.com/docs/api/quick-start/) | Register the exact **Return URL** shown in Open-Finance. With local HTTPS, use `https://localhost:8080/bank-connections`. If your production application is inactive, [link your own accounts](https://enablebanking.com/docs/api/linked-accounts/) in Enable Banking first. Enter the application ID and RSA private key in PEM format in Open-Finance. Select **Verify bank**, confirm the bank or branch, then authorize access and return in the same browser tab. |
| [Sophtron](https://sophtron.com/Manage/Developer) | Enter your Sophtron user ID and access key. Select **Verify bank**. Open-Finance uses the selected bank’s name to look up its current login options. Confirm the result or choose the correct institution, then sign in through Sophtron. Complete any verification steps. Open-Finance forwards the bank login and any answers to Sophtron without saving them. |
| SimpleFIN | Share the desired accounts in [Lunch Flow](https://www.lunchflow.app/docs/guides/destinations/simplefin-bridge), [BankSync](https://banksync.io/docs/integrations/simplefin-setup) or [SimpleFIN Bridge](https://beta-bridge.simplefin.org/simplefin/create). Generate a one-time **SimpleFIN setup token** and paste it here. The service that issued the token determines which accounts and dates are available. If a read fails after setup, try **Sync now** before generating another token. |

**Try it without a real bank.** In **Connect a bank**, select **Manual connection** and choose a provider.

- **Enable Banking** — Register a [sandbox application](https://enablebanking.com/docs/api/sandbox/) with **Account Information** enabled. Bank sync needs no payment settings. Enter the matching application ID and PEM file. For a test without a bank login, select **Finland**, choose **Find banks**, then select **Nordea**. Continue on Enable Banking and return in the same tab to link the sample accounts. If a sandbox bank returns a server error during authorization, select **Reconnect** to retry later or try another test bank. To use your own sample data, configure **Mock ASPSP** in the Enable Banking control panel and select it in Open-Finance.
- **Sophtron** — Enter your own [Sophtron user ID and access key](https://sophtron.com/Manage/Developer). Search for `Sophtron Bank`, select **Find banks**, then choose **Sophtron Bank NoMFA**. Enter `asdf` for both the [sample bank username and password](https://github.com/sophtron/ucw-app/blob/18a06e8a23375fdf5b3f3518413fdb4d425f1e9e/packages/utils-e2e/cypress/sophtron.ts). Leave the PIN blank. Choose **Connect** and wait for **Savings** and **Primary Checking**. The simulator can generate new transactions on each refresh, even for dates you already synced.
- **SimpleFIN Bridge** — Copy a fresh one-time demo token from the [SimpleFIN Bridge developer page](https://beta-bridge.simplefin.org/info/developers) and paste it into Open-Finance.

Link a sample account to a new test account. Leave daily checks off. Disconnect when finished. Any transactions you post will stay in that test account.

### Link accounts

If the bank omits the account currency, sends an invalid code or uses the [`XXX` placeholder](https://enablebanking.com/docs/faq/#why-is-xxx-returned-as-the-currency-for-some-accounts), Open-Finance looks for a reliable currency code. With Enable Banking, it checks balances and then account details. With Sophtron, it checks the account list and individual account details. SimpleFIN Bridge, BankSync and Lunch Flow supply the currency in the account record. Open-Finance never infers it from your country, your base currency or a symbol such as `$`.

If you see **Currency unconfirmed**, check your bank statement and select **Choose currency**. **Link and sync** saves your choice for that account. If you’re unsure, leave it unlinked. Accounts reporting multiple currencies cannot be linked. You can still link the others.

1. Choose an active, unlinked Open-Finance account in the same currency or select **Create a new account**. You can search existing accounts by name, type, institution or currency. Linking an existing account keeps its type. For a new account, check the suggested **Account type** and change it if needed.
2. For a new account, check **Institution**. Open-Finance suggests the bank reported for that account. If it’s missing from your list, the form tells you it will be added when you create the account. You can select a different institution or **No institution**. If the provider omits the bank name or several institutions match, choose one yourself. Linking an existing account keeps its institution unchanged.
3. Set **Import from**. The default is 30 days ago. You can request an earlier date. The bank determines how much history it returns.
4. Choose how transactions enter the ledger and select **Link and sync**. The option applies to all accounts on this connection. You can change it later on the provider’s tab.

**Sync result** shows how many new transactions the latest sync found. Each account’s review button shows how many transactions you can review, including any saved earlier. Automatically added transactions are marked as posted on the button. To see posted entries across all connections, select **View synced transactions** at the top of the page.

If the bank later reports a different currency, Open-Finance pauses imports for that account and shows a warning. Other accounts continue syncing. Check your bank statement. If the bank corrects its data, sync again to pick up pending transactions. To correct your own choice, unlink the account and link it again in the right currency. Unlinking clears the saved choice and keeps transactions already posted.

On **Accounts**, a gold cloud with sync arrows marks each linked account, even while the connection is paused. On a transaction, the same icon means the entry still needs confirmation. Hover over the icon, focus it with the keyboard, or tap it to see the **Bank sync** label.

Open the account and select **Manage connection** to go straight to its row on the provider’s tab. Select the account name in **Bank connections** or **Sync result** to return to its details. Unlinking the account or disconnecting the bank removes the account badge.

### Choose when to review

| Setting | What happens after a sync |
| --- | --- |
| **Automatically add to ledger** off (default) | Select **Review transactions** on the bank connections or transactions page. Check categories and possible duplicates, edit or remove transactions, or **Save for later**. The **Post** button shows how many transactions will enter your ledger. Posted transactions need no further confirmation. |
| **Automatically add to ledger** on | Open-Finance runs the same import rules, duplicate checks and categorization, including AI categorization if enabled. It skips duplicates and rows excluded by rules. Posted transactions affect your balance immediately and show a **Bank sync** badge until you confirm them. |

To follow an import, select **View progress** beside the account in **Sync result** or on the provider tab. You can close the dialog and leave the page while the import finishes.

Turning on automatic posting keeps your saved reviews open. Finish them to resume automatic posting for those accounts. If an import is interrupted or bank information is incomplete, check **Bank connections** for transactions that need your review.

Select **Review posted transactions** beside an account in **Sync result** or **Bank connections**. The review button in **Transactions** opens the same table across all accounts. These entries are already in your ledger. Edit a row, adjust its tags and splits, or select several rows to apply a change in bulk.

- **Save changes** updates the ledger and keeps the entries marked for review. Amount changes adjust your balance.
- **Confirm** saves all edits on the page and clears the **Bank sync** badge on the checked rows. With no rows checked, it confirms the rows shown by the current filter on this page. The button shows how many you’re confirming.

Confirmation alone leaves balances and reconciliation unchanged. **View synced transactions** opens the ledger, including confirmed entries. Subsequent syncs preserve your edits and skip previously dismissed entries.

In the provider tab, compare the first entry and the bank's balance timestamp with your ledger. **Difference** is the reported bank balance minus the Open-Finance balance. For example, a bank balance of €950 and a ledger of €1,000 give a difference of −€50. Check pending reviews, missing history and the opening balance.

Balances in **Link accounts** and **Bank connections** follow your currency display, number format and decimal preferences. If a conversion rate is unavailable, you’ll see the original currency. Open-Finance calculates the difference in the account currency before converting it for display. Review and edit amounts in the original currency, as you would for a file import.

Dates follow your date format. Open-Finance uses your reporting time zone to determine today’s date and display sync times, access expiry and balance timestamps. If you follow device time, daily checks use your last known device time zone. Booking dates and balances reported with only a date stay on the day supplied by the bank.

### First opening balance

When you create an account through **Link and sync**, the first complete sync estimates the balance at the start of your selected date. It subtracts the original net booked activity from the balance reported by the bank. For example, if the bank reports €950 after €100 in deposits and €150 in withdrawals, the estimated opening balance is €1,000. The date beside the bank balance tells you when the bank measured it.

With **Automatically add to ledger** on, a usable estimate is applied as part of the first import, even if the account has no booked transactions. Leave the option off to check the estimate before posting.

Check the estimate against your statement, especially when the bank limits the history it shares or omits the balance date. You can edit the amount, enter **0** to keep the current opening balance, or **Save for later**. Selecting **Post** sets the opening balance and adds the reviewed transactions together. It creates no extra income or expense. Changes to transaction amounts and skipped rows remain visible as differences.

With automatic posting off, choose **Review opening balance** if there is a balance but no activity. An incomplete first read waits for a successful sync. If the balance is missing, covers a different period or includes activity in a different currency, you may only see the transactions.

Linking an existing account and running later syncs leave its opening balance unchanged. If you see **Review opening balance** beside a balance difference, check the estimate against your statement. Select **Set opening balance** to use it or **Dismiss estimate** to keep your current balance. Your existing transactions stay in place.

### Subsequent checks

Choose the **Enable Banking**, **Sophtron** or **SimpleFIN** tab to manage its connections. A dot marks a provider with items that need attention.

- Use **Sync now** in the connection header to check all linked accounts. The header shows the last full sync and its transaction count.
- Use the **Sync this account** icon next to **Unlink account** to check just one account. Its result appears on that row. This leaves other accounts and the next daily check unchanged.
- Turn on **Check once a day** to check all linked accounts in the background, starting 24 hours after the last full sync attempt. You may need to sign in again to unlock your data after a restart.

All three options use the connection’s **Automatically add to ledger** setting. Each account starts at the **Import from** date you chose. Subsequent checks include the previous seven days to catch late bookings and skip transactions already seen. If a provider needs verification or renewed consent, return to **Bank connections**.

**Pause** stops checks. **Unlink account** stops syncing that account. **Disconnect** removes the saved connection and its credentials. Your local accounts, posted transactions and outstanding reviews remain available. Revoke access at the provider as well.

---

## Balance History

Open-Finance automatically calculates your account balance based on the opening balance plus all recorded transactions. Your current balance and recent changes are visible on the account summary in the Dashboard.

---

## Closing or deleting an account

Use the three-dot menu on the account.

- **Close account** hides it from active views. Its balance still counts toward net worth, and all transactions stay on record. Filter by **Closed** and choose **Reopen account** to show it again.
- **Delete account** corrects a mistake when the account has no transactions. It removes the opening balance from net worth from the opening date. Eligible deletions can be undone in [Operation History](history.md).
- **Also delete all transactions permanently** opts into a separate purge. It removes the account and its transactions, affects both sides of transfers, and recalculates net worth. Operation History cannot reverse a purge. The same choice applies when deleting several accounts.

Resolve linked holdings, payments and financing before removing their account.

---

## Transfer Transactions

When you move money between two of your accounts, Open-Finance records a matched pair of transactions — a debit on the source and a credit on the destination. Both sides appear in their respective account ledgers and are linked together. Deleting one side automatically removes both.

---

## Related Pages

- [Transactions](transactions.md)
- [Import & Export](import-export.md)
- [Financial Institutions](institutions.md)
- [Dashboard](dashboard.md)
