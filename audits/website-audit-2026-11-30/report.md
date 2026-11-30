# usaindiacfo.com: website and hosting audit

**What this report covers.** A full check of the live website on 30 November 2026: every one of its 354 pages (Google and AI crawler access, titles, links, schema), mobile and desktop speed, a load test, and passive security checks. It also includes the Hostinger hosting check (hPanel: PHP settings, logs, resource use, DNS, SSL, malware). The biggest problems are: Bing and Apple crawlers are blocked, the site returns 500 errors when several pages are requested at once (HTML is never cached and PHP errors are not even logged), the site runs on PHP 7.4 which stopped getting security updates in 2022, and blog pages are slow on mobile. Many basics are already right: sitemap, redirects, schema, titles, SSL and malware-clean hosting.


Date: 30 November 2026 (tests run 07:18 to 07:50 UTC).
Scope: every URL in the sitemaps plus every internal link found from the homepage. 354 URLs fetched, one row each in `urls.csv`.
Method: GET and HEAD only. No login, no forms, no attack tools. Normal Chrome user agent. Crawl at 1 request per second.
Hosting data: read from Hostinger hPanel on 30 November 2026 (read only, nothing changed). Access logs cover 23 Nov 17:30 IST to 30 Nov 12:47 IST (30,192 lines), with about 12 hours missing on 29 Nov.

## How to read this report

- Every finding shows the URL and the evidence we saw (status, header, tag or measured time).
- Our machine reaches the internet through a proxy. Three limits come from that:
  - Plain `http://` is refused by the proxy (`405 Method Not Allowed` from the proxy). We could not test http to https redirects.
  - Some outside hosts are blocked (for example google.com, linkedin.com, rbi.org.in). 192 outbound links and Google Tag Manager could not be checked. They are marked "unverified", not "broken".
  - TTFB measured from our side includes the proxy. The server's own time is in the `x-hcdn-upstream-rt` header, which we also record.
- In `urls.csv` the site's own em dash characters (in some titles and H1s) are written as " - ".
- Lighthouse 12.8.2 was run locally (PageSpeed Insights returns 429). 3 runs per page and device; we show the median run.

## 1. Scores

| Area | Score | Why, in one line |
|---|---|---|
| Crawlability | 62/100 | Sitemaps and robots.txt are clean and complete, but Bingbot and Applebot user agents get 403 on every URL, and GPTBot gets 429. |
| Indexability | 82/100 | All 291 sitemap URLs return 200, are indexable and self-canonical; the Bingbot 403 also carries `x-robots-tag: noindex`, and some thin pages are indexable. |
| On-page SEO | 80/100 | Unique titles, one H1 and good meta on almost all pages; but featured images have empty alt text on 196 of 200 posts and 14 indexable pages are thin. |
| Structured data | 92/100 | JSON-LD on 335 of 335 pages, 0 parse errors, 0 errors and 0 warnings at validator.schema.org on 10 pages; small gaps only. |
| Performance | 76/100 | Lighthouse mobile 85 to 99 and desktop 98 to 100, but mobile LCP is over 2.5 s on 6 of 9 pages and HTML is never cached at the CDN. |
| Load capacity | 40/100 | At 8 parallel requests 20 of 80 (25%) blog requests returned HTTP 500; all worked when retried one by one. |
| Security | 62/100 | Good headers, sensitive files blocked, malware scan clean; but PHP 7.4 has had no security updates since Nov 2022, PHP error logging is off, the server-wide session cookie defaults are weak, CSP is only report-only and DMARC does not enforce. |
| Hosting | 70/100 | Plenty of plan capacity (peak CPU 9%, RAM 538 MB of 6 GB), lifetime SSL, CDN on, no DDoS events; but old PHP, no error log, and a subdomain with failed SSL. |

## 2. Issues by priority

The issues from the website test and the hosting check are listed together. Hosting items are marked (hosting).

### Critical

**C1. Bingbot and Applebot user agents are blocked on the whole site (403 plus noindex)**
- What: any request with "bingbot" or "Applebot" in the user agent gets HTTP 403 and the site's "Page not found" page. This includes robots.txt.
- How many: 10 of 10 key pages tested, plus `/robots.txt`. Same result with the classic and the new Bingbot strings.
- Examples: `https://usaindiacfo.com/`, `https://usaindiacfo.com/insights/itin-number/`, `https://usaindiacfo.com/robots.txt`
- Evidence:
  - Request: `curl -A "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)" https://usaindiacfo.com/insights/itin-number/`
  - Response: `HTTP/2 403`, `x-robots-tag: noindex`, `<title>Page not found | USAIndiaCFO`, 31,201 bytes, `last-modified: Mon, 16 Nov 2026 07:06:55 GMT` (a static error file).
  - The same URL with a Googlebot user agent gives 200 and 53,850 bytes.
  - These agents get 200: Googlebot, OAI-SearchBot, ChatGPT-User, ClaudeBot, PerplexityBot, CCBot, DuckDuckBot, YandexBot, AhrefsBot, msnbot, curl.
  - Raw data: `ua-matrix.txt`.
- Caveat:
  - We sent the request from a non-Microsoft IP. A firewall that checks IPs could treat the real Bingbot differently.
  - But the block also hits Applebot and lets a fake Googlebot through. So it looks like a user-agent rule, not an IP check.
  - Bing also feeds DuckDuckGo, Copilot and part of ChatGPT search.
