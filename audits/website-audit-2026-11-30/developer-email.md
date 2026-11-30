**Subject:** usaindiacfo.com: Bing blocked, 500 errors under load, GPTBot setting and mobile speed (audit 30 Nov 2026)

Hi [Developer name],

We ran a full audit of usaindiacfo.com on 30 November 2026: all 354 URLs, a gentle load test, Lighthouse speed tests and passive security checks. The full report is attached (website-audit-2026-11-30.docx). Below are the issues for you, most urgent first. Each one has how to reproduce it, how to debug it and the fix we suggest.

Please start with 1 and 2. When you fix something, reply with what you changed, and we will rerun the same test to confirm.

---

## 1. CRITICAL: Bingbot and Applebot are blocked on the whole site

**What happens:** any request whose user agent contains "bingbot" or "Applebot" gets **HTTP 403**, an `x-robots-tag: noindex` header and the static "Page not found" page, even for robots.txt. Googlebot and normal browsers get 200. Bing also feeds DuckDuckGo, Microsoft Copilot and part of ChatGPT search, so the site is probably missing from all of them.

**Reproduce:**
```
curl -s -o /dev/null -w "%{http_code} %{size_download}\n" -A "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)" https://usaindiacfo.com/robots.txt
# we get: 403 31201

curl -s -o /dev/null -w "%{http_code} %{size_download}\n" -A "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" https://usaindiacfo.com/robots.txt
# we get: 200 969

curl -sI -A "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)" https://usaindiacfo.com/
# we get: 403
```

**Debug:**
1. Search the site's `.htaccess` files (root and subfolders) for user-agent rules:
   `grep -rniE "HTTP_USER_AGENT|bingbot|applebot|BrowserMatch|SetEnvIf" --include=.htaccess .`
   Look for a `RewriteCond %{HTTP_USER_AGENT}` with `[F]` (forbidden) or a `SetEnvIf User-Agent ... deny`. The 403 serves the static error page last-modified 16 Nov 2026, so the rule may have been added around then.
2. Search the PHP code for user-agent checks: `grep -rniE "bingbot|applebot|HTTP_USER_AGENT" --include=*.php .`
3. In hPanel, check Security (firewall, bot protection) and the CDN settings for a bot block or a "block bad bots" list.
4. In the access log, filter for `bingbot` and `*.search.msn.com` and look at the status codes from the last few weeks.

**Fix:** remove "bingbot" and "Applebot" from the block (keep blocking real bad bots if you want). Then check in Bing Webmaster Tools, URL Inspection, Live test: it should show the page fetched with 200. Please also submit `https://usaindiacfo.com/sitemap.xml` in Bing Webmaster Tools.

---

## 2. HIGH: HTTP 500 errors when several pages are requested at once

**What happens:** at 8 parallel requests, 20 of 80 blog requests (25%) returned **HTTP 500** with the 32-byte body `Service temporarily unavailable.` (30 Nov, 07:43:51 to 07:43:54 UTC). All 20 returned 200 when retried one at a time. At 4 parallel there were no errors. An earlier run at 12 parallel had 15 of 100 failing. So the pages are fine; the server runs out of capacity. Googlebot crawls in bursts like this. When it gets 500s it slows down and drops pages: since the rebuild, indexed pages in Search Console fell from about 570 to about 340.

**Main cause we can see:** HTML is never cached. All 350 HTML pages are sent with `cache-control: no-cache` and the Hostinger CDN reports `x-hcdn-cache-status: DYNAMIC`, so every visit (and every bot request) runs PHP.

**Reproduce** (gentle, please do not go above 8 parallel on production):
```
curl -s https://usaindiacfo.com/sitemap-posts.xml | grep -oE "<loc>[^<]+" | sed "s/<loc>//" | head -80 > urls.txt
cat urls.txt | xargs -P 8 -I{} curl -s -o /dev/null -w "%{http_code}\n" {} | sort | uniq -c
# we get: 60 x 200, 20 x 500

curl -sI https://usaindiacfo.com/insights/itin-number/ | grep -iE "cache-control|x-hcdn"
# we get: cache-control: no-cache / x-hcdn-cache-status: DYNAMIC
```

**Debug:**
1. hPanel, Resource usage: check "entry processes" (or PHP workers / concurrent processes), CPU and RAM on 30 Nov around 07:43 UTC (13:13 IST) and 09:00 to 09:30 UTC. If a limit was hit at those times, that is the 500.
2. hPanel, Website logs or Error log: look for "Resource limit reached", "max_children", "Too many connections" or PHP fatal errors at those times.
3. Find where `Cache-Control: no-cache` is set for HTML: `grep -rniE "no-cache|Cache-Control|session_start|session_cache_limiter" --include=*.php --include=.htaccess .` A `session_start()` on every public page also forces `no-cache`. Public pages should not start a session.
4. Check the database: slow queries or the MySQL connection limit on the plan.

**Fix:**
1. Make public pages cacheable at the CDN for anonymous visitors, for example:
   `Cache-Control: public, max-age=0, s-maxage=600, stale-while-revalidate=86400`
   Purge the CDN cache when a post is published or edited (from the dashboard connector save).
   Keep `/manage/`, `/api/`, forms and any page with a logged-in session uncached.
2. Do not start a PHP session on public pages.
3. If limits are still hit after caching, tell us which plan upgrade you recommend, or put the site behind Cloudflare.
4. Then rerun the reproduce command above at 8 parallel: we expect 80 x 200 and `x-hcdn-cache-status: HIT` on repeat requests.

---

## 3. MEDIUM: GPTBot gets HTTP 429 on every URL, but robots.txt says it is allowed

