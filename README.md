# Win By Two (WB2)

Local fitness tracker and query UI combining **Fitbod MCP** and the **Google Health API**.

## Overview

- **Fitbod MCP (`fitbod`):** Natural-language Q&A over workout history, exercise progress, personal records, muscle balance, and training reviews.
- **Google Health API:** Local access to Fitbit and Google Health metrics (successor to the retired legacy Fitbit Web API and deprecated Google Fit REST API).

## Local Setup (Google Health API)

> **Never commit** `client_secret.json`, `.env`, OAuth token caches, or downloaded health data exports. Each local checkout supplies its own Google Cloud OAuth credentials.

1. Create a Google Cloud project and enable **Google Health API** in **APIs & Services -> Library**.
2. Configure the **OAuth consent screen** as **External** in **Testing** mode (no verification or CASA assessment required for personal use under 100 test users; refresh tokens expire every 7 days).
3. Add your Google/Fitbit-linked email under **Test users**.
4. Create an **OAuth client ID** (**Desktop app** or local **Web application**), download the JSON as `client_secret.json` (git-ignored), or place `CLIENT_ID` / `CLIENT_SECRET` in `.env` (git-ignored).