- Fix:
  - Find the rule and remove "bingbot" and "Applebot" from it.
  - Look in `.htaccess` for a `RewriteCond %{HTTP_USER_AGENT}` with `[F]`. The 403 uses the Apache error page, which points to the origin server.
  - Also check the hPanel security and CDN bot settings.
  - Then confirm in Bing Webmaster Tools (URL Inspection, live test) and in the access logs for requests from `*.search.msn.com`.
- Who: developer and hosting.

### High

**H1. The server fails at 8 parallel requests (HTTP 500), and HTML is never cached**
- What: at 8 parallel requests, 25% of blog requests failed with HTTP 500. The body was `Service temporarily unavailable.` (32 bytes). All 20 failures returned 200 when retried one by one 30 seconds later (TTFB 0.26 to 0.62 s). So the pages themselves are fine; the failures come from how the server handles bursts. The hPanel check shows the plan's overall limits are far from full (peak CPU 9%, PHP workers 9 of 200, as 8-hour averages), so the exact limit being hit is not yet known: a per-site rate limit, a short spike the averages hide, or slow PHP. The PHP error log (H4) is needed to prove it.
- How many: 20 of 80 requests in step 3. Steps 1 (one at a time, 30 URLs) and 2 (4 parallel, 60 URLs) had 0 errors. We stopped there, as agreed (over 5% failed).
- Examples (all 500 at 07:43:51 to 07:43:54 UTC, all 200 on retry):
  - `https://usaindiacfo.com/insights/a-guide-to-foreign-investments-in-indian-businesses/`
  - `https://usaindiacfo.com/insights/a-guide-to-financial-cyber-frauds-and-why-they-happen/`
  - `https://usaindiacfo.com/insights/india-qatar-trade-pact-strengthening-bilateral-ties-and-economic-cooperation/`
- Evidence:
  - Every one of the 350 HTML 200 responses had `cache-control: no-cache` and `x-hcdn-cache-status: DYNAMIC`. So every page view runs PHP.
  - Failed requests had no `x-hcdn-cache-status` header.
  - This matches the earlier run, where 15 of 100 failed at 12 parallel.
- Fix:
  1. Let the Hostinger CDN cache HTML for anonymous visitors, for example `Cache-Control: public, max-age=0, s-maxage=600, stale-while-revalidate=86400`. Purge the cache when a post is published or edited. Keep `/manage/`, `/api/` and forms uncached.
  2. Turn on PHP error logging (H4), rerun the 8-parallel test and read the log and the hPanel access log for those seconds. The plan does not need an upgrade on current evidence.
  3. Re-run this load test after the change.
- Who: developer and hosting.

**H2. Mobile LCP is over 2.5 s on 6 of 9 tested pages (lab data)**
- What: the Lighthouse mobile median LCP is 2.58 to 4.30 s on 6 pages. Two blog posts are slow because the hero image starts loading late. Pages whose LCP is text are slow because the text appears late.
- Examples:
  - `/insights/company-registration-usa-from-india/`: LCP 4.30 s (scores 85, 85, 89)
  - `/insights/why-incorporate-in-delaware/`: LCP 3.86 s (scores 83, 88, 92)
  - `/indiacfo/gst-registration/`: LCP 2.61 s
- Evidence:
  - On the 4.30 s page the LCP element is `<img src="/uploads/blog/2026/10/ac102e1d5536dd7b032e45eb.webp" alt="" fetchpriority="high">`. Load delay 1,740 ms, load time 961 ms. Lighthouse estimates a 93 KiB saving from responsive images.
  - On `/indiacfo/gst-registration/` the LCP element is `<p class="lede svc-hero__lede" data-rise="0.08">`, with render delay 2,014 ms.
  - Render-blocking CSS (`clay.css`, `site.css`, `content.css`) costs 130 to 440 ms on every mobile run.
- Fix:
  - Preload the post hero image in `<head>`: `<link rel="preload" as="image" fetchpriority="high" imagesrcset=...>`.
  - Serve the hero image with `srcset` at 480, 800 and 1200 px.
  - Do not hide hero text with the `data-rise` reveal animation. Show it at once and animate only content below the fold.
  - Inline the small critical CSS and load the rest without blocking.
- Who: developer.


**H3. PHP 7.4 is out of support (hosting)**
- Evidence: hPanel, Advanced, PHP Configuration shows PHP 7.4 selected. PHP 7.4 reached end of life on 28 November 2022 (php.net, Unsupported Branches); 7.4.33 was its last release.
- Risk: known PHP security bugs are never fixed on this version, and newer PHP versions are also faster.
- Fix: test the site on PHP 8.2 or 8.3 on a staging copy (or for one site first), fix any deprecation errors, then switch. Turn on error logging first (H4) so problems show up.
- Who: developer.

**H4. PHP errors are not logged, so the 500 errors leave no trace (hosting)**
- Evidence: PHP options show `log_errors` off and `display_errors` off. Analytics shows 280 server errors (5xx) in the last 24 hours and 283 in 7 days, but there is no PHP error log to explain them.
- Fix: turn `log_errors` on (keep `display_errors` off on the live site), set an `error_log` file outside the public folder, then reproduce the load test and read the log. This is the fastest way to find the real cause of H1.
- Who: developer.

