# Import & Export

← [Wiki Home](HOME.md)

---

## Overview

Open-Finance can import transaction history from the most common bank export formats and export all your data in multiple formats for external analysis or migration.

![Import Transactions Interface](screenshots/import.png)

---

## Supported Import Formats

| Format | Extension | Notes                                      |
| ------ | --------- | ------------------------------------------ |
| OFX    | `.ofx`    | Open Financial Exchange — most banks       |
| QFX    | `.qfx`    | Quicken variant of OFX                     |
| QIF    | `.qif`    | Quicken Interchange Format — older format  |
| CSV    | `.csv`    | Comma-separated values — see headers below |

CSV column names include `date`, `amount`, `currency`, `payee`, `description`, `memo`, `category`, `referencenumber`, `account` and `tags`. The importer also recognises `notes` and `comment` as names for the memo.

### Statement text and categories

File imports and bank sync use the same mapping before applying [transaction rules](transaction-rules.md). A separate merchant stays in **Payee** and an explicit note stays in **Notes**.

For example, a bank may send `FACTURE CARTE DU 150126 GARAGE CENTRE 12,50EUR` in one field. With a matching €12.50 payment and no separate merchant or note, the preview shows `FACTURE CARTE` in **Description** and **Payee**, and `DU 150126 GARAGE CENTRE` in **Notes**. A different amount or currency stays in the notes. Unrecognised labels stay intact.

Use a full category path such as `Automobile:Entretien` in a file to select a specific branch. Suggestions from history and optional AI categorisation keep the full path so you can distinguish **Automobile > Entretien** from **Maison > Entretien**. You can change the suggestion before confirming.

---

## Import Process

### Step 1 — Select Your Files

Go to **Import → Import Transactions**. Select one or more bank export files in the file picker, or drag and drop them together. You can add or remove files before starting. Each file is validated separately against the supported formats and size limit.

Click **Start import** for multiple files, or **Upload File** for one file. Open-Finance uploads and parses every selected file in one import. It tries to match an account for each file and shows those matches together so you can override them before continuing.

### Step 2 — Review the Preview

One preview combines the transactions from all selected files. Each row shows:

- Parsed date, payee, description, amount and notes
- The category supplied by the file, assigned by a rule or suggested during import
- A **Duplicate** flag if the transaction appears to already exist in your account
- The source file and its selected account

You can adjust categories, exclude specific rows, or override duplicate flags before continuing.

### Step 3 — Confirm

Click **Confirm Import** to save the selected transactions to their accounts. Only the rows you approve are imported.

One confirmation imports the reviewed transactions from all selected files into their chosen accounts. Each file keeps its format-specific data, including currencies and opening balances. Cancelling cancels the entire unfinished import.

Once the files are uploaded and parsed, the combined import can be restored after navigating away or reloading the page.

---

## Duplicate Detection

The importer compares bank references from the same source when available. Otherwise, it checks the account, amount, date (within one day) and transaction text. When both entries have a dated card label, the importer also compares the purchase details so that two different shops can charge the same amount on the same day.

Flagged duplicates are highlighted in the preview. You can choose to skip them or import them anyway.

---

## Related Pages

- [Transactions](transactions.md)
- [Transaction Rules](transaction-rules.md)
- [Accounts](accounts.md)
- [Backup & Restore](backup-restore.md)
