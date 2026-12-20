<h1 align="center">
  <img src="openfinance-ui/public/favicon.svg" width="24" height="24" alt="">
  OpenFinance
</h1>

<p align="center">
  <strong>Self-hosted personal finance.</strong> Track spending, investments and net worth in one dashboard.
</p>

<p align="center">
  <a href="https://demo-demo-71f67bda.up.railway.app/"><strong>Live demo</strong></a> ·
  <a href="#features-and-screenshots">Features</a> ·
  <a href="#run-with-docker">Quick start</a>
</p>

<a href="docs/wiki/screenshots/hero.png">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/wiki/screenshots/hero-mobile.png">
    <img src="docs/wiki/screenshots/hero.png" width="100%" alt="OpenFinance dashboard with a year of net worth history, budget progress, investment allocation and recent purchases">
  </picture>
</a>

<p align="center">
  <sub>Sample data · <a href="docs/wiki/demo/demo-tour.mp4">Video tour</a> · <a href="docs/wiki/HOME.md">User guide</a></sub>
</p>

## Features and screenshots

### Bank sync and transactions

[Find your bank](docs/wiki/accounts.md#bank-connections) by name or BIC. Connect through Enable Banking, Sophtron or SimpleFIN for read-only access to balances and transactions. Review transactions before posting, or post automatically and check them later.

<p align="center">
  <a href="docs/wiki/screenshots/bank-search.png"><img src="docs/wiki/screenshots/bank-search.png" width="390" alt="Bank search with suggested banks and a manual connection option"></a>
  <a href="docs/wiki/screenshots/recent-transactions.png"><img src="docs/wiki/screenshots/recent-transactions.png" width="390" alt="Recent transactions showing merchants, categories, dates and amounts"></a>
</p>

- **Import statements** from CSV, OFX, QFX or QIF files and [check for duplicates](docs/wiki/import-export.md) before saving.
- **Record transfers** between accounts, [split purchases](docs/wiki/transactions.md) across categories, attach receipts and edit transactions in bulk.
- **Automate routine entries** with [category rules](docs/wiki/transaction-rules.md) and [recurring bills](docs/wiki/recurring-transactions.md).

Bank sync is disabled in the shared demo.

### Cash flow and budgets

Follow your income through the [Sankey diagram](docs/wiki/dashboard.md#cash-flow-sankey-diagram) to see what you spent and what you kept. Select **Groceries** on the dashboard to see the purchases behind the total.

[![Cash flow diagram showing €64,134.60 in income, €21,969.40 in expenses and a €42,165.20 surplus over 365 days](docs/wiki/screenshots/cash-flow.png)](docs/wiki/screenshots/cash-flow.png)

Set monthly, quarterly or annual [budgets](docs/wiki/budgets.md) by category. Get [alerts](docs/wiki/budget-alerts.md) at 75%, 90% and 100% of each limit.

### Investments, property and loans

See how much of your [portfolio](docs/wiki/assets.md) is in stocks, ETFs, crypto and other holdings. Track [market prices](docs/wiki/market-data.md) across currencies and compare monthly debt payments with your income.

<p align="center">
  <a href="docs/wiki/screenshots/asset-allocation.png"><img src="docs/wiki/screenshots/asset-allocation.png" width="390" alt="Investment allocation by asset class, with stocks making up 55.3% of the sample portfolio"></a>
  <a href="docs/wiki/screenshots/borrowing-capacity.png"><img src="docs/wiki/screenshots/borrowing-capacity.png" width="390" alt="Borrowing estimate with monthly income, debt payments and the debt-to-income ratio"></a>
</p>

- **Compare buying with renting.** Track [property values, rent and expenses](docs/wiki/real-estate.md) and link a mortgage.
- **Plan loan payments.** Follow an [amortization schedule](docs/wiki/liabilities.md#amortization-schedule) or calculate how much interest an [early payoff](docs/wiki/calculators.md#early-payoff-calculator) could save.
- **Plan for retirement.** Model [compound growth](docs/wiki/calculators.md#compound-interest-calculator) and [estimate how long your savings could last](docs/wiki/calculators.md#fire--financial-freedom-calculator).

### Search, backups and optional AI

Work in English or French and keep accounts in multiple currencies. [Search across accounts](docs/wiki/search.md), [undo recent changes](docs/wiki/history.md), [export records](docs/wiki/import-export.md) and [back up your data](docs/wiki/backup-restore.md).

The optional [AI assistant](docs/wiki/ai-assistant.md) can answer questions such as *“How much did I spend on dining out last month?”* Explore [financial insights](docs/wiki/insights.md), [unusual transactions](docs/wiki/anomaly-detection.md) and [financial news](docs/wiki/news.md).

<details>
<summary><strong>More screenshots</strong> · Accounts, payees, real estate, calculators, imports and AI</summary>

| Accounts | Payees |
| --- | --- |
| [![Accounts and balances](docs/wiki/screenshots/accounts.png)](docs/wiki/screenshots/accounts.png) | [![Payee directory with merchant logos](docs/wiki/screenshots/payees.png)](docs/wiki/screenshots/payees.png) |
| **Real estate** | **Compound interest** |
| [![Property portfolio](docs/wiki/screenshots/real-estate.png)](docs/wiki/screenshots/real-estate.png) | [![Compound interest calculator](docs/wiki/screenshots/compound-interest.png)](docs/wiki/screenshots/compound-interest.png) |
| **Statement import** | **AI assistant** |
| [![Statement import options](docs/wiki/screenshots/import.png)](docs/wiki/screenshots/import.png) | [![AI assistant with suggested questions](docs/wiki/screenshots/ai-assistant.png)](docs/wiki/screenshots/ai-assistant.png) |

[Browse all screenshots](docs/wiki/screenshots/)

</details>

## Run with Docker

[![Latest release](https://img.shields.io/github/v/release/openfinance-app/open-finance)](https://github.com/openfinance-app/open-finance/releases/latest)
[![Container pulls](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fghcr-badge.elias.eu.org%2Fapi%2Fopenfinance-app%2Fopen-finance%2Fopen-finance&query=%24.downloadCountRaw&label=docker%20pulls&color=blue)](https://github.com/openfinance-app/open-finance/pkgs/container/open-finance)

You’ll need Git, [Docker](https://docs.docker.com/get-docker/) with [Compose](https://docs.docker.com/compose/), and OpenSSL. Run these commands in a Unix shell to create a configuration with separate keys for sign-in and bank sync. An existing `.env` stays untouched.

```bash
git clone https://github.com/openfinance-app/open-finance.git
cd open-finance

if [ ! -e .env ]; then
  (
    umask 077
    jwt=$(openssl rand -hex 32) &&
    bank=$(openssl rand -hex 32) &&
    sed -e "s/^JWT_SECRET=.*/JWT_SECRET=$jwt/" \
        -e "s/^BANK_SYNC_KEY=.*/BANK_SYNC_KEY=$bank/" .env.example > .env
  )
fi
```

**Before first launch**, decide whether to encrypt financial fields and attachments. Encryption is off by default. To turn it on, set `APPLICATION_ENCRYPTION_ENABLED=true` in `.env` and keep your master password safe. See the [security guide](docs/SECURITY.md) for details.

```bash
docker compose up -d
```

Open [localhost:8080](http://localhost:8080) and select **Create one** to register. For [bank sync](docs/wiki/accounts.md#before-connecting), set up HTTPS before signing in.

### Local HTTPS

Docker Compose uses HTTP by default. If your browser and Docker run on the same computer, you can enable HTTPS on port 8080. For a remote server or an existing HTTPS reverse proxy, leave `LOCALHOST_HTTPS_ENABLED=false` and use your server's HTTPS address.

If you download [docker-compose.yml](docker-compose.yml) separately, also copy the [docker/https/](docker/https/) directory. Compose reads `modes.yml` even with HTTPS off.

1. Install [mkcert](https://github.com/FiloSottile/mkcert#installation) on the computer running your browser. On Debian-based systems with both packages available, run `sudo apt install mkcert libnss3-tools`. As your regular user, install the local certificate authority and create a certificate for localhost. Keep the CA's private key on this computer.

   ```bash
   mkcert -install
   tls="$HOME/.config/open-finance/tls"
   mkdir -p "$tls"
   mkcert -cert-file "$tls/localhost.pem" -key-file "$tls/localhost-key.pem" localhost 127.0.0.1 ::1
   ```

   If you already have a trusted localhost certificate, use the same two filenames and set `LOCALHOST_HTTPS_CERT_DIR` in `.env` to their absolute directory. Keep these files separate from your bank's signing key.

2. Set `LOCALHOST_HTTPS_ENABLED=true` in your existing `.env` and run `docker compose up -d`. Compose starts Nginx on `127.0.0.1:8080` and keeps the app's HTTP port inside Docker.
3. Restart your browser and open [https://localhost:8080](https://localhost:8080). Your old HTTP bookmark also redirects there. Check that the browser trusts the certificate, then sign in again. For Enable Banking, register `https://localhost:8080/bank-connections` and finish authorization in the same tab.

To switch back, set `LOCALHOST_HTTPS_ENABLED=false` and run `docker compose up -d` again. This removes the proxy and restores the original HTTP port mapping. Both modes use the same data volumes.

<details>
<summary><strong>Optional settings</strong> · Time zone, Skrooge imports and AI</summary>

The server uses UTC by default. To change it, set `TZ=Europe/Paris` or another IANA time zone in `.env`. To import Skrooge JSON files, set `APPLICATION_IMPORT_SKROOGE_JSON_ENABLED=true`. Apply changes with `docker compose up -d app`.

### Run the assistant locally

The `ai` profile starts Ollama and SearXNG. Pull the model named by `APPLICATION_AI_OLLAMA_MODEL` in `.env`. The [example configuration](.env.example) uses `llama3.2:3b`.

```bash
docker compose --profile ai up -d
docker compose --profile ai exec ollama ollama pull llama3.2:3b
```

### Use OpenAI or a compatible server

Set the provider for the installation in `.env` and run `docker compose up -d app`. Use an endpoint reachable from the app container, the model ID it offers and an API key if required. The selected provider receives your questions and relevant financial information.

```dotenv
APPLICATION_AI_PROVIDER=openai
APPLICATION_AI_OPENAI_BASE_URL=http://model-server:8000/v1
APPLICATION_AI_OPENAI_MODEL=your-model-id
APPLICATION_AI_OPENAI_API_KEY=
```

</details>

## Development

[![SQLite tests](https://github.com/openfinance-app/open-finance/actions/workflows/backend-sqlite.yml/badge.svg)](https://github.com/openfinance-app/open-finance/actions/workflows/backend-sqlite.yml)
[![PostgreSQL tests](https://github.com/openfinance-app/open-finance/actions/workflows/backend-postgres.yml/badge.svg)](https://github.com/openfinance-app/open-finance/actions/workflows/backend-postgres.yml)
[![Frontend tests](https://github.com/openfinance-app/open-finance/actions/workflows/frontend-ci.yml/badge.svg)](https://github.com/openfinance-app/open-finance/actions/workflows/frontend-ci.yml)

Open the repository in VS Code with Docker and the [Dev Containers extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-containers). Choose **Dev Containers: Reopen in Container**. The [development container](.devcontainer/README.md) includes Java 21, Maven, Node.js and SQLite.

<details>
<summary><strong>Run the app and tests from source</strong></summary>

Start the backend from the repository root and the frontend in a second terminal.

```bash
# Backend
mvn spring-boot:run

# Frontend, in a separate terminal
cd openfinance-ui
npm run dev
```

Run the checks from the repository root.

```bash
mvn test
mvn clean test jacoco:report
cd openfinance-ui
npm test
npm run type-check && npm run lint
```

</details>

[Contributing guide](CONTRIBUTING.md) · [Report a bug or request a feature](https://github.com/openfinance-app/open-finance/issues) · [Report a security issue](docs/SECURITY.md)

## License

[![Elastic License v2](https://img.shields.io/badge/License-Elastic_v2-blue.svg)](LICENSE)

[Elastic License v2 (ELv2)](LICENSE). Free to self-host and modify. Offering OpenFinance as a managed or hosted service to third parties requires a commercial license.