**H5. Our own dashboard connector is hitting the site's rate limit (hosting)**
- Evidence: in the access logs, IP 103.159.183.190 (India, user agent "node") made 2,594 requests, mostly to `/_bridge/dashboard-connector.php`, and 300 of them got 429 (too many requests). "node" is the default user agent of the dashboard's Node.js server (checked), and this file is how our Growth Center dashboard reads and publishes blogs, so these requests are very likely the dashboard. Please confirm the dashboard server's IP in Coolify.
- Also: request spikes on 29 Nov at 20:00 IST (about 1,600 requests in 30 minutes) and 21:30 IST (846). Some responses took up to 9 seconds. The server errors line up with these bursts.
- Fix: on the website, allow the dashboard server's IP through the rate-limit rule (the connector already checks a signed secret). On the dashboard side, we will slow down and cache how often it reads every post.
- Who: developer (rate-limit rule) and our dashboard team.

### Medium

**M1. GPTBot gets HTTP 429 on every URL, which contradicts robots.txt**
- What: robots.txt says AI training crawlers are "ALLOWED", but the CDN answers GPTBot with 429 and an empty body.
- How many: 10 of 10 key pages, plus `/robots.txt` and `/llms.txt`.
- Examples: `https://usaindiacfo.com/`, `https://usaindiacfo.com/robots.txt`, `https://usaindiacfo.com/llms.txt`
- Evidence: `HTTP/2 429`, `content-length: 0`, `server: hcdn`. OAI-SearchBot and ChatGPT-User are not affected (200).
- Fix: decide which way it should go. If training is allowed, turn off the GPTBot block in the Hostinger CDN bot settings. If it is not, change robots.txt to `Disallow: /` for GPTBot so the two match.
- Who: hosting (owner decision).

**M2. 23 images are over 200 KB, and card thumbnails load full-size originals**
- What: listing and category pages show full-size PNG and JPG originals as small cards.
- How many: 23 unique images, on 45 pages (23 posts plus listing, category and author pages).
- Examples:
  - `/uploads/blog/2021/08/802b7f22c911cff0d55d05e9.png`: 971,247 bytes, on `/insights/the-nft-marketplace-potential-evolution-of-pharma-and-bio-tech/` and `/insights/?page=10`
  - `/uploads/blog/2026/01/7366d7b196df2f8d30a5e86e.png`: 729,892 bytes, on `/insights/gst-vs-us-sales-tax-guide-for-indian-founders/`
  - `/uploads/blog/2022/08/46e64815ff71de5e27f5caf9.png`: 620,127 bytes, on `/insights/a-tutelage-in-transfer-pricing/`
- Evidence: `content-length` from HEAD requests, listed per page in the `images_over_200kb` column. Upload formats: 134 jpg, 38 png, 35 webp.
- Fix: convert uploads to WebP or AVIF, cap the width at 1600 px, and make 400 to 600 px card thumbnails with `srcset`.
- Who: developer (pipeline), content team (re-upload where needed).

**M3. The homepage loads a 2.6 MB hero video on mobile**
- Evidence: Lighthouse mobile on `/` measured a total page weight of 3,184 KiB. Of that, `/assets/video/hero-liberty-arc-hd-tall.mp4` is 2,636 KiB (`content-length: 2694722`).
- Fix:
  - Show a poster image first and start the video only after the page has loaded. Use `preload="none"`.
  - Make a smaller mobile file (under 600 KB).
  - Skip the video for visitors who send `Save-Data` or set `prefers-reduced-motion`.
- Who: developer.

**M4. Featured images have empty alt text on almost every post**
- What: the blog template writes `alt=""` on the post hero image. Search engines and screen readers get no description of it.
- How many: 202 of 210 `/uploads/` images on posts, on 196 of 200 posts. Also 394 card images on listing pages. No image on the site is missing the alt attribute itself.
- Examples: `/insights/company-registration-usa-from-india/`, `/insights/why-incorporate-in-delaware/`, `/insights/itin-number/`
- Evidence: `<img src="/uploads/blog/2026/08/580ae0f35ae6ec2c61d1b14b.webp" alt="" ...>` (the Lighthouse LCP element on the Delaware post). See the `images_empty_alt` column.
- Fix: default the alt text to a short description (or the post title) in the template, and let editors override it.
- Who: developer (template), content team (text).

**M5. Thin pages are indexable and in the sitemap**
- How many: 14 indexable pages with under 300 words of main content.
- Examples:
  - `/events/`: 26 words
  - `/insights/category/compliance/`: 33 words, 1 post
  - `/insights/category/case-study/`: 87 words, 1 post
  - Also `/book/` (58 words) and the 7 case studies (114 to 162 words each).
- Evidence: the `word_count` column (text inside `<main>`, without scripts and navigation).
- Fix:
  - Noindex category pages with fewer than 3 posts, or merge those categories.
  - Remove `/events/` from the sitemap (or noindex it) until it has events.
  - Expand the case studies to 400 words or more.
- Who: content team (developer for the noindex rule).

**M6. Orphan and weakly linked pages**
- Orphans (in the sitemap, but no internal link from any of the 354 crawled pages): `/familyoffice/income-tax/`, `/events/`.
- Weakly linked: `/familyoffice/itin/` has 1 internal link. The 7 case studies have 2 each.
- Evidence: the `inlinks` column.
- Fix: link `/familyoffice/income-tax/` from the `/familyoffice/` hub page and the menu. Link the case studies from the matching service pages.
- Who: developer and content team.