**What happens:** the CDN answers the GPTBot user agent with **429** and an empty body, on every page and on robots.txt and llms.txt. OAI-SearchBot and ChatGPT-User get 200 (so ChatGPT search still works). robots.txt says AI training crawlers are allowed, so the two settings contradict each other.

**Reproduce:**
```
curl -sI -A "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)" https://usaindiacfo.com/robots.txt
# we get: HTTP/2 429, content-length: 0, server: hcdn
```

**Debug:** the `server: hcdn` header on the 429 means the Hostinger CDN answers it, not your PHP. Check hPanel, CDN, Bot protection / AI crawler settings.

**Fix (our decision):** [CHOOSE ONE BEFORE SENDING]
- Option A: we want to allow GPTBot. Turn off the GPTBot / AI crawler block in the Hostinger CDN settings so it gets 200.
- Option B: we do not want AI training on our content. Keep the block and change robots.txt to `User-agent: GPTBot` then `Disallow: /`, so the two match.

---

## 4. HIGH: Slow main content on mobile (LCP over 2.5 seconds on 6 of 9 pages)

**What happens** (Lighthouse 12.8.2, mobile, median of 3 runs):
- `/insights/company-registration-usa-from-india/`: LCP **4.30 s**. The hero image starts loading 1,740 ms late.
- `/insights/why-incorporate-in-delaware/`: LCP **3.86 s**, same cause.
- `/indiacfo/gst-registration/`: LCP 2.61 s. The main element is the hero text `<p class="lede svc-hero__lede" data-rise="0.08">`, which appears 2,014 ms late because of the reveal animation.
- Render-blocking CSS (`clay.css`, `site.css`, `content.css`) costs 130 to 440 ms on every mobile run.
- The homepage loads a **2.6 MB** hero video on mobile (`/assets/video/hero-liberty-arc-hd-tall.mp4`).

**Reproduce:**
```
npx lighthouse https://usaindiacfo.com/insights/company-registration-usa-from-india/ --form-factor=mobile --only-categories=performance --view
```
Or use pagespeed.web.dev and look at "Largest Contentful Paint element" and "LCP breakdown".

**Fix:**
1. **Blog hero image:** preload it in `<head>` and serve responsive sizes:
   `<link rel="preload" as="image" fetchpriority="high" imagesrcset="hero-480.webp 480w, hero-800.webp 800w, hero-1200.webp 1200w" imagesizes="100vw">`
   and the same `srcset` / `sizes` on the `<img>`. Do not lazy-load the hero image.
2. **Hero text:** do not hide above-the-fold text with the `data-rise` reveal animation. Show it immediately and only animate content below the fold.
3. **CSS:** inline the small critical CSS for the first screen and load the rest without blocking (`media="print" onload="this.media='all'"` or similar).
4. **Homepage video on mobile:** show a poster image first, use `preload="none"`, start the video only after the page has loaded, use a mobile file under 600 KB, and skip it when `prefers-reduced-motion` or `Save-Data` is set.
5. **Images:** 23 images are over 200 KB (the largest is 971 KB, `/uploads/blog/2021/08/802b7f22c911cff0d55d05e9.png`). Convert uploads to WebP or AVIF, cap the width at 1600 px, and give listing cards 400 to 600 px thumbnails with `srcset`. The full list is in urls.csv, column `images_over_200kb`.
6. **Static file cache:** files with `?v=` in the URL can be cached for a year: `Cache-Control: public, max-age=31536000, immutable` (now 7 days).

Target after the fix: LCP under 2.5 s on mobile for all 9 pages, with the same Lighthouse command.

---

## 5. Smaller items (when you have time)

- **Featured image alt text:** the blog template writes `alt=""` on the hero image of 196 of 200 posts. Default it to the post title, and let editors change it.
- **`/constellation/` page:** unrendered template code (`{{ n.url }}`, `{{ a.img }}`) in `href` and `src` creates 404 URLs for crawlers. Keep template markup out of crawlable attributes.
- **Duplicate URL variants:** `/usacfo/ein/index.php` and `//usacfo/ein/` return 200. Please 301 them to the clean URL.
- **Security headers:** switch the Content-Security-Policy from report-only to enforced (once the `/csp-report.php` reports are clean), add `includeSubDomains` to HSTS, and publish `/.well-known/security.txt`.
- **Structured data:** the office `openingHoursSpecification` has no `dayOfWeek`. Please add it.
- **Sitemap lastmod:** 69 of 85 pages share the same lastmod (2026-11-16T13:20:54). Please use each page's real last edit time.
- **Login protection:** please confirm `/manage/login.php` has rate limiting or a lockout after repeated failed logins. We did not test this.
- **Login attempts:** please send us the access log lines for `/manage/login.php` for the last 30 days (IP, time, status). We want to see whether the many login attempts we noticed were a bot.
- **http to https:** please confirm `http://usaindiacfo.com/` redirects with 301 to https (our test network could not check plain http).

---

## What is already fine (no action needed)

- Sitemaps: all 291 URLs return 200, are indexable and self-canonical.
- Redirects: old URLs use 301 (not 302), www to non-www is a single 301, and there are no redirect chains.
- Every page has a title, meta description, canonical, one H1 (except `/leadership/`, which has two) and Open Graph tags.
- Structured data: JSON-LD on all pages, 0 errors at validator.schema.org.
- Security: sensitive files (.env, .git, phpinfo) blocked, directory listing off, the admin login is noindex with a secure cookie, the certificate is valid until 10 Jan 2027, and no cookies are set before consent.
- Desktop Lighthouse scores are 98 to 100.

Thanks,
[Your name]
USAIndiaCFO
