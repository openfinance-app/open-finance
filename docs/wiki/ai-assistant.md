# AI Assistant

← [Wiki Home](HOME.md)

---

## Overview

The AI Assistant is a conversational interface for asking natural language questions about your finances. It uses your actual financial data — accounts, transactions, budgets, assets — as context, so answers are specific to your situation.

Select **Open AI Assistant** (the speech bubble in the top bar) to open the **AI Financial Advisor**. On a wide screen, you can browse your records and chat side by side. On smaller screens the panel slides over the page.

![AI Financial Advisor beside a dashboard with example data](screenshots/ai-assistant.png)

---

## Getting Started

Type your question or select a suggested question to edit it before sending. Press **Enter** to send or **Shift+Enter** for a new line. Choose **Close chat** or press **Escape** while working in the panel. You can reopen it on another page and continue your draft.

**Hide amounts** in the top bar also hides conversation titles, messages and the draft. Select **Show amounts** to reveal them again.

Example questions you can ask:

- “How much did I spend on restaurants last month?”
- “Am I on track with my grocery budget?”
- “If I spent 10% less on restaurants, how much could I save?”
- “Which category had the highest spending in March?”

---

## AI Providers

Open-Finance supports two AI backends:

| Provider              | Description                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Ollama (local)**    | Runs the model locally by default. Live searches send the query to SearXNG and its configured search engines.                                    |
| **OpenAI or compatible server** | Sends the question and relevant financial context to the API endpoint configured for the installation. |

The active provider is configured by your administrator. See [Security Features](security-features.md) for privacy considerations when using OpenAI.

---

## Conversations

Each chat session is stored as a separate conversation. You can maintain multiple independent conversations — for example, one for retirement planning and another for monthly budget analysis.

- Select **New Conversation** (+) to start fresh.
- Choose a saved conversation from **Conversation history** at the top of the panel.
- To delete a conversation, select it and choose **Delete conversation** (the trash icon).

If the assistant is offline, you can still read saved conversations. Choose **Retry Connection** to check whether the service is available again.

---

While a reply is being prepared, open the activity line to follow its financial lookups. Afterward, select **Answer activity** above the reply to see the tools used, their stated purpose, the periods consulted and any unavailable results. Providers that supply public reasoning summaries can show them here too. The activity is saved with the reply and follows the same visibility setting as the conversation.

## What the Assistant Knows

You can start with a suggested question or write your own. Follow-ups in the same conversation can refer to earlier questions, answers and plans. For example, after asking where your money went this month, you can ask “Which of those expenses could I reduce?” or “What about last month?”

The four suggested questions are editable prompts. The configured model can answer directly or call read-only tools, inspect their results and make further lookups before replying. For example, it can fetch March and April grocery totals separately, or read a saved alert, identify a merchant and then check that merchant’s recurring bills. After a native tool lookup, the model checks which sources it actually read and can fetch evidence for a missing part of the question. Recent conversation turns remain available for follow-up questions.

### Web search

You can ask about any topic. For “I owe €180,000 at 4.2%. How do I compare with 20-year mortgage rates in France?”, the assistant can search for `20-year mortgage rates France` and use your figures afterwards. The assistant drafts the initial public query from the current question alone. It can use a bank or product you explicitly name as the public search target.

For “What rate does my bank offer?”, the assistant can look up the lender in your records. Before sending a query that relies on those records, chat shows you the proposed terms. You can edit the terms before approving. **Accept once** runs that search and asks again before sending new terms. **Accept for this question** also allows the assistant to run related searches while answering this question. **Skip** finishes the answer using the information already available. Expand answer activity to see each lookup and its progress. The final answer cites the sources it uses. A hosted search provider may reformulate them. If hosted search is slow or unavailable, Open-Finance can submit the same terms to SearXNG.

Under **Settings → General**, enable **Ask before web research** to approve the starting terms for each question. This is the way to check sensitive details you type yourself, which automatic filtering can miss. The setting also pauses background web searches. With automatic searches enabled, background insights use general public research queries. Your bills, merchants, balances and country settings stay out of those queries. A remote conversation model still receives relevant records when analyzing results.


Open-Finance uses native function calling with Ollama, OpenAI Chat Completions and OpenAI Responses when supported. When the model returns text without a native call, it checks the question and the records collected so far and selects any further lookups using structured JSON. The same lookup flow is available on endpoints that reject native tools. The model writes the final chat reply in a separate request with access to the collected records and conversation history. Each turn shares the installation’s request timeout and allows up to 12 tool calls by default. Administrators can set `APPLICATION_AI_MAX_TOOL_CALLS` in the deployment environment. If a lookup limit is reached, the assistant receives the results collected so far and is asked to identify any gaps.

The records include dated income and expenses, category spending, active budgets, holdings and debts. Active accounts include their native balances and the base-currency valuations used by the Accounts page. Highest and lowest positions are labeled when all active accounts can be compared. Historical spending uses transaction-date conversions.