**M7. CSP is report-only**
- Evidence: on `/` and `/insights/itin-number/` the only enforced policy is `content-security-policy: upgrade-insecure-requests`. The full policy is sent as `content-security-policy-report-only`, with `report-uri /csp-report.php`.
- Fix: review the reports collected by `/csp-report.php`, then send the same policy as `Content-Security-Policy`.
- Who: developer.

**M8. The Google tag loads before any consent choice**
- Evidence:
  - Test: Playwright loaded the homepage and `/insights/itin-number/` without clicking the banner.
  - `https://www.googletagmanager.com/gtag/js?id=G-TGW6DYP1HV` was requested at about 1.2 s.
  - Consent defaults are set to `denied` before the tag loads (Consent Mode "advanced", with an EU and UK region list).
  - No cookies were set, and Clarity and Claydar did not load.
  - We could not see whether Google sent cookieless pings, because the proxy blocks Google hosts. We could not test from an EU IP.
- Fix: no change is needed for US visitors. For EU and UK visitors, the privacy owner should confirm that advanced mode is acceptable, or load gtag there only after consent.
- Who: developer and privacy owner.


**M9. Weak server-wide PHP session and info settings (hosting)**
- Evidence: PHP options show `session.cookie_secure` off, `session.cookie_httponly` off, `session.use_strict_mode` off, and `expose_php` on.
- Note: the admin login cookie we saw on the live site is already `secure; HttpOnly; SameSite=Strict`, so the code sets it correctly. The server defaults should still be safe in case any other page starts a session.
- Fix: turn on `session.cookie_secure`, `session.cookie_httponly` and `session.use_strict_mode`, and turn off `expose_php`.
- Who: developer or hosting.

**M10. DMARC does not protect the domain from email spoofing (hosting)**
- Evidence: the `_dmarc` TXT record is `v=DMARC1; p=none;` with no report address. MX, SPF (Google) and DKIM are set.
- Risk: anyone can send email pretending to be @usaindiacfo.com, and nobody gets reports about it.
- Fix: add a report address first (`rua=mailto:dmarc@usaindiacfo.com`), watch the reports for 2 to 4 weeks, then move to `p=quarantine` and later `p=reject`.
- Who: whoever manages email and DNS.

**M11. tools.usaindiacfo.com points away from Hostinger, with failed SSL (hosting)**
- Evidence: its A record points to 43.204.152.40 (an AWS address, not Hostinger). In hPanel its SSL shows "Failed" and its CDN "Inactive".
- Fix: if the subdomain is still used on AWS, remove it from hPanel so Hostinger stops trying to issue SSL for it, and make sure the AWS server has its own valid certificate. If it is not used, delete the DNS record, so the name does not point to a cloud IP address you may no longer control.
- Who: developer.

**M12. Link-preview and SEO crawlers get 429 (hosting)**
- Evidence: in the hPanel logs, Meta's link-preview crawler got 429 responses, so a shared link can sometimes show no preview on Facebook. A single test request on 30 Nov with the `facebookexternalhit` user agent returned 200, so the block happens under the rate limit, not always. GPTBot got 429 138 times (see M1). serpstatbot (a third-party SEO tool) made 214 requests.
- Fix: allow `facebookexternalhit`, `LinkedInBot`, `Twitterbot` and `WhatsApp` through the rate limit. Blocking serpstatbot is fine.
- Who: developer or hosting.

### Low

**L1. Unrendered template code on `/constellation/` creates 404 URLs**
- Evidence:
  - The HTML contains `<a href="{{ n.url }}">`, `{{ modalUrl }}`, `{{ a.url }}`, `{{ mSelUrl }}` and `<img src="{{ n.img }}">`, `{{ a.img }}`.
  - Crawlers turn these into URLs such as `https://usaindiacfo.com/constellation/{{ n.url }}`, which return 404 (6 URLs).
  - The page is linked from all 14 `/insights/` listing pages and is `noindex, follow`.
  - Its data script `/insights/api/constellation.php?as=js` is under `Disallow: /insights/api/`, so Google renders the page empty.
- Fix: keep template markup out of crawlable `href` and `src` attributes (use `<template>` or `data-` attributes).
- Who: developer.

**L2. 15 internal links point to www URLs (301)**
- Evidence: `/insights/relocating-from-india-usa-tax-implications-fema/` links to `https://www.usaindiacfo.com/familyoffice/fbar/`, `https://www.usaindiacfo.com/usacfo/income-tax/` and 13 more. Each returns `301` to the non-www URL.
- Fix: change them to `https://usaindiacfo.com/...`.
- Who: content team.

**L3. Internal links carry UTM tags, and one is double-encoded**
- Evidence:
  - 6 links on 5 posts point to `/contact/?utm_source=usaindiacfo_blog&...`. Examples: `/insights/ein-number-india/` (3 links), `/insights/itin-number/`, `/insights/gst-usa/`.
  - On `/insights/company-registration-usa-from-india/` the HTML source is `href="/contact/?utm_source=usaindiacfo_blog&amp;amp;utm_medium=blog&amp;amp;..."`. Every parameter after the first is broken.
  - All these URLs canonicalize to `/contact/`, so they do not harm indexing.
- Fix: remove UTM tags from internal links (they also reset the GA4 session source). Track the clicks with an event instead.
- Who: content team (developer if the dashboard adds the tags).

