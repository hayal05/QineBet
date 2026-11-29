# Free-tier limits (checked 2026-11-29; verify before relying, these change)

## Render (free web service)
- Spins down after 15 min without inbound traffic; spin-up takes about 1 minute.
- 750 free instance hours per workspace per month (one always-on service fits).
- Ephemeral filesystem: local uploads are lost on redeploy/restart/spin-down.
- May restart at any time.
- Outbound bandwidth is shared across the workspace. Current docs list 5 GB included on the Hobby plan, then $0.15/GB; some pages still show the older 100 GB figure. Without a payment method, exceeding it suspends free services for the rest of the month. Static sites also count.
- Build pipeline: about 500 minutes/month on free.
- Sources: https://render.com/docs/free , https://render.com/docs/outbound-bandwidth , https://render.com/docs/new-workspace-plans

## Neon (Postgres)
- Free plan: 100 CU-hours compute per project per month; scale to zero after 5 minutes idle.
- Storage per project: sources disagree (0.5 GB vs 1 GB); text poems are tiny either way.
- Hitting a free limit suspends compute until the next month.
- A pinger or feed that queries the DB every few minutes keeps compute awake and burns CU-hours.
- Sources: https://neon.com/docs/introduction/free-tier , https://neon.com/faqs/managed-postgres-databases-free-tier

## Cloudinary
- Free plan: 25 credits/month shared across storage, bandwidth, transformations.
- 1 credit = 1,000 transformations, or 1 GB storage, or 1 GB image bandwidth.
- Use small, auto-format/auto-quality images to stay inside the limit.
- Sources: https://cloudinary.com/documentation/billing_and_plans , https://cloudinary.com/pricing

## Rough load estimate
~300 visitors/day = ~9,000 visits/month = ~25-30k pageviews/month.
Poem page HTML ~10-30 KB => about 1 GB/month of Render bandwidth if CSS/JS/fonts are cached by the browser. Uncached 300 KB assets per view would be ~8 GB, over the 5 GB limit.

## Brevo (email)
- Free plan: 300 emails/day (verify in the dashboard). Plenty for verification and password-reset mail at ~1,000 users.
- Sent over the HTTPS API, because Render free web services block outbound SMTP ports 25, 465 and 587 (since 2025-09-26; paid instances can use 465/587, port 25 stays blocked).
- The sender address must be verified in Brevo. Sources: https://render.com/changelog/free-web-services-will-no-longer-allow-outbound-traffic-to-smtp-ports , https://developers.brevo.com/docs/send-a-transactional-email , https://www.brevo.com/features/email-api/
