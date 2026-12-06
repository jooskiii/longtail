# Deploy runbook

One-time setup, in order. Allow about an hour. Steps marked **(you)** need your logins or payment; everything else an agent can do for you.

## 1. Accounts (you)

- **GitHub:** for the public repo.
- **Cloudflare (free plan):** hosts the app and the proxy Worker, and can register the domain.
- **Jupiter Developer Portal:** https://developers.jup.ag/portal
- **Solana RPC provider** (Helius, QuickNode, Triton or similar): a free tier is enough for the hackathon. The public endpoint is too rate-limited for a demo.

## 2. Jupiter API key (you, about 2 minutes)

1. Sign up at https://developers.jup.ag/portal.
2. Create or join a team.
3. Generate an API key in that team.
4. Save it in your password manager. New keys can take about 15 seconds to start working.

The free tier allows 1 request per second, which is fine because the app only asks Jupiter for a quote when you actually clean up.

Never paste keys into chats, issues, commits or screenshots.

## 3. Domain (you)

Do this today: Phantom shows "This domain is new or has not been reviewed yet" on new domains, and that normally clears within a few days. You want it gone before judging.

- **Buy:** Cloudflare dashboard → Domain Registration → Register Domains. Cloudflare charges at cost, and the DNS is then already on Cloudflare, so attaching it to the Worker is one click.
- **Name:** avoid "claim", "refund", "reclaim", "free SOL" and similar. Drainer sites use exactly those words, and security blocklists match on them. Something that reads like a product is better than something that reads like an offer.
- **After buying:** click the verification link in the registrant email. Until it's verified, ICANN can put the domain on hold. Auto-renew is on by default; turn it off in the domain's settings if you don't want a renewal charge next year.
- **Leave DNS alone** until step 7. The custom domain creates its own DNS record and certificate, and it can't be added if a CNAME record already exists for that hostname.
- **Already own a domain?** Move its nameservers to Cloudflare and use it or a subdomain. Phantom reviews new subdomains too.

## 4. Repo

```bash
unzip longtail.zip && cd longtail
npm install
npm run check                 # tests, typecheck, build, dry-run deploy
git init && git add . && git commit -m "Initial scaffold: locked-down proxy and read-only scan"
git status                    # make sure .env is NOT listed
gh repo create longtail --public --source=. --push   # or create it on github.com and push
```

## 5. Run locally

```bash
cp .env.example .env          # fill in COINGECKO_API_KEY, JUPITER_API_KEY, SOLANA_RPC_URL
npm run dev                   # http://localhost:5173, then paste your own wallet address
```

Wrangler reads `.env` for the Worker. Vite only exposes variables that start with `VITE_` to the browser, so **never** add that prefix to these keys.

## 6. Deploy to Cloudflare

```bash
npx wrangler login            # (you) approve in the browser
npm run deploy                # first deploy creates the Worker at longtail.<your-subdomain>.workers.dev
npx wrangler secret put COINGECKO_API_KEY   # paste when prompted; input is hidden
npx wrangler secret put JUPITER_API_KEY
npx wrangler secret put SOLANA_RPC_URL
```

Each `secret put` deploys a new version straight away.

## 7. Attach the domain

Either:

- **Dashboard:** Workers & Pages → longtail → Settings → Domains & Routes → Add → Custom Domain, or
- **Config:** uncomment the `routes` line in `wrangler.jsonc`, set your domain, and run `npm run deploy` again.

Custom domains match one exact hostname, so `www.yourdomain.com` won't reach the Worker. If you want www to work, add a redirect rule from www to the root in the Cloudflare dashboard (Rules) plus a proxied placeholder DNS record for `www` (an A record to `192.0.2.0`).

Edge caching (the `caches.default` calls in `worker/http.ts`) only works on the custom domain. On `*.workers.dev` it silently does nothing, so the API usage savings start once the domain is attached.

## 8. Check it

```bash
curl https://YOURDOMAIN/api/health                       # {"ok":true}
curl -I https://YOURDOMAIN/api/token/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/info   # run twice: second shows x-cache: HIT
grep -rl "pro-api.coingecko\|api.jup.ag" dist/client || echo "no upstream URLs in the browser bundle"
```

Then scan your own wallet on the live site.

If Phantom still shows the new-domain warning after a week, use the domain review form linked from Phantom's developer docs (Developer Powertools → Domain and transaction warnings).

## 9. Deploy on every push (no terminal needed)

Alternative to step 6: in the Cloudflare dashboard, Workers & Pages → Create → Import a repository, pick `jooskiii/longtail`, build command `npm run build`, deploy command `npx wrangler deploy`. Add the three secrets under the Worker's Settings → Variables and Secrets.

## 9b. Optional: notes on Workers Builds

Cloudflare Workers Builds can deploy automatically on every push to GitHub. Connect the repository from the Worker's settings in the dashboard and add the same three secrets there.

## If a key leaks

Rotate it immediately: regenerate it in the CoinGecko dashboard or delete it in the Jupiter portal, then run `npx wrangler secret put` again with the new value. A leaked key disqualifies a hackathon entry, so also make sure it's gone from git history.