**L4. Broken outbound links**
- Evidence:
  - `https://irs.gov/node/17164` goes 301 to `https://www.irs.gov/node/17164`, which returns 404 (on `/insights/company-registration-usa-from-india/`).
  - `https://www.fincen.gov/sites/default/files/shared/BOI_FAQs_QA_12.12.23.pdf` and `.../Corporate_Transparency_Act.pdf` return 404 (on the BOIR post).
  - Not testable through our proxy: `http://lp.usaindiacfo.com/` (on `/insights/how-to-register-a-company-in-usa-from-india-legal-guide-2025/`) and an `http://www.icicibank.com/...pdf` link.
  - 192 other outbound links (77 to LinkedIn) were unverifiable.
- Fix: replace the broken links with current official URLs, and check `lp.usaindiacfo.com` by hand.
- Who: content team.

**L5. Small on-page items**
- `/leadership/` has two `<h1>Meet our leaders.</h1>` elements. Keep one.
- Titles over 60 characters: `/insights/relocating-from-india-usa-tax-implications-fema/` (95), `/insights/ein-number-india/` (82), `/insights/itin-number/` (77), `/insights/gst-usa/` (67).
- A weak, short title on a money page: `/usacfo/itin/` is "ITIN – USA CFO | USAIndiaCFO" (28 characters).
- The meta description on `/familyoffice/` is 184 characters.
- The 33 paginated pages (such as `/insights/?page=2`) repeat the page-1 meta description and H1. Their titles do include the page number.
- Who: content team.

**L6. Structured data details**
- The `AccountingService` office nodes (5 offices, on the homepage and `/contact/`) have `openingHoursSpecification` with `opens` and `closes` but no `dayOfWeek`, so search engines cannot use the hours. Add `dayOfWeek`.
- The 7 case-study `Article` nodes all use the generic `https://usaindiacfo.com/assets/img/og/home.png` as their image. Give each its own image.
- The `WebSite` `SearchAction` targets `/insights/?q=`, which robots.txt disallows (`/*?q=`). Google no longer shows the sitelinks search box. This is harmless and can be removed.
- Who: developer.

**L7. Duplicate URL variants answer 200 instead of 301**
- Evidence:
  - `/usacfo/ein/index.php`, `/about/index.php` and `/indiacfo/accounting/index.php` return 200.
  - `//usacfo/ein/` and 4 other double-slash paths return 200.
  - All of them carry the correct canonical, so the risk is small.
- Fix: 301 the `index.php` and `//` variants to the clean URL.
- Who: developer.

**L8. Caching of static files is short**
- Evidence: versioned files such as `/assets/css/clay.css?v=368df84d` and `/assets/js/site.js?v=16b2f07c` send `cache-control: public, max-age=604800` (7 days). Uploads are also cached for 7 days. Fonts and React already use `max-age=31536000, immutable`.
- Fix: send `max-age=31536000, immutable` for all `?v=` files.
- Who: developer.

**L9. Security header details**
- `strict-transport-security: max-age=31536000` has no `includeSubDomains` and no `preload`.
- The 301 response from `https://www.usaindiacfo.com/` has no HSTS header.
- There is no `/.well-known/security.txt` (404).
- robots.txt names `/manage/`. That is normal, but it does show where the admin area is.
- Who: developer.

**L10. Sitemap lastmod is not a real edit date for pages**
- Evidence: 69 of the 85 entries in `sitemap-pages.xml` share the same lastmod, `2026-11-16T13:20:54+05:30`.
- Fix: use each page's real last edit time.
- Who: developer.


**L11. Possible fake Googlebot requests (hosting)**
- Evidence: 4 requests with a Googlebot user agent got 403.
- Fix: check those IPs with Google's "Verify requests from Googlebot" method (reverse DNS lookup, or Google's published Googlebot IP list). If they are not Google, the block is correct. If they are, find out why they were blocked.
- Who: developer.

**L12. Login attempts: WordPress bots, none succeeded (hosting)**
- Evidence:
  - The site is not WordPress, but bots keep trying WordPress logins: 243 GET and 63 POST to `/wp-login.php`, 146 to `/wp-admin/`, 50 to `/xmlrpc.php`, from 179 different IP addresses.
  - Every one got 410 (gone) or 301, so none could log in.
  - The real admin login, `/manage/login.php`, had no requests in the 30,192 log lines (23 Nov to 30 Nov, with about 12 hours missing on 29 Nov).
- Conclusion: this was automatic bot scanning (many IPs, WordPress paths), not a person, and it failed.
- Fix: nothing urgent. Optionally block `/wp-login.php` and `/xmlrpc.php` at the CDN so bots stop using server time. Confirm `/manage/login.php` has a lockout after repeated failed logins.
- Who: developer.

## 3. What is missing entirely

- HTML caching at the CDN (no page is ever a cache HIT).
- An enforced Content-Security-Policy.
- `/.well-known/security.txt`.
- A PHP error log (logging is switched off).
- DMARC enforcement and DMARC reports.
- A web app manifest and `/apple-touch-icon.png` (both 404). Minor.
- `hreflang`. Not needed today: one English page serves both the USA and India. Add it only if you create separate US and India versions.
- `ads.txt` (404). Only needed if you sell ad space, which you do not.
- `/llms-full.txt` (404). Optional; `/llms.txt` exists.
- Field data (Chrome UX Report). We could not get it because of the PageSpeed API quota. Check Core Web Vitals in Search Console.

## 4. What is fine

