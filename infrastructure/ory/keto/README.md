# Keto — the permission authority

Since 2026-12-17 (reversing 2026-08-07). Every author role and every operator
tier lives here as a relation tuple, and every protected admin action is one
Keto check. Postgres no longer holds roles (`authors.role` is deprecated and
dropped next release).

## The model — `namespaces.keto.ts` (OPL)

```
Platform:main   super_admins, admins          → operate, manage_platform_admins, oversee_content
Tenant:<id>     platform → Platform:main
                admin (exactly one), editors, contributors
                → authors_*, articles_*, categories_*, settings_manage
                → edit_domain, appoint_admin, manage_credentials   (any operator, via platform)
                → oversee, moderate                                 (super admins only)
```

Subjects are subject sets with an empty relation: `Author:<authors.id>`,
`PlatformAdmin:<platform_admins.id>`. `permissions.spec.ts` in libs/author fails
if the API's permission list drifts from this file.

## Rules that are easy to get wrong

- **Keto v0.12 applies a PATCH's inserts before its deletes.** `[delete T,
  insert T]` ends with T deleted, returns 204 and raises nothing. `KetoClient.patch`
  drops such cancelled deletes; anything writing tuples by hand must too.
- **One admin per site** is enforced by the writer, not the model: appointing an
  admin is one PATCH that demotes the previous admin to editor.
- **Fail closed.** No role → 403 `NO_ROLE`. Keto down → 503 `ACCESS_UNAVAILABLE`.
- **Back it up.** Its database is now authoritative (nightly backup includes `keto`).
- `task keto:backfill` copies pre-Keto roles from `authors.role`. Idempotent;
  must run in every environment before `authors.role` is dropped.

Ports: read 4466, write 4467 — both internal only, never routed by Kong.
