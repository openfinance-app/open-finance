# Real Estate

← [Wiki Home](HOME.md)

---

## Overview

The Real Estate module goes beyond generic asset tracking to provide property-specific features: property type classification, value history, income/expense tracking, mortgage linkage, and investment simulations.

![Real Estate Portfolio](screenshots/real-estate.png)

---

## Adding and managing a property

Choose **Add Property**, then select the appropriate workflow:

- **Record a property I already own** creates an ownership record without moving money. Mortgage, rent, map coordinates and notes are optional.
- **Buy a property and record the payment** starts the property at its purchase price and calculates the cash contribution from the loan amount. Confirming saves the purchase and its funding together.
- **Plan a future property** records the project without adding it to current net worth.

Use the property's edit action to update its details. Open the property to record expenses under **Costs & payments** or manage loans under **Linked debt**. Transactions in **Costs & payments** open their transaction details. A shared loan can finance several assets; its allocation across all of them remains visible when editing links. Equity and ROI analysis have separate sections.

---

## Correcting ownership

- **Delete** removes a mistaken property, its linked asset and its valuations. Net worth is recalculated from acquisition, including previous years. A separately entered mortgage stays on record. Linked payments, financing draws, imported holdings or a sale can prevent deletion.
- **Archive** ends the property's contribution to net worth on the effective date. It keeps earlier ownership, valuations, payments and debt. If you received sale proceeds, record the sale. **Restore** includes the property again from today.
- **Undo purchase** reverses an eligible purchase together with its payment and financing. Review the effects in the property details before confirming. See [Operation History](history.md#undo-a-purchase).

To find a property hidden by an earlier version of Delete, choose **Filters → Status → Archived or sold**. Open the archived property and choose **Delete** to correct the entire history or **Restore** to resume ownership. Sold properties keep their sale record.

## Property Types

| Type        | Description                                     |
| ----------- | ----------------------------------------------- |
| Residential | Primary residence, rental apartment, house      |
| Commercial  | Office, retail, warehouse                       |
| Land        | Undeveloped land or plots                       |
| Mixed Use   | Properties combining residential and commercial |
| Industrial  | Factory, logistics, manufacturing               |

---

## Key Fields

| Field                 | Notes                                                  |
| --------------------- | ------------------------------------------------------ |
| Name                  | Property name or address                               |
| Property Type         | Choose from the types above                            |
| Purchase Price        | Original cost                                          |
| Current Value         | Calculated from the acquisition and Value history      |
| Purchase Date         | Acquisition date                                       |
| Location              | City / region / country                                |
| Surface Area          | In m² if applicable                                    |
| Income-Generating     | Whether the property produces rental income            |
| Monthly Rental Income | If income-generating, the monthly rent received        |
| Linked Asset          | Optional link to a portfolio asset of type Real Estate |
| Linked Liability      | Optional mortgage linked from the Liabilities module   |

---

## Property Value History

Open an owned property and choose **Value history → Add valuation**. Until you record a valuation, the opening value is the purchase price or, for a gift, the value received. Acquisition expenses affect returns separately. Editing the property’s name or other details keeps its valuation history intact.

- **Manual** records an appraisal for the whole property. It applies from the selected date until the next valuation. A manual entry also stops automatic updates from that date.
- **Automatic** follows published prices for existing homes. Review the estimate and expand the source to see its area, reference amount, index levels and publication date. There is no annual rate to set.

Choose a date from acquisition through today. A new entry for an existing date replaces that date’s valuation. Use the pencil to correct an entry inline or the bin to remove it. The chart, linked asset, equity, ROI and historical net worth follow the corrected dates. Sold properties keep a read-only history. Plans have no valuation until acquired.

If an older property has a current value different from its opening value and no dated history, Open Finance uses the property’s last update as the appraisal date. You can correct that date in **Value history**.

### How automatic estimates work

For homes valued in euros in France, Open Finance matches the address locally to a [Notaires–INSEE quarterly price index](https://www.insee.fr/fr/plan-du-site/famille-bdm/105071770). A postcode and country in the address help select the area. A regional or national average can differ from an appraisal of your own property. Use **Manual** for other property types or locations.

If you acquired the property before the index begins, record a manual appraisal within the covered period, then start automatic estimates on a later date. To delete the only appraisal that supports an automatic period, first add a replacement appraisal or remove that automatic period.

The estimate uses the last manual appraisal before the automatic entry, or the opening value. It multiplies that amount by the index for the latest available quarter divided by the index at the starting date. Each observation applies from the end of its quarter. The estimate can rise or fall and stays at the last available level between releases. For example, a €125,300 home in Lyon with a starting index of 125.3 is estimated at €130,400 when the index reaches 130.4.

Only increases explicitly recorded for improvements are added. A later manual appraisal includes earlier improvements, so they are not added a second time. Loans remain separate from the property value.

When an automatic valuation is active, the app checks for updated public data while you are signed in, at most once per day per server. The request retrieves all supported series together and sends no address or portfolio data. Offline, the app keeps the latest saved observations and ships with a reference catalogue for new estimates. Set `app.property-indices.online=false` to disable online updates.

---

## Investment Simulations

Use the simulation tool to model a purchase-or-rent scenario for a property.

**Inputs:**

- Purchase price or rental cost
- Down payment amount
- Mortgage rate and term
- Expected annual value appreciation (%)
- Monthly costs (insurance, maintenance, taxes)
- Expected rental yield if bought as an investment

**Outputs:**

- Break-even period (buy vs rent)
- Net present value of ownership over N years
- Total return on investment
- Month-by-month cash flow projection

Simulations are saved and can be revisited for comparison.

---

## Equity Calculation

For properties with linked debt, equity reflects the share of the outstanding debt allocated to the property.

> **Equity = Current Value − Allocated Outstanding Debt**

This feeds into the net-worth dashboard, where real estate equity is shown alongside your other assets.

---

## Real Estate Tools

The Real Estate module also includes specialized tools for analyzing property investments and market trends.

![Real Estate Tools](screenshots/real-estate-tools.png)

---

## Related Pages

- [Assets](assets.md)
- [Liabilities](liabilities.md)
- [Dashboard](dashboard.md)