- **Sitemaps**:
  - The index has 3 child sitemaps with 291 URLs (85 pages, 200 posts, 6 categories).
  - All 291 return 200, are `index, follow` and are self-canonical. None redirects, returns 404 or is noindex.
  - Every post found by the crawl is in the sitemap.
- **robots.txt**:
  - Valid. Every group has the same rules: `Allow: /`, `Disallow: /manage/ /api/ /insights/api/ /*?q= /_preview/`.
  - Googlebot, Bingbot, OAI-SearchBot, ChatGPT-User, PerplexityBot and ClaudeBot have their own group. GPTBot and Google-Extended share one. CCBot falls under `*`.
  - Nothing render-critical is blocked: `/assets/`, `/php-assets/` and `/uploads/` are allowed. The only blocked script is used by the noindex `/constellation/` page.
  - The `Sitemap:` line is present.
- **Googlebot**: the 10 key pages give Googlebot and a normal browser the same status, size, title, canonical, H1 count and word count (no cloaking).
- **Redirects**:
  - `https://www.` goes 301 to the non-www URL in one hop (home and 3 deep pages).
  - A missing trailing slash goes 301 to the slash URL (5 of 5 tested).
  - There are no 302 or 307 redirects except `/manage/` to the login page, and no redirect chains.
- **404 handling**: 8 made-up URLs return a real 404 (no soft 404s), including `/insights/?page=999` (404 with `noindex`). Uppercase paths return 404, so there are no case duplicates.
- **Parameters**: `?utm_source=test`, `?practice=...` and the paginated pages carry correct canonicals.
- **On-page**:
  - Every one of the 335 HTML pages has a title, a meta description, `lang="en"`, a viewport tag, Open Graph tags (title, description, image, url, type) and a `summary_large_image` Twitter card.
  - Every page has exactly one canonical tag (absolute, https, trailing slash).
  - No indexable pages share a title. 334 of 335 pages have exactly one H1. There is no mixed content.
  - The median post is 1,930 words.
- **Structured data**:
  - Each page has one JSON-LD `@graph`, with 0 parse errors.
  - Organization and WebSite are on all 335 pages. BreadcrumbList is on 334 (all but the homepage).
  - BlogPosting is on 200 of 200 posts, with author, datePublished and dateModified.
  - FAQPage is on the homepage, `/faq/` and 24 service pages. Service is on all 57 service pages.
  - AccountingService (a LocalBusiness type) covers the 5 offices. Person and ProfilePage are on the author pages.
  - Every author reference resolves inside the page.
  - validator.schema.org found 0 errors and 0 warnings on all 10 pages tested: home, /usacfo/, /usacfo/ein/, /contact/, /leadership/, /insights/, 2 posts, 1 case study and 1 author page.
- **Speed basics**:
  - Average TTFB is 0.288 s from our side (server time 0.242 s).
  - HTML, CSS and JS are compressed with gzip and Brotli.
  - Desktop Lighthouse scores are 98 to 100. CLS is 0.000 to 0.009 everywhere.
  - Lighthouse SEO is 100 on all 9 tested pages. Accessibility is 100 on 7 of them; the other 2 posts lose points for table headers (`td-has-header`).
- **Security**:
  - TLS 1.2 and 1.3 work. The certificate is from Let's Encrypt (YE1) for `usaindiacfo.com` and `www.usaindiacfo.com`, valid from 12 Oct 2026 to 10 Jan 2027, and its chain verifies. (We could not test whether TLS 1.0 and 1.1 are refused, because our local OpenSSL will not offer them.)
  - `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and `Permissions-Policy` are set.
  - The server header is just `Server: hcdn`, with no version and no `X-Powered-By`.
  - All 13 sensitive paths are blocked. These return 403: `/.env`, `/.git/HEAD`, `/.git/config`, `/phpinfo.php`, `/db.sql`, `/.htaccess`. These return 404: `/composer.json`, `/composer.lock`, `/vendor/`, `/info.php`, `/backup.zip`, `/error_log`, `/config.php`.
  - Directory listing is off (`/uploads/` and `/assets/` return 403).
  - `/manage/` goes 302 to `/manage/login.php?next=%2Fmanage%2F`. The login page is `noindex, nofollow`, sent with `Cache-Control: private, no-store`, and is not in any sitemap. Its cookie is `PHPSESSID; secure; HttpOnly; SameSite=Strict`.
  - The homepage sets no cookies before consent.
- **Hosting (hPanel)**:
  - Plan: Cloud Professional, paid until 18 Jan 2029. It hosts 5 websites, which share its limits.
  - Plenty of capacity over 30 days: peak CPU 9% of 100%, RAM 538 MB of 6,144 MB, PHP workers 9 of 200, processes 9 of 400, I/O 12.5 of 40 MB/s. (These are 8-hour averages, which can hide short spikes.)
  - Disk 17.83 of 250 GB, inodes 106,701 of 3,000,000.
  - Malware scan clean. No DDoS events in 30 days. Lifetime SSL active. CDN on for the main domain.
  - Scanner traffic (wp-login, xmlrpc, .git) gets 410 or 404. No `.env` or phpMyAdmin hits.
  - Email DNS: MX and SPF set for Google, DKIM record present.
  - The domain is registered outside Hostinger. Check its expiry, lock and auto-renew at that registrar.
- **Extras**: `/llms.txt` (23,960 bytes), the RSS feed `/insights/feed.xml` and `/favicon.ico` all return 200.

## 5. Top 10 developer actions (in order)

1. Remove the Bingbot and Applebot user-agent block, then confirm it with the Bing Webmaster Tools live URL test.
2. Turn on PHP error logging, rerun the 8-parallel load test, and read the log to find the cause of the 500 errors.
3. Turn on CDN caching for public HTML (with a purge on publish), and let the dashboard server's IP and link-preview crawlers through the rate limit.
4. Move from PHP 7.4 to PHP 8.2 or 8.3 after testing, and fix the server-wide session settings and `expose_php`.
5. Make the Hostinger GPTBot setting match the robots.txt decision.
6. Preload the post hero image and stop delaying hero text with the reveal animation, to bring mobile LCP under 2.5 s; replace the 2.6 MB mobile homepage video with a poster and a small late-loading file.
7. Convert and resize the 23 images over 200 KB, give listing cards real thumbnails with `srcset`, and set a default alt text for featured images.
8. Fix or remove `tools.usaindiacfo.com` (failed SSL, AWS IP), and add a DMARC report address, then enforce DMARC.
9. Fix the `{{ ... }}` template links on `/constellation/`, and 301 the `index.php` and `//` URL variants.
10. Enforce the CSP, add `includeSubDomains` to HSTS, publish `/.well-known/security.txt`, and give `?v=` files a 1-year immutable cache.

