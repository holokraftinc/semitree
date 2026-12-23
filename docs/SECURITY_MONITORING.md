# Security monitoring

Semitree has no admin pages, and building one would add attack surface. Monitoring happens in the Supabase
dashboard: the SQL Editor runs as the database owner, and the queries below are read-only.

## What is recorded

`private.security_events` (migration 16) is not reachable through the API. Each row records the event, the user id
if signed in, a SHA-256 hash of the IP address (never the raw IP), and a small JSON detail with ids only. It never
holds source code, share tokens, passwords or email addresses. Rows older than 90 days are removed automatically.

| Event | When |
|---|---|
| `rate_limit.reached` | A user or IP reached a function's limit (logged once per window). `detail.action` names the function or `insert:<table>`. |
| `chip_lab.share_created` / `chip_lab.share_revoked` | A share link was made or turned off. `detail` holds the share and design ids. |
| `chip_lab.shared_copy` | Someone saved a copy of a shared design. |

Supabase keeps its own logs, which are more detailed for sign-ins (Dashboard → Logs):

- **Auth logs:** failed sign-ins, OTP requests and verifications, password resets, new sign-ups.
- **API logs:** every REST call with status code, path and IP. Filter by `rpc/...` or a `401` or `403` status.
- **Postgres logs:** errors, including permission denied (42501), which repeated IDOR probing produces.

## Queries (SQL Editor)

Limits reached in the last 24 hours, by action:

```sql
select detail ->> 'action' as action, count(*) as times, count(distinct coalesce(user_id::text, ip_hash)) as callers
from private.security_events
where event = 'rate_limit.reached' and occurred_at > now() - interval '24 hours'
group by 1 order by 2 desc;
```

The busiest callers this week (a user id, or an IP hash for visitors):

```sql
select coalesce(user_id::text, 'ip:' || left(ip_hash, 12)) as caller, event, count(*) as events, max(occurred_at) as last_seen
from private.security_events
where occurred_at > now() - interval '7 days'
group by 1, 2 order by 3 desc limit 20;
```

Share-link activity of one user (for example after a complaint):

```sql
select occurred_at, event, detail from private.security_events
where user_id = '<user id>' and event like 'chip_lab.%'
order by occurred_at desc limit 100;
```

Unusual volume: requests counted in the current hour, by action:

```sql
select split_part(bucket, '|', 1) as action, sum(hits) as calls, count(*) as callers
from private.rate_limit_hits
where window_start > now() - interval '1 hour'
group by 1 order by 2 desc;
```

Failed sign-ins in the last day:

```sql
select date_trunc('hour', created_at) as hour, count(*) as failed
from auth.audit_log_entries
where created_at > now() - interval '1 day'
  and payload ->> 'action' in ('user_signedin_failed', 'login_failed', 'token_refreshed_failed')
group by 1 order by 1;
```

The action names in the audit log vary between Supabase Auth versions. If this query returns nothing, use
Logs → Auth, filter "error", or run `select distinct payload ->> 'action' from auth.audit_log_entries` to see the
names in use.

Accounts created in a burst (bot sign-ups):

```sql
select date_trunc('hour', created_at) as hour, count(*) from auth.users
where created_at > now() - interval '7 days' group by 1 order by 2 desc limit 10;
```

Chip Lab compiles, simulations and storage: [CHIP_LAB_OPERATIONS.md](CHIP_LAB_OPERATIONS.md).

## Alerts

- Supabase → Settings → Billing / Usage: set spend and usage email alerts.
- GitHub → Settings → Notifications: watch the repository for Actions failures. `security.yml` fails on a new
  critical production advisory or a committed secret.
- Monthly: run the first two queries above. Row-cap refusals aren't in the table (the refused insert rolls back); find them as 400 responses in the API logs. Anything with hundreds of limit events from one caller is worth a look
  (see [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md)).

## Admin permission changes

There are no admin roles in the deployed schema today. The draft login-first work (PR #9) adds a `user_roles` table.
If it is merged, add an audit trigger on `user_roles` that writes `admin.role_granted` and `admin.role_revoked` to
`private.security_events`, using `private.log_event()`.
