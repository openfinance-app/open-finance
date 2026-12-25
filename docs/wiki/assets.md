# Asset Management

← [Wiki Home](HOME.md)

---

## Overview

The Asset module tracks your investment portfolio — stocks, ETFs, mutual funds, bonds, cryptocurrencies, commodities, real estate investments, vehicles, jewellery, and collectibles. Live market prices are fetched automatically for investments with a ticker symbol.

![Investment Assets Portfolio](screenshots/assets.png)

---

## Managing belongings and investments

Use **All assets**, **Physical assets**, or **Investments** to choose what you want to manage. Filtering applies before pagination, and the summary follows the selected group. Use the sidebar to open Real Estate or Liabilities.

**Add Asset** starts with a choice of physical item, investment, or property. Physical items start with a quantity of one. Enter the purchase price per item and the purchase date. Brand, condition, warranty, account and notes are optional. Recording something you already own leaves account balances unchanged. Planned items have a current value of zero until acquired.

Open an item to manage its value, costs and financing.

- **Value history → Add valuation** records an estimate for a specific date or switches the valuation method from that date.
- **Costs → Add cost** records maintenance or an improvement. Choose the paying account and enter the amount and date. Maintenance leaves cost basis and value unchanged. Improvements increase cost basis. Only the separate value increase you enter affects the estimate. If the payment already exists in Transactions, edit it to link the item.
- **Linked debt → Link a loan** to select an existing loan or create one. The current item is preselected and receives the unallocated share. Other assets financed by the same loan stay visible, and the total cannot exceed 100%. “Security only” records collateral without allocating debt.

Properties shown in the asset list open their property record for management.

---

## Removing an item

