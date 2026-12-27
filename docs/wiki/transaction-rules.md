# Transaction Rules Engine

← [Wiki Home](HOME.md)

---

## Overview

Transaction rules can categorise and tag transactions during file imports and bank sync. Open-Finance evaluates active rules in priority order and applies the first match.

![Transaction Rules Configuration](screenshots/transaction-rules.png)

---

## How Rules Work

Open-Finance prepares the [statement fields](import-export.md#statement-text-and-categories) before checking rules.

1. All conditions in the rule are checked (using AND or OR logic).
2. If the conditions match, the rule’s actions are applied.
3. If no rule matches and the source has no category, Open-Finance can suggest a category from transaction history.

---

## Rule Conditions

Each rule has one or more conditions. A condition tests a field against a value using an operator.

### Fields you can test

| Field            | What the rule checks                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| Description      | The statement description, the original combined card label when split, and the payee followed by the notes |
| Amount           | The absolute transaction amount                                                                             |
| Payee            | Payee name                                                                                                  |
| Notes            | Transaction notes                                                                                           |
| Transaction Type | Credit or debit                                                                                             |

During import, **Description contains** and **Description equals** can match any of those texts. **Does not contain** and **Does not equal** must hold for all of them. For example, a rule for `Description contains GARAGE` can match a bank statement even when the payee is `FACTURE CARTE`. To search only the merchant name or only the notes, choose **Payee** or **Notes**.

### Available operators

Text comparisons ignore case.

| Field                     | Operators                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| Description, Payee, Notes | Contains, Does not contain, Equals, Does not equal                                               |
| Amount                    | Equals, Does not equal, Greater than, Less than, Greater than or equal to, Less than or equal to |
| Transaction Type          | Equals, Does not equal                                                                           |

### Condition match mode

| Mode | Behaviour                                    |
| ---- | -------------------------------------------- |
| All  | All conditions must match (AND logic)        |
| Any  | At least one condition must match (OR logic) |

---

## Rule Actions

You can combine several actions in the same rule.

| Action           | Effect                                     |
| ---------------- | ------------------------------------------ |
| Set Category     | Assign the specified category              |
| Set Payee        | Assign the specified payee                 |
| Add Tag          | Append a tag to the transaction            |
| Set Notes        | Replace the notes and keep the description |
| Set Amount       | Replace the imported amount                |
| Add Split        | Allocate part of the amount to a category  |
| Skip Transaction | Exclude the transaction from the import    |

---

## Creating a Rule

Open **Transactions → Rules** and choose **Add Rule**.

1. Give the rule a **name**.
2. Set the **priority** (lower number = evaluated first).
3. Add one or more **conditions**.
4. Choose the **condition match** mode (All / Any).
5. Add one or more **actions**.
6. Toggle the rule **active**.

A rule named “Supermarket → Groceries” with the condition `Description contains LECLERC` and action `Set Category = Groceries` assigns matching purchases to Groceries.

---

## Enabling and Disabling Rules

Rules can be toggled on or off without deleting them. Use the toggle switch next to each rule in the rules list.

---

## Existing Transactions

Changing a rule leaves saved import reviews and posted transactions unchanged. You can review suggestions for missing categories and payees from [Notifications](notifications.md). When a posted transaction has a description, the Description condition uses that saved field.

---

## Related Pages

- [Transactions](transactions.md)
- [Categories](categories.md)
- [Payees](payees.md)
- [Import & Export](import-export.md)