## Appendix A. Lighthouse (local, Lighthouse 12.8.2, median of 3 runs)

Google Tag Manager was blocked by our proxy during these runs, so real scores will be a little lower. The Best Practices "errors in console" failure on every page is that blocked request, not a site error. One earlier cold run of the homepage scored 82 on mobile (LCP 3.7 s); the three later runs scored 97 to 99.

| Page | Device | Perf (3 runs) | LCP | CLS | TBT | FCP | Top opportunities (est. savings) |
|---|---|---|---|---|---|---|---|
| / | mobile | 97, 98, 99 | 1.98 s | 0.000 | 73 ms | 1.53 s | render-blocking-resources 420 ms; unused-css-rules 30 KiB; unminified-css 16 KiB; unminified-javascript 16 KiB; uses-responsive-images 6 KiB |
| / | desktop | 98, 99, 99 | 0.76 s | 0.007 | 0 ms | 0.51 s | unminified-css 16 KiB; unminified-javascript 16 KiB; unused-css-rules 32 KiB; uses-responsive-images 8 KiB |
| /usacfo/ | mobile | 94, 96, 97 | 1.94 s | 0.000 | 176 ms | 1.53 s | render-blocking-resources 430 ms; unused-css-rules 33 KiB; unminified-css 18 KiB; unminified-javascript 15 KiB; uses-responsive-images 13 KiB |
| /usacfo/ | desktop | 99, 100, 100 | 0.54 s | 0.000 | 0 ms | 0.39 s | unused-css-rules 34 KiB; unminified-css 18 KiB; unminified-javascript 15 KiB; uses-responsive-images 20 KiB |
| /usacfo/company-incorporation/ | mobile | 97, 97, 97 | 2.58 s | 0.000 | 0 ms | 1.27 s | unminified-css 16 KiB; unused-css-rules 33 KiB; render-blocking-resources 130 ms; unminified-javascript 10 KiB |
| /usacfo/company-incorporation/ | desktop | 99, 99, 100 | 0.74 s | 0.000 | 0 ms | 0.35 s | unminified-css 16 KiB; unminified-javascript 10 KiB; unused-css-rules 33 KiB |
| /indiacfo/gst-registration/ | mobile | 92, 97, 97 | 2.61 s | 0.000 | 19 ms | 1.23 s | unused-css-rules 33 KiB; render-blocking-resources 280 ms; unminified-css 16 KiB; unminified-javascript 10 KiB |
| /indiacfo/gst-registration/ | desktop | 98, 99, 99 | 0.85 s | 0.009 | 0 ms | 0.46 s | unminified-css 16 KiB; unminified-javascript 10 KiB; unused-css-rules 33 KiB |
| /insights/itin-number/ | mobile | 92, 98, 99 | 2.00 s | 0.002 | 0 ms | 1.55 s | unused-css-rules 34 KiB; render-blocking-resources 430 ms; unminified-css 16 KiB; uses-responsive-images 7 KiB; unminified-javascript 7 KiB |
| /insights/itin-number/ | desktop | 98, 99, 100 | 0.90 s | 0.001 | 0 ms | 0.35 s | unused-css-rules 35 KiB; unminified-css 16 KiB; unminified-javascript 7 KiB; uses-responsive-images 54 KiB |
| /insights/ein-number-india/ | mobile | 92, 96, 99 | 2.75 s | 0.000 | 0 ms | 1.40 s | render-blocking-resources 440 ms; unused-css-rules 34 KiB; unminified-css 16 KiB; unminified-javascript 7 KiB; uses-responsive-images 6 KiB |
| /insights/ein-number-india/ | desktop | 99, 100, 100 | 0.58 s | 0.001 | 0 ms | 0.39 s | unused-css-rules 35 KiB; uses-responsive-images 22 KiB; unminified-css 16 KiB; unminified-javascript 7 KiB |
| /insights/why-incorporate-in-delaware/ | mobile | 83, 88, 92 | 3.86 s | 0.000 | 0 ms | 1.40 s | render-blocking-resources 430 ms; uses-responsive-images 87 KiB; unused-css-rules 34 KiB; unminified-css 16 KiB; unminified-javascript 7 KiB |
| /insights/why-incorporate-in-delaware/ | desktop | 99, 99, 100 | 0.98 s | 0.001 | 0 ms | 0.39 s | uses-responsive-images 74 KiB; unminified-css 16 KiB; unused-css-rules 35 KiB; unminified-javascript 7 KiB |
| /insights/relocating-from-india-usa-tax-implications-fema/ | mobile | 91, 95, 96 | 2.78 s | 0.000 | 26 ms | 1.40 s | unused-css-rules 34 KiB; render-blocking-resources 290 ms; unminified-css 16 KiB; unminified-javascript 7 KiB; uses-responsive-images 6 KiB |
| /insights/relocating-from-india-usa-tax-implications-fema/ | desktop | 99, 100, 100 | 0.80 s | 0.001 | 0 ms | 0.41 s | uses-responsive-images 25 KiB; unminified-css 16 KiB; unminified-javascript 7 KiB; unused-css-rules 35 KiB |
| /insights/company-registration-usa-from-india/ | mobile | 85, 85, 89 | 4.30 s | 0.000 | 22 ms | 1.42 s | uses-responsive-images 93 KiB; render-blocking-resources 440 ms; unminified-css 16 KiB; unused-css-rules 34 KiB; unminified-javascript 7 KiB |
| /insights/company-registration-usa-from-india/ | desktop | 98, 100, 100 | 0.70 s | 0.001 | 0 ms | 0.41 s | uses-responsive-images 81 KiB; unminified-css 16 KiB; unused-css-rules 35 KiB; unminified-javascript 7 KiB |