- **Delete** removes a mistaken asset and its valuations. Net worth is recalculated from the acquisition date. Resolve linked trades, payments or financing first. Use **Archive** to keep an imported holding and its ledger.
- **Archive** hides the item from the active list. It keeps its value in net worth while you own it. To show it again, select **Filters → Status → Archived** and choose **Restore**. Restore an archived purchase plan before completing it. Record a sale when you sell an item.
- **Undo purchase** reverses an eligible purchase, including its payment and financing. The confirmation explains what will be removed and what will stay. See [Operation History](history.md#undo-a-purchase).

## Asset Types

| Type        | Examples                            |
| ----------- | ----------------------------------- |
| Stock       | AAPL, MSFT, GOOGL                   |
| ETF         | SPY, QQQ, VTI                       |
| Mutual Fund | VFIAX, FXAIX                        |
| Bond        | US Treasury bonds, corporate bonds  |
| Crypto      | BTC, ETH                            |
| Commodity   | Gold, Silver, Oil                   |
| Real Estate | REITs, rental property shares       |
| Vehicle     | Cars, motorcycles, boats            |
| Jewelry     | Watches, rings, gemstones           |
| Electronics | Phones, laptops, cameras            |
| Furniture   | Tables, sofas, bookcases            |
| Collectible | Art, antiques, coins, trading cards |
| Other       | Anything else                       |

---

## Valuing a physical item

New purchases start at the purchase price per item multiplied by the quantity. A gift starts at the total value received, or zero if you leave that amount blank. **Value history** shows this starting value on the chart. The list of recorded valuations stays empty until you add one.

Open **Value history → Add valuation** to choose a date and a method. **Manual** sets the total for all units on that date. It stays in effect until the next valuation or an improvement that adds value.

**Automatic** updates the total daily. Select it to preview the estimate before saving. The app uses the last manual valuation **before** the switch, or the acquisition value if there is no earlier valuation. An appraisal updates the price while the item keeps its age. If you enter a resale quote today and want to depreciate from it, keep that manual entry and start Automatic on a later date.

The value falls faster early in ownership and more slowly later. For example, take a €26,000 vehicle acquired on 20 January 2018 in excellent condition. With no appraisal, the estimate on 25 December 2026 is €9,627.07. If you valued it at €15,000 the day before, the same method gives €14,997.10. Keeping **Manual** leaves it at €15,000.

Expand **How is this estimated?** in **Value history** to see the starting amount, depreciation and any additional value from improvements. A known improvement already covered by an appraisal is counted once. The estimate uses no live listings, mileage or local resale prices. Use a manual valuation when you have a better figure.

### Recording and correcting past values

Open a physical item and select **Value history**. The tabs and asset actions remain visible as you scroll through the chart and entries.

- **Add valuation** accepts dates from acquisition through today. A manual entry is the **total for all units** in the item’s currency. Zero is allowed. An automatic entry needs only a start date.
- Use the **pencil** on a row to change the date, method or manual amount in place. Select **Save changes**. To avoid overwriting a different row, move the entry to an unused date.
- Use the **trash icon on the row** and confirm **Delete valuation**. The previous valuation then covers that period. Before the first valuation, the purchase or received value applies plus any recorded increases from improvements. The **Delete** button in the footer applies to the whole asset.
- One valuation applies per day. Adding an entry on an occupied date replaces that day's valuation. Editing or deleting a manual entry also updates any estimates based on it. A later manual valuation stays independent.
- **History** lets you undo and redo changes. If a date was corrected several times, deleting it removes that date from the chart. Undo restores the latest correction.

To apply automatic depreciation from the start, select the acquisition date as the effective date in **Value history**.

Use **Edit** to correct item details. If you correct the quantity, the purchase total changes and any manual appraisal keeps its recorded total. Changes to acquisition details or condition can affect automatic estimates.

Previously saved schedules retain their calculation. Sold items keep a read-only history. Valuations never create payments or change a linked loan balance.

### How the estimate works

The acquisition amount is unit price times quantity, plus the total value received for a gift. Age is measured in years since acquisition, including the fraction of the current year based on actual calendar days. With a known amount at age `a`, the estimate at age `b` is `amount × (H + a) / (H + b)`. `H` is the number of years it takes the original amount to halve at typical wear.

Open Finance assumes five years for vehicles, one and a half for electronics and four for furniture. These are broad modeling assumptions. For context, [AA Cars](https://www.theaa.com/cars/advice/selling-a-car/how-much-do-cars-depreciate-every-year) describes faster losses in the first few years. A [European car study by ERM for BEUC](https://www.beuc.eu/sites/default/files/publications/BEUC-X-2025-079%20TCO%20Study_Automotive%20Dialogue_Technical%20Report.pdf#page=50) uses a nine-year diesel resale scenario of 37% of list price. [Research on used phones](https://onlinelibrary.wiley.com/doi/full/10.1111/jiec.13119) illustrates why electronics have a shorter estimate. Jewellery and collectibles retain the last known amount because age alone is a poor guide to their value.

Optional **Condition** adjusts the time to halve. New extends it by 10% and Excellent by 5%. Fair shortens it by 10% and Poor by 20%. Good and a blank selection use typical wear. The price on the starting day stays unchanged. **Useful life** is a planning field only.

---

## Key Fields

| Field          | Notes                                          |
| -------------- | ---------------------------------------------- |
| Name           | A label for this asset                         |
| Symbol         | Ticker (e.g., AAPL) for market-tracked assets  |
| Type           | Choose from the asset types above              |
| Quantity       | Number of units or shares                      |
| Purchase Price | Cost per unit when you bought it               |
| Current Price  | Market price per unit for investments          |
| Currency       | Currency of both prices (e.g. EUR for a BTC purchase priced in euros) |
| Purchase Date  | Used to calculate gain/loss and holding period |
| Notes          | Optional free-text notes                       |

---

## Live Price Updates

For investments with a ticker symbol, the shipped configuration refreshes current market prices hourly, including weekends. You can also trigger an immediate refresh using **Refresh Prices** on the Assets page. The administrator can change the schedule; encrypted accounts require a cached encryption key from a recent login.

The detail chart shows daily prices per unit in its displayed currency, converted with the exchange rate for each date. A historical closing price can differ from the latest quote, and today's daily candle can still change. Missing market data or exchange rates are shown as unavailable.

See [Market Data](market-data.md) for details on supported symbols and price sources.

---

## Portfolio Metrics

The dashboard provides several portfolio views:

- **Asset Allocation** — breakdown by asset type (pie chart) with total portfolio value and unrealised gain/loss per asset.
- **Portfolio Performance** — time-weighted and money-weighted returns over a selected period.

---

## Related Pages

- [Market Data](market-data.md)
- [Real Estate](real-estate.md)
- [Dashboard](dashboard.md)
