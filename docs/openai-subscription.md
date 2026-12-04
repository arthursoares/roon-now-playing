# OpenAI with a ChatGPT subscription

The standard build includes an experimental **OpenAI (ChatGPT subscription)** facts provider based on Larder's browser sign-in flow. It uses ChatGPT's subscription backend, an integration surface that can change with OpenAI updates. Model and usage limits depend on the connected account.

## Connect from Admin

1. Open **Admin → AI Facts** and choose **OpenAI (ChatGPT subscription)**.
2. Select **Sign in with ChatGPT**, open the authorization link, and approve on OpenAI's page.
3. After approval, copy the full localhost callback URL from the browser's address bar. The callback page may show a connection error. Paste the URL into the same Admin sign-in attempt and complete the connection.
4. Choose a model, save the facts configuration, and open **Test** to get facts.

Use **Reconnect** if the account requires approval again. Use **Sign out** to remove the saved connection. API-key generation and the optional Codex research provider each remain independently selectable.

## Account storage

The server keeps the OAuth credentials in its private account directory under `DATA_DIR/openai-oauth`. Use a persistent data volume to retain the connection across restarts. Keep the volume private and use Admin from trusted clients. The browser submits the one-time callback URL. OAuth access and refresh tokens stay on the server. The provider refreshes the connection on the server and caches facts under the current connection's identity.

The direct provider generates text facts. For web-researched facts with source links, use the [optional Codex provider](codex-device-login.md).
