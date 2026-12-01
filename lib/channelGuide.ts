// The reading standard for SEO, AEO, GEO and SXO: what each channel is, how to read every number on its
// report like a professional, what to do about it, and how it enters the monthly strategy. One source for
// the dashboard's "How to read this page" panel, the Excel download and the strategy AI's instructions.
// Thresholds are stated only where an official source sets them (Google's Core Web Vitals, GA4's
// definition of an engaged session); everything else is read as a trend against our own earlier period,
// never against an invented industry benchmark.

export type GuideMetric = { metric: string; source: string; meaning: string; howToRead: string; good: string; act: string };
export type ChannelGuide = {
  key: 'seo' | 'aeo' | 'geo' | 'sxo' | 'overall';
  title: string;
  what: string;
  why: string;
  metrics: GuideMetric[];
  routine: string[]; // how a professional reads this report, in order
  improve: string[]; // the levers that move it
  intoStrategy: string[]; // how the reading becomes the monthly plan
  pitfalls: string[]; // reading mistakes to avoid
};

export const GENERAL_RULES: string[] = [
  'Compare like with like: the same number of days, now against the period just before, and look at the weekly line, not only the total.',
  'Check the data notes first: a Search Console property change, a site migration or a tracking change can move a number without anything real changing.',
  'Small numbers swing a lot: a move from 4 to 8 is +100% but is noise. Read a change only when the base is large enough (as a habit, at least about 100 impressions or 30 sessions).',
  'Find the cause before acting: a fall in clicks can come from fewer impressions (demand or rankings), a lower CTR (title and snippet), or a lower position. Each needs a different fix.',
  'Go from the total to the pages: every channel number is the sum of pages and queries. Find the few pages that explain most of the change.',
  'Separate brand from non-brand: brand searches measure reputation; non-brand searches measure SEO reach.',
  'One number, one decision: for each finding write what it means, what you will change, and which number should move if you were right.',
  'Re-read after acting: the next month\'s report must show whether the change worked. If it did not, the cause was something else.',
];