Static assets (Lighthouse mobile transfer sizes):
- CSS: 61 KiB (6 files) on posts; 74 to 94 KiB (10 to 14 files) on home and service pages. Render-blocking files: `clay.css` and `site.css`, plus `content.css`, `rating.css` or `landmarks3d.css` depending on the page.
- JS: 39 KiB (6 files) on posts; 47 to 69 KiB on other pages. Scripts sit at the end of the body or use `defer`, so none are render-blocking.
- Fonts: 179 to 324 KiB, the largest item on most pages (`newsreader-latin.woff2` 131 KiB, `newsreader-italic-latin.woff2` 145 KiB). Subsetting them would help.
- Compression: Brotli on HTML, CSS and JS (gzip when Brotli is not offered). Images and video are not compressed, which is correct.
- Cache: CSS, JS and images 7 days; fonts and React 1 year, immutable; HTML `no-cache`.

## Appendix B. Load test (blog URLs from sitemap-posts.xml, shuffled)

| Step | Parallel | Requests | Started (UTC) | Status counts | Fail % | TTFB avg / p95 / max | Server time (x-hcdn-upstream-rt) avg / max | CDN cache header |
|---|---|---|---|---|---|---|---|---|
| 1 | 1 | 30 | 2026-11-30 07:42:36 | 200: 30 | 0.0 | 0.309 / 0.373 / 0.431 s | 0.264 / 0.374 s | DYNAMIC: 30 |
| 2 | 4 | 60 | 2026-11-30 07:43:15 | 200: 60 | 0.0 | 0.31 / 0.637 / 0.724 s | 0.222 / 0.625 s | DYNAMIC: 60 |
| 3 | 8 | 80 | 2026-11-30 07:43:50 | 200: 60, 500: 20 | 25.0 | 0.333 / 0.733 / 1.11 s | 0.221 / 0.471 s | DYNAMIC: 60, none: 20 |
| 4 | 12 | not run | | | | | | Stopped after step 3 (over 5% failed) |

All 20 failures were retried one at a time from 07:44:25 UTC, and all 20 returned 200. Classification: a burst-handling limit (not a page bug); hPanel shows the plan's overall resources are not the cause on 8-hour averages. The same URLs work alone, the error body is a generic 32-byte "Service temporarily unavailable.", and the failures came in bursts within 4 seconds. Step 2 ran at 12 requests per second with no errors; step 3 tried about 22 per second.

## Appendix C. Crawl summary

- URLs fetched: 354 (291 from the sitemaps, 63 more found through links).
- Statuses: 335 HTML pages return 200 at the first hop. 15 return 301 (www links, all ending in 200). 4 return 404 (the `/constellation/{{ ... }}` template links).
- Linked but not in the sitemap:
  - 33 paginated pages (`/insights/?page=2` to `14`, plus author and category pages). They are indexable and self-canonical, which is fine.
  - 9 parameter URLs, which canonicalize to the clean page.
  - `/search/` and `/constellation/`, both `noindex, follow`.
- In the sitemap but not linked: `/familyoffice/income-tax/`, `/events/`.
- Sitemap URLs that redirect, return 404, are noindex or are not self-canonical: none.
- Unique link targets checked, each once: 66 assets, 448 images and 259 other link targets (internal and external).

## Files

- `urls.csv`: one row per URL with all Phase 2 fields.
- Raw data is in the scratchpad, not the repo: `/tmp/claude-0/-home-user-SEO-Automation/5c63099e-7d2c-5a31-a344-72342a08a022/scratchpad/audit/`. It holds:
  - `pages.jsonl` (full crawl)
  - `linkcache.json` (every link, image and asset check)
  - `phase3.json` (user agents, URL variants, 404s, sensitive paths, headers)
  - `ua-matrix.txt`, `validator.json`, `loadtest.json`, `consent-*.json`
  - `lh/` (54 Lighthouse JSON reports) and `lh-summary.json`