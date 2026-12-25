# Renewals

Get an email before your documents expire.

The permesso di soggiorno, the passport, the car insurance, the free trial that quietly turns into a payment.
The dates sit on cards in a drawer until it's nearly too late. You put them in Renewals once, and it emails you
at sensible times before each one runs out. There is also a calendar feed for your phone.

**Live:** https://renewals.m-fahadasadshaikh.workers.dev (runs on Cloudflare Workers' free plan)

**Try the demo:** https://fahadasad10.github.io/renewals/ (runs in your browser, sends no email)

![The list, with what expires next at the top](docs/list.png)

## What it does

- One list per person. No account or password: you get a private link, like a Google Docs share link.
- Each kind of thing has its own reminder schedule. A permesso reminds you 90, 60, 30 and 7 days before,
  because you can start the renewal three months ahead. A free trial reminds you 7 days and 1 day before.
  You can change any of them.
- One email a day at most, with everything that's due, sent at 8:00 Italian time.
- "Renewed it" asks for the new expiry date and starts the reminders again.
- A calendar feed (`.ics`) you can subscribe to in Google or Apple Calendar.
- Delete the list and your email address is gone with it.

## Run it for free on Cloudflare

There are two versions in this repository: the original for AWS (Python, `src/`, `template.yaml`) and a port for [Cloudflare Workers](https://developers.cloudflare.com/workers/) (TypeScript, `cloudflare/`), whose free plan needs no card. Both serve the same page from `src/*/static/`.

Everything is one Worker:

```
browser ──> Worker: page (static files) + JSON API ──> D1 (SQLite): lists, items
Cron Trigger, daily 07:00 UTC ──> same Worker: reminder job ──> D1 (what's due) ──> Brevo (one email per list)
```

- `items.next_reminder` is indexed, so the daily job reads only what is due (and three days back, to catch up
  on a missed run). After a reminder goes out the item moves to its next date.
- The 50-items cap is checked inside the same `INSERT`, so two quick adds can't get past it.
- Cloudflare's own free email only reaches addresses you have verified, so reminders go through Brevo's free plan.

### Deploy it on Cloudflare

1. Make a free Cloudflare account at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) and open
   **Workers & Pages** once, so it gives you a `workers.dev` address.
2. Create an API token: **My Profile > API Tokens > Create Token**, template **Edit Cloudflare Workers**,
   and add the permission **Account > D1 > Edit**.
3. In this repository on GitHub: **Settings > Secrets and variables > Actions > New repository secret**,
   name `CLOUDFLARE_API_TOKEN`, paste the token.
4. Run **Actions > Deploy to Cloudflare > Run workflow**. The first run creates the database.
   The run's summary shows the app's address.

Email is optional. Without it the app works and says so on the page. To turn it on, make a free
[Brevo](https://www.brevo.com/) account (300 emails a day), verify the sender address there, and add two more
secrets: `BREVO_API_KEY` and `MAIL_FROM` (that sender address). Run the workflow again.

Or from your own machine: `cd cloudflare && npm ci && npx wrangler login && npx wrangler deploy`.

### Test it

```bash
cd cloudflare && npm ci
npx vitest run        # 15 tests against a SQLite stand-in for D1
node test/smoke.mjs   # starts wrangler dev (the real Workers runtime) and drives it over HTTP
```

## The AWS version

```
browser ──> API Gateway (HTTP API) ──> Lambda: web page + JSON API ──> DynamoDB
                                                    │
                                                    └─> SES: "please verify your address" email

EventBridge Scheduler, daily 08:00 Europe/Rome ──> Lambda: reminder job ──> DynamoDB (what's due today)
                                                                         └─> SES (one email per list)

CloudWatch alarm on Lambda errors ──> SNS ──> my inbox
```

- **One DynamoDB table.** Each list is one partition (`LIST#id`). Items carry a `GSI1PK = DUE#<date>` for
  their next reminder, so the daily job reads only today's rows instead of scanning the table. When a reminder
  goes out the item moves to its next date, or leaves the index after the last one.
- **Missed days catch up.** The job also looks three days back, so if a run fails, the next one still sends.
- **SES sandbox.** New AWS accounts can only email verified addresses. When someone adds an email the API asks
  SES to send them its verification link, and the page tells them to click it.
- **Cost.** One scheduled Lambda run a day plus whatever people click. That sits well inside the free allowance.
  The HTTP API is throttled at 10 requests a second so a bot can't run up a bill.
- **The key** to a list is stored as a SHA-256 hash and checked with a constant-time compare.

## Deploy it on AWS

You need an AWS account. Open **CloudShell** in the AWS console (it already has git and the SAM CLI) and run:

```bash
git clone https://github.com/FahadAsad10/renewals && cd renewals
bash scripts/deploy.sh you@example.com
```

`you@example.com` is the address the reminders come from. SES emails it a link; click it once.
The script prints the app's URL when it's done. To remove everything: `sam delete --stack-name renewals`.

## Run the AWS version locally

No AWS account needed. [moto](https://github.com/getmoto/moto) stands in for DynamoDB and SES.

```bash
pip install -r requirements-dev.txt
python scripts/local.py        # http://localhost:8000
pytest -q                      # 15 tests: date logic, the API, the daily email job
```

## Files

```
src/renewals/core.py        reminder dates, validation, the .ics feed (no AWS)
src/renewals/store.py       DynamoDB reads and writes
src/renewals/handler.py     HTTP routes
src/renewals/reminders.py   the daily job
src/renewals/mailer.py      SES
src/renewals/static/        the page (plain HTML, CSS and JS)
template.yaml               everything on AWS, as one SAM template
cloudflare/                 the same app as one Cloudflare Worker (TypeScript, D1, Cron Triggers)
```

## License

MIT
