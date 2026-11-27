# Open-Finance — NG Personal Finance Manager

> **Local-first, privacy-focused personal finance application.**  
> Consolidates your assets, liabilities, and transactions in one secured dashboard.

![Open Finance Dashboard](docs/wiki/screenshots/hero.png)

[![Backend Test SQlite](https://github.com/openfinance-app/open-finance/actions/workflows/backend-sqlite.yml/badge.svg)](https://github.com/openfinance-app/open-finance/actions/workflows/backend-sqlite.yml)
[![Backend Test PostGre](https://github.com/openfinance-app/open-finance/actions/workflows/backend-postgres.yml/badge.svg)](https://github.com/openfinance-app/open-finance/actions/workflows/backend-postgres.yml)
[![Frontend Test](https://github.com/openfinance-app/open-finance/actions/workflows/frontend-ci.yml/badge.svg)](https://github.com/openfinance-app/open-finance/actions/workflows/frontend-ci.yml)
[![Release](https://img.shields.io/github/v/release/albilu/open-finance)](https://github.com/openfinance-app/open-finance/releases/latest)
[![GHCR Pulls](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fghcr-badge.elias.eu.org%2Fapi%2Fopenfinance-app%2Fopen-finance%2Fopen-finance&query=%24.downloadCountRaw&label=docker%20pulls&color=blue)](https://github.com/openfinance-app/open-finance/pkgs/container/open-finance)
[![License: ELv2](https://img.shields.io/badge/License-Elastic_v2-blue.svg)](LICENSE)

---

## Features

- **Core finance** — Accounts, transactions (splits, bulk edit, transfers), categories, payees, and financial institutions
- **Automation** — Recurring transactions, transaction rules, and smart auto-categorization
- **Budgets & planning** — Monthly/annual budgets with threshold alerts (75 / 90 / 100 %), plus loan, compound-interest, early-payoff, and FIRE / financial-freedom calculators
- **Assets, liabilities & real estate** — Portfolio tracking (stocks, ETFs, crypto, bonds, commodities, vehicles), loans/mortgages with amortization, and property management with investment simulations
- **Dashboard & reporting** — Net-worth summary, cashflow and Sankey diagrams, portfolio performance, global search
- **Operation history** — Undo/redo functionality
- **Import, export & backup** — QIF/OFX/QFX/CSV/JSON import with duplicate detection
- **File attachments** — Support for attaching files to transactions
- **AI & intelligence** — Financial assistant with Ollama, OpenAI, or a compatible endpoint, automated financial insights, and anomaly detection
- **Market data & news** — Live quotes and historical prices (Yahoo Finance), plus locale-aware financial news feeds
- **Privacy, security & i18n** — Local-first with encryption at rest, JWT authentication, multi-currency support, and English/French interface

Full feature User Guide → [Wiki](docs/wiki/HOME.md)

---

## Screenshots

Click any thumbnail below to view it full-size.

| Dashboard | Payees | Transactions |
| --- | --- | --- |
| [![Dashboard](docs/wiki/screenshots/dashboard.png)](docs/wiki/screenshots/dashboard.png) | [![Payees](docs/wiki/screenshots/payees.png)](docs/wiki/screenshots/payees.png) | [![Transactions](docs/wiki/screenshots/transactions.png)](docs/wiki/screenshots/transactions.png) |
| **Assets** | **Accounts** | **AI Assistant** |
| [![Assets](docs/wiki/screenshots/assets.png)](docs/wiki/screenshots/assets.png) | [![Accounts](docs/wiki/screenshots/accounts.png)](docs/wiki/screenshots/accounts.png) | [![AI Assistant](docs/wiki/screenshots/ai-assistant.png)](docs/wiki/screenshots/ai-assistant.png) |

More views — budgets, liabilities, real estate, calculators, categories, import, recurring transactions, and settings — in [`docs/wiki/screenshots/`](docs/wiki/screenshots/).

---

## Quick Start — Docker (Recommended)

Requires [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/).

```bash
git clone https://github.com/openfinance-app/open-finance.git
cd open-finance

cp .env.example .env

# Generate a secure JWT signing secret (required, min 32 chars)
JWT=$(openssl rand -hex 32) && sed -i.bak "s|^JWT_SECRET=.*|JWT_SECRET=${JWT}|" .env && rm .env.bak

docker compose up -d
# Open http://localhost:8080

# demo user: demo/demo123 or register a new account
```

The app container uses UTC by default. To use your local timezone, set `TZ=Europe/Paris`
(or another IANA timezone) in `.env`, then run `docker compose up -d app` to recreate it.
This sets the JVM timezone used for logs and server-local dates and times.

### Optional: With local AI assistant

To run the assistant locally with Ollama (~4.7GB image) and SearXNG, enable the `ai` profile.

```bash
docker compose --profile ai up -d
# Pull the model you want (default: qwen2.5:0.5b)
docker compose --profile ai exec ollama ollama pull qwen2.5:0.5b
# Open http://localhost:8080
```

### Use OpenAI or a compatible server

Set the provider in `.env` and run `docker compose up -d app`. This configuration applies to the whole installation. Use an API URL reachable from the app container and a model ID advertised by that server.

```dotenv
APPLICATION_AI_PROVIDER=openai
APPLICATION_AI_OPENAI_BASE_URL=http://model-server:8000/v1
APPLICATION_AI_OPENAI_MODEL=your-model-id
APPLICATION_AI_OPENAI_API_KEY=
```

Supply the server's API key if it requires bearer authentication. The app checks the model using `GET /models` and sends requests to `POST /chat/completions`. You can also enter the full Chat Completions URL. For a compatible Responses gateway, enter its full URL ending in `/responses`.

OF automatically uses the context window advertised for the selected model. For endpoints that omit the window, set `APPLICATION_AI_MAX_CONTEXT_TOKENS` in `.env` to the model’s supported capacity, for example `1000000` for a one-million-token deployment. The context window covers input and output together. OF also uses the advertised output limit, reducing it when the prompt needs more room. If output metadata is missing, OF uses the endpoint’s normal reply length unless you set a fallback with `APPLICATION_AI_MAX_OUTPUT_TOKENS`.

For OpenAI itself, leave `APPLICATION_AI_OPENAI_BASE_URL` empty and set your OpenAI key and model. This uses the Responses API with built-in web search for requests that need external sources.

External AI clients can connect to the authenticated, read-only MCP server at `/api/v1/mcp`. See [MCP tools and connection settings](docs/wiki/ai-assistant.md#connect-an-mcp-client).

_Bug reports and feature requests → [GitHub Issues](https://github.com/openfinance-app/open-finance/issues)_

---

## Development

The recommended setup uses the pre-configured **DevContainer** — includes Java 21, Maven, Node.js, SQLite, and all VS Code extensions, with zero manual installation.

**Requirements**: Docker + VS Code + [Dev Containers extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-containers)

```bash
git clone https://github.com/openfinance-app/open-finance.git
code open-finance
# F1 → "Dev Containers: Reopen in Container"

mvn spring-boot:run   # Backend
npm run dev           # Frontend

# Backend (from repo root)
mvn test
mvn clean test jacoco:report   # with coverage

# Frontend (from openfinance-ui/)
npm test
npm run type-check && npm run lint
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for architecture, API reference, coding standards, and how to submit changes.  
See [docs/SECURITY.md](docs/SECURITY.md) for encryption, authentication, and responsible disclosure.

---

## License

[Elastic License v2 (ELv2)](LICENSE) — free to self-host and modify.  
**Offering this software as a managed/hosted service to third parties requires a commercial license.**