export const CHANNEL_GUIDES: ChannelGuide[] = [
  {
    key: 'seo',
    title: 'SEO (search engine optimisation)',
    what: 'Being found in the classic Google and Bing results: rankings, impressions and clicks for the searches our buyers make.',
    why: 'Organic search is the largest source of people who are actively looking for a US-India tax or CFO service. Every other channel depends on pages that rank.',
    metrics: [
      { metric: 'Google clicks', source: 'Search Console', meaning: 'Visits from Google search results.', howToRead: 'The headline number. Explain any change with impressions, CTR and position below before reacting.', good: 'Rising over the period before, week after week.', act: 'If it falls, find which pages lost clicks (the "losing" table) and whether impressions, CTR or position fell.' },
      { metric: 'Impressions', source: 'Search Console', meaning: 'How often our pages appeared in results.', howToRead: 'Demand plus visibility. Impressions up but clicks flat means we appear more but are not chosen (a CTR or position issue).', good: 'Rising; new queries appearing.', act: 'If impressions fall: lost rankings, a page dropped from the index, or lower demand (check seasonality, the tax calendar).' },
      { metric: 'Click-through rate (CTR)', source: 'Search Console (clicks / impressions)', meaning: 'Share of people who saw the result and clicked.', howToRead: 'Compare a page with pages at a similar position, not with the site total. AI Overviews and features on the page lower CTR for everyone.', good: 'At or above our own CTR for that position.', act: 'Low CTR at a good position: rewrite the title and meta description to match the search intent and show the answer or the year.' },
      { metric: 'Average position', source: 'Search Console', meaning: 'Average rank, weighted by impressions.', howToRead: 'It can fall while things improve (new keywords enter at low positions). Read it per query, not only as a site average.', good: 'Key queries moving into the top 10, then the top 3.', act: 'Queries at positions 11 to 20 are "striking distance": refresh and internally link those pages first.' },
      { metric: 'Tracked keywords in the top 3 / top 10', source: 'SE Ranking', meaning: 'Our chosen money and topic keywords, their rank.', howToRead: 'This is the plan\'s scoreboard. Movement between buckets matters more than the total count.', good: 'Keywords moving up a bucket each month.', act: 'A keyword that drops 3 or more places: check the page, the competitor that passed it and any recent edit.' },
      { metric: 'Organic sessions and conversions', source: 'GA4 (Organic Search)', meaning: 'Visits and goal completions from search.', howToRead: 'Clicks bring visits; conversions show whether they were the right visits. Clicks up with conversions down usually means the wrong intent.', good: 'Conversions rising with sessions.', act: 'Pages with traffic but no conversions go to the SXO list.' },
      { metric: 'Brand-name clicks', source: 'Search Console', meaning: 'Searches for USAIndiaCFO.', howToRead: 'A reputation signal, influenced by referrals, LinkedIn and AI mentions, not by blog SEO.', good: 'Steady or rising.', act: 'A fall can mean a site problem on the brand page or lower awareness.' },
      { metric: 'Technical crawl (broken, missing titles, thin pages)', source: 'Screaming Frog upload', meaning: 'Site health that blocks rankings.', howToRead: 'Fix errors on pages that earn or should earn traffic first.', good: 'Zero broken links, no missing titles on indexable pages.', act: 'Send developer fixes from the strategy\'s technical section.' },
    ],
    routine: [
      'Read the data notes and the period dates.',
      'Clicks: up or down, and by how much on a meaningful base.',
      'Split the change: impressions, CTR and position. Which one moved?',
      'Open the pages losing and gaining clicks; group them by topic and service.',
      'Check tracked keywords: which moved between buckets and why.',
      'Look at brand vs non-brand so a brand swing does not hide an SEO change.',
      'Write the 3 to 5 findings, each with the action and the number that should move.',
    ],
    improve: [
      'Refresh pages in striking distance (positions 11 to 20) with complete, current answers.',
      'Rewrite titles and meta descriptions where CTR is low for the position.',
      'Internal links from strong pages to the pages we want to rise.',
      'New pages for the buyer searches we do not cover, one main keyword per page.',
      'Fix technical blockers (broken links, missing titles, slow mobile pages).',
      'Earn genuine links (guest articles, partner pages, directories that matter).',
    ],
    intoStrategy: [
      'Falling pages become refresh rows in the blog plan.',
      'Striking-distance queries become priority keywords.',
      'Low-CTR pages become title and meta fixes in the technical section.',
      'Targets are set above last month\'s actual, per KPI.',
    ],
    pitfalls: [
      'Reacting to a one-week dip.',
      'Reading the site-wide average position as a ranking drop.',
      'Counting brand clicks as SEO growth.',
      'Comparing periods of different length or across a tracking change.',
    ],
  },
  {
    key: 'aeo',
    title: 'AEO (answer engine optimisation)',
    what: 'Winning the direct answers: featured snippets, People Also Ask (PAA) boxes, question searches and FAQs, the places where Google answers a question on the results page.',
    why: 'Our buyers ask questions ("do I need to file FBAR", "how to get an ITIN from India"). Being the answer builds trust before the click and feeds AI answers too.',
    metrics: [
      { metric: 'Clicks from question searches', source: 'Search Console (queries that ask a question)', meaning: 'Visits from searches starting with how, what, can, do, is or ending in a question mark.', howToRead: 'Answer-style demand we capture. Read it with impressions: answer boxes can lower clicks while raising visibility.', good: 'Rising with impressions.', act: 'Falling: check whether our answer pages lost position or whether an AI Overview now answers the query.' },
      { metric: 'Impressions on question searches', source: 'Search Console', meaning: 'How often we appear for question searches.', howToRead: 'The reach of our answers.', good: 'Rising; new questions appearing.', act: 'New questions with impressions but low position: answer them directly in an H2 or the FAQ.' },
      { metric: 'Question searches we appear for (position)', source: 'Search Console', meaning: 'Each question, its impressions, clicks and position.', howToRead: 'Positions 1 to 3 are where snippets and AI answers usually come from.', good: 'Key questions at position 1 to 3.', act: 'Questions at 4 to 10: put a 40 to 60 word direct answer right under a heading that matches the question.' },
      { metric: 'Posts with an FAQ', source: 'Website', meaning: 'Share of published posts with a real FAQ section.', howToRead: 'Coverage, not quality. An FAQ only helps when its questions are real searches.', good: 'Every relevant post has an FAQ built from People Also Ask.', act: 'Add FAQs from the question bank to posts that rank but lack one.' },
      { metric: 'Google questions in the question bank / answered in drafts', source: 'Dashboard (People Also Ask collected)', meaning: 'Real questions collected and how many our new drafts answer.', howToRead: 'The pipeline of answers we owe.', good: 'Most new questions answered within a month.', act: 'Unanswered questions become FAQ entries or new posts.' },
      { metric: 'Featured snippets and PAA appearances', source: 'SERPHouse checks (in the strategy run)', meaning: 'Whether our page is the snippet or a PAA answer for priority keywords.', howToRead: 'A sample of priority keywords, not every search.', good: 'More priority keywords where we hold the snippet.', act: 'Where a competitor holds it, compare their answer format (list, table, definition) and match the format with a better answer.' },
    ],
    routine: [
      'Question clicks and impressions: direction and size.',
      'Top question searches: which are close to position 1 to 3.',
      'New questions in the bank: which deserve a heading or FAQ.',
      'FAQ coverage on posts that already rank.',
      'Snippet and PAA checks from the latest strategy run.',
    ],
    improve: [
      'Answer the question in the first 40 to 60 words under a heading phrased like the search.',
      'Use the format Google shows: a list for steps, a table for comparisons, one sentence for definitions.',
      'FAQs built from real People Also Ask questions, answered in 40 to 90 words with the jurisdiction and year.',
      'Keep the answer current: a stale year or figure loses the snippet.',
    ],
    intoStrategy: [
      'Questions near the top become AEO items (target query, page, format to use).',
      'Unanswered bank questions become FAQ tasks or new blog topics.',
      'Snippets held by competitors become "win the snippet" rows with the format to match.',
    ],
    pitfalls: [
      'Treating fewer clicks as failure when an answer box now shows our content.',
      'Adding invented FAQ questions nobody searches.',
      'Long answers that never state the direct answer first.',
    ],
  },
  {
    key: 'geo',
    title: 'GEO (generative engine optimisation)',
    what: 'Being mentioned, cited and linked by AI answers: ChatGPT, Perplexity, Gemini, Copilot, Claude and Google AI Overviews.',
    why: 'More buyers ask AI assistants first. If the answer names or links USAIndiaCFO, we are in the shortlist before any search.',
    metrics: [
      { metric: 'Visits from AI assistants', source: 'GA4 (referrals from ChatGPT, Perplexity, Gemini, Copilot, Claude)', meaning: 'People who clicked a link to us inside an AI answer.', howToRead: 'Clicks from Google AI Overviews and AI Mode are counted inside Organic Search and cannot be separated. Small numbers: read the trend over several weeks.', good: 'Rising month on month.', act: 'See which pages they land on; strengthen and update those pages.' },
      { metric: 'Conversions from AI visits', source: 'GA4', meaning: 'Goal completions from those visits.', howToRead: 'AI visitors often arrive further along in their decision.', good: 'Conversions present and rising.', act: 'If visits come but do not convert, the landing page goes to the SXO list.' },
      { metric: 'AI Overviews that cite us', source: 'SERPHouse checks (in the strategy run)', meaning: 'Priority keywords where Google\'s AI Overview links to us.', howToRead: 'A sample of priority keywords, checked when a strategy runs.', good: 'A rising share of keywords with an AI Overview citing us.', act: 'For keywords where we are not cited, compare the cited sources: their answer is usually more direct, current or better structured.' },
      { metric: 'AI chat mentions and links', source: 'SE Ranking AI Search and AI Results Tracker', meaning: 'How often ChatGPT, Perplexity and Gemini mention or link us for tracked prompts.', howToRead: 'Tracked prompts only; a mention without a link still builds the brand.', good: 'More prompts where we are mentioned and linked.', act: 'Publish citable facts (figures with source and year) and keep entity information consistent (name, services, locations).' },
      { metric: 'Brand-name searches', source: 'Search Console', meaning: 'People who search for us by name.', howToRead: 'Often follows AI mentions that were not clicked.', good: 'Rising with AI mentions.', act: 'A rise with no visit rise suggests mentions without links.' },
      { metric: 'Posts updated in the last 90 days', source: 'Website', meaning: 'Freshness of our content.', howToRead: 'AI answers favour current, dated information on fast-changing tax topics.', good: 'Key pages refreshed when rules change.', act: 'Refresh posts with old years, figures or forms first.' },
    ],
    routine: [
      'AI visits and their sources: trend over several weeks.',
      'Landing pages of AI visits: which content AI trusts.',
      'AI Overview citations: where we are cited and where competitors are.',
      'AI chat mentions and links from SE Ranking.',
      'Freshness of the pages AI should cite.',
    ],
    improve: [
      'Self-contained sections: each H2 answers on its own with the jurisdiction and year, so it can be quoted.',
      'Specific, sourced figures (form numbers, thresholds, deadlines) with the official source linked.',
      'Consistent entity facts across the site, LinkedIn and directories.',
      'Fresh content on rule changes, dated clearly.',
      'Mentions on sites AI tools read (industry publications, partner pages).',
    ],
    intoStrategy: [
      'Keywords with an AI Overview that does not cite us become GEO items with the page to improve.',
      'Pages that AI visitors land on get priority refreshes.',
      'Topics where competitors are cited become new content or refresh rows.',
    ],
    pitfalls: [
      'Expecting AI visit numbers to be as large as search clicks.',
      'Reading one month of AI visits as a trend.',
      'Forgetting that AI Overview clicks sit inside Organic Search.',
    ],
  },
  {
    key: 'sxo',
    title: 'SXO (search experience optimisation)',
    what: 'Making the visit that search brings succeed: the reader lands, recognises their situation, gets the answer and takes the next step. SEO gets the click; SXO decides what happens after it.',
    why: 'A page that ranks but frustrates visitors wastes the ranking, brings no enquiries and, over time, loses ground to pages that satisfy the search better.',
    metrics: [
      { metric: 'Engagement rate of search visits', source: 'GA4 (Organic Search: engaged sessions / sessions)', meaning: 'Share of search visits that were engaged. GA4 counts a session as engaged when it lasted more than 10 seconds, had a key event, or had 2 or more page views.', howToRead: 'Read the trend and compare pages with each other. A low rate on a page means visitors did not find what the search promised.', good: 'Rising, and no important page far below the site\'s own average.', act: 'Low-engagement pages: check that the title matches the content, that the answer comes in the first two paragraphs, and that the page loads fast on mobile.' },
      { metric: 'Average engagement time per search visit', source: 'GA4 (user engagement duration / sessions)', meaning: 'How long the page was actually in focus, per visit.', howToRead: 'Longer is not always better: a quick, complete answer is a success. Read it with conversions.', good: 'Steady or rising on guides; conversions rising on service pages.', act: 'Very short time on a long guide: the opening does not answer, or the page is hard to scan.' },
      { metric: 'Conversion rate of search visits', source: 'GA4 (key events / sessions, Organic Search)', meaning: 'Share of search visits that became an enquiry or other goal.', howToRead: 'The business result of SEO. Read per page: service and buyer-intent pages should convert; definition posts mostly will not.', good: 'Rising, especially on service and comparison pages.', act: 'Pages with traffic but no conversions: add a CTA that matches the reader\'s decision and link to the service page.' },
      { metric: 'Low click-through pages', source: 'Search Console (pages with good position but CTR well below the site average)', meaning: 'Pages Google shows but searchers skip.', howToRead: 'The title and snippet do not match what the searcher wants.', good: 'Few such pages.', act: 'Rewrite the title and meta description around the reader\'s situation and the answer.' },
      { metric: 'Rage clicks, dead clicks, quick backs, JS errors', source: 'Microsoft Clarity (share of sessions with the behaviour)', meaning: 'Rage clicks: repeated clicks in frustration. Dead clicks: clicks that do nothing. Quick backs: leaving and coming straight back. JS errors: broken scripts.', howToRead: 'Shares of sessions in the last few days. Watch the share, then open Clarity recordings for the pages concerned.', good: 'Low and stable shares; zero JS errors.', act: 'Rage or dead clicks: find the element in Clarity heatmaps and fix it (make it a link, or make it look unclickable). JS errors: send to the developer.' },
      { metric: 'Mobile page speed (Core Web Vitals)', source: 'PageSpeed Insights (from the latest strategy run)', meaning: 'Largest Contentful Paint (LCP), Interaction to Next Paint (INP), Cumulative Layout Shift (CLS).', howToRead: 'Google\'s own thresholds for a "good" experience: LCP 2.5 seconds or less, INP 200 milliseconds or less, CLS 0.1 or less. Real-user (field) data beats lab data when both exist.', good: 'All three in the good range on mobile.', act: 'Slow LCP: preload and resize the hero image, inline critical CSS. Poor CLS: give images and embeds fixed sizes.' },
    ],
    routine: [
      'Engagement rate and conversion rate of search visits: direction.',
      'Landing pages: which pages have many visits but low engagement or no conversions.',
      'Low click-through pages: where the title promises the wrong thing.',
      'Clarity: frustration signals and the pages they happen on.',
      'Mobile speed against Google\'s thresholds.',
      'For each problem page, decide one fix and the number that should move.',
    ],
    improve: [
      'Match the page format to the search intent (number and table for a deadline search, steps for a how-to, a decision table for "do I need to").',
      'Answer the headline in the first two paragraphs, for the reader\'s situation.',
      'Make pages easy to scan: descriptive headings, short paragraphs, tables for decisions, a records checklist.',
      'One clear CTA that matches the reader\'s decision, naming what will be reviewed.',
      'Fast, stable mobile pages.',
      'Fix whatever Clarity shows people struggling with.',
    ],
    intoStrategy: [
      'Each problem page becomes an SXO row: page, signal, problem, fix, expected effect, owner.',
      'Pages with traffic but no conversions get CTA and intent fixes before new content is written for them.',
      'Speed and JS problems go to the developer list.',
    ],
    pitfalls: [
      'Treating a short visit as failure when the answer was complete.',
      'Reading Clarity percentages from a handful of sessions.',
      'Fixing design before checking that the page matches the search intent.',
    ],
  },
  {
    key: 'overall',
    title: 'Overall report',
    what: 'One view of all four channels: SEO, AEO, GEO and SXO, each with its status and headline.',
    why: 'The channels feed each other: rankings (SEO) create the answers (AEO) that AI cites (GEO), and the experience (SXO) turns all of them into enquiries.',
    metrics: [
      { metric: 'Channel status', source: 'Computed from each channel\'s main number against the period before', meaning: 'Doing well, needs watching, or needs attention.', howToRead: 'A starting point, not a verdict: open the channel to see why.', good: 'All channels doing well or watching with a known reason.', act: 'Open any channel that needs attention and follow its reading routine.' },
    ],
    routine: [
      'Read each channel\'s status and headline.',
      'Open the channel that needs attention first.',
      'Look for one cause behind several channels (for example a site problem lowering SEO and SXO together).',
      'Agree the 3 to 5 actions for the month and the numbers that should move.',
    ],
    improve: ['Follow each channel\'s levers; fix shared causes (technical, intent, freshness) first because they lift every channel.'],
    intoStrategy: ['The monthly strategy reads all channels, gives the reasoning, and sets a target above last month for each KPI that has data.'],
    pitfalls: ['Judging the month on one channel.', 'Ignoring a "needs watching" status for several months.'],
  },
];

export const guideFor = (key: string) => CHANNEL_GUIDES.find((g) => g.key === key) || null;

// A compact text version for the strategy AI's instructions.
export function guideForPrompt(): string {
  return [
    'HOW TO READ THE DATA (house standard):',
    ...GENERAL_RULES.map((r) => `- ${r}`),
    ...CHANNEL_GUIDES.filter((g) => g.key !== 'overall').map((g) => `${g.title}: read in this order: ${g.routine.join(' ')} Levers: ${g.improve.join(' ')}`),
  ].join('\n');
}
