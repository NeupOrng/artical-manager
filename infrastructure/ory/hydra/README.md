# Hydra — site-to-API tokens

Since 2026-12-17. Hydra issues OAuth2 **client-credentials** tokens to tenant
websites. It is **not** in the backoffice login path — people log in with a
first-party Kratos session; building a login-and-consent provider for one admin
app buys nothing.

## How a site authenticates

1. Each site has one client: `site-technology` / `site-gaming` (bootstrap, from
   `db:seed:tenants`) or `site-<tenantId>` (created from the backoffice). The
   secret is shown once; Hydra stores only its hash. `tenants.hydra_client_id`
   names the client.
2. The site's server POSTs `grant_type=client_credentials` with HTTP Basic to
   `<gateway>/oauth2/token` — Kong routes only that path to Hydra's public port.
3. It calls `/public/v1` with `Authorization: Bearer`. Kong → Oathkeeper
   (`oauth2_introspection`, cached 60 s) → Hydra admin introspection; scopes
   `public.read` (GET) and `public.views` (POST /views). Oathkeeper sets
   `X-OAuth-Client-Id`; the API resolves the tenant from it.

Kong OSS cannot do step 3 itself — its introspection and OIDC plugins are
Enterprise-only.

## Operating it

- **Regenerate** (backoffice, any operator) sets a new secret and revokes the
  client's tokens. The site is down until its Worker gets the new secret —
  redeploy it. Cached validations can last up to 60 s more.
- The **admin port (4445) is never routed**: anything reaching it can mint tokens.
- Production runs without `--dev` and with `URLS_SELF_ISSUER=https://API/`.
- **Back it up**: its database holds every site client (nightly backup includes `hydra`).