OF reads the selected model’s context window from the configured endpoint and reserves room for the reply. Ollama reports the loaded window, or model settings when the model is unloaded. OpenAI-compatible servers can report a window in their model list or model details. If the endpoint omits it or is unavailable, OF uses `APPLICATION_AI_MAX_CONTEXT_TOKENS` when set. The fallback defaults to 128,000 tokens for OpenAI-compatible endpoints and 8,192 for Ollama.

OF discovers the reply limit independently, including Ollama’s `num_predict` setting. OF reserves up to 2,048 tokens while packing the conversation. Short requests can use the full advertised output allowance. For longer requests OF fits the allowance to the space left by the estimated input, including tool results. When no output limit is published, set `APPLICATION_AI_MAX_OUTPUT_TOKENS` for an explicit fallback or leave it unset to use the endpoint’s default.

The model receives as many complete records and recent turns as its context window permits. Historical cash flows are dated separately from current balances. Amounts in assistant replies use your current currency display mode, number format and decimal places, including when you reopen a saved conversation.

---

## Connect an MCP client

The built-in assistant and external Model Context Protocol clients can query the same ten read-only tools. The model chooses a tool using its description and supplies any reporting dates or entity name. The server returns dated records as readable text and structured facts with exact decimal amounts and currency codes. The built-in assistant calls the tool handlers directly. External clients discover them with `tools/list` and invoke them with `tools/call`. See the [MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).

| Tool | Records |
| --- | --- |
| `accounts` | Account balances, institution, cash and holdings. Active accounts include comparable rankings and available versus locked capital. Use `status` to request closed accounts or all accounts. |
| `spending` | Dated income, expenses, cash flow, category totals and ranked merchants. Supply an account ID to scope spending or a partial merchant name to find matches. |
| `budgets` | Current allowance, rollover, progress and status, or the actual budget windows overlapping a requested period. |
| `transactions` | Paginated transaction search with transfer directions and accounts, categories, split lines, notes, tags and reconciliation. Filters include account, category, amount, linked records and transaction type. |
| `holdings` | Current holdings with quantity, price, purchase cost and gains, property equity and rent, and outstanding debts. Each loan’s payment record gives its current monthly amount including insurance, contractual minimum before insurance, and principal repayment start date when available. |
| `insights` | Localized saved alerts with priority, date and dismissal status. Defaults to active alerts. |
| `recurring_bills` | Active expense schedules, native and monthly amounts, and upcoming occurrences within a requested range. Set `type` to `income`, `transfer` or `all` to include other schedules. |
| `overview` | Current financial summary, or cash flow and closing net worth for a past period. The result identifies reconstructed closing values. |
| `financial_history` | Dated net worth and monthly cash flow. Missing month starts and period boundaries are reconstructed from recorded positions and prices. Reconstructed points are marked. Supply an account ID or name for its historical closing cash balances. |
| `property_portfolio` | Current properties with linked mortgage balances and monthly payments, equity, rent and yield, plus investment holdings, allocation, cost basis and unrealized gains. Historical portfolio returns are unavailable. |

Transaction searches return 10 postings by default. Pass `size` (1–100) and a zero-based `page`, and follow `structuredContent.page.nextPage` while it has a value. The total counts postings, including each matching leg of a transfer. Use `subject` for a keyword search in descriptions, notes and payees. Omit the period for the current month to date, or pass `"period":"all"` to search all dates. For example, `{"subject":"insurance","period":"all","size":20,"page":0}` returns the first page of matches.

In your MCP client, add a **Streamable HTTP** server at `https://YOUR-OPEN-FINANCE-HOST/api/v1/mcp`. Configure the following headers on the **client** using credentials from the Open-Finance login response. The client needs to support custom request headers.

| HTTP header | Value |
| --- | --- |
| `Authorization` | `Bearer <token>` |
| `X-Encryption-Session` | The opaque `encryptionKey` from that same login when encryption is enabled |

These are your ordinary Open-Finance session credentials. Use a trusted client, keep the values in its secret store, and refresh them when the session expires. The built-in assistant uses the existing web session automatically.

For example, after initialization a client can call `spending` with `{"period":"2026-03-01/2026-03-31","subject":"Groceries"}`. A calendar month can also be supplied directly, for example `{"month":"2026-03","subject":"Groceries"}`. Omitting the period selects the current month to date for spending and transactions, and the current active alerts and recurring expenses for insights and recurring bills. Each call reads the signed-in user's ledger. External clients can call several tools in succession to compare periods or explore results. The endpoint works independently of the installation’s configured AI provider.

---

## Privacy

The default Ollama deployment processes chat on your server. With the OpenAI provider, the configured endpoint receives the question, relevant financial facts, and recent conversation history. The default endpoint belongs to OpenAI. Administrators can select a different server in the [deployment configuration](../../README.md#use-openai-or-a-compatible-server).

---

## Related Pages

- [Financial Insights](insights.md)
- [Anomaly Detection](anomaly-detection.md)
- [Security Features](security-features.md)
