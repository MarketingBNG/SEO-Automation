// SEO Lab (its adapter copies in lib/seolab): the writer prompt stays on topic and clean: facts and client questions that fit the keyword, no repeated
// lessons, reader-question headings in the keyword plan, and the lab's Google AI Overview without page chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { topicScore, factsFor, relevantTo, dropRepeats, insightLines } from '../lib/seolab/promptHygiene';
import { chooseKeywords, planForPrompt } from '../lib/seolab/keywordPlanner';

test('facts: an EIN post gets EIN facts, not ITIN facts that only share "number"', () => {
  const rows = [
    { claim: 'If an ITIN is lost, do not apply for a new number: call the IRS to look it up' },
    { claim: 'Form W-7 line 6b asks for a foreign tax I.D. number' },
    { claim: 'An EIN is free directly from the IRS' },
    { claim: 'A foreign applicant without an SSN or ITIN can get an EIN by fax or mail with Form SS-4' },
  ];
  const got = factsFor('identification number ein', rows).map((r) => r.claim);
  assert.deepEqual(got.length, 2);
  assert.ok(got.every((c) => /\bEIN\b/.test(c)));
});

test('facts: a keyword of common words needs two of them, so "from" or "india" alone is not enough', () => {
  const rows = [
    { claim: 'Treaty withholding at 15% is US$11,850, so the Indian company receives US$67,150.' },
    { claim: 'For Indian tax, income for FY 2025-26 is still returned under the Income-tax Act, 1961.' },
    { claim: 'Company registration in a US state from India needs Form FC to the AD bank first.' },
  ];
  const got = factsFor('company registration in usa from india', rows).map((r) => r.claim);
  assert.deepEqual(got, ['Company registration in a US state from India needs Form FC to the AD bank first.']);
});

test('facts: near-duplicate claims are given once', () => {
  const rows = [
    { claim: 'Article 10 of the India-US tax treaty caps dividend withholding at 15% for a company owning at least 10% of the voting stock, 25% otherwise.' },
    { claim: 'India-US treaty Article 10: dividend withholding not to exceed 15% where the company owns at least 10% of voting stock; 25% otherwise' },
  ];
  assert.equal(factsFor('india us treaty dividend withholding', rows).length, 1);
});

test('client questions: only the ones about the keyword', () => {
  const rows = [
    { overview: '- A scheduled call was missed, and the client accepted the apology.' },
    { overview: '- The client asked how to get an EIN for a new Delaware company without an SSN.' },
  ];
  const got = relevantTo('identification number ein', rows, (r) => r.overview, 5);
  assert.equal(got.length, 1);
  assert.match(got[0].overview, /EIN/);
  assert.equal(insightLines('- - First question'), '- First question');
});

test('topicScore: a short topic word matches as a whole word only', () => {
  assert.equal(topicScore('ein', 'Being a protein'), 0);
  assert.ok(topicScore('ein', 'Apply for an EIN') > 0);
});

test('memory: lines that repeat a lesson or an earlier line are dropped', () => {
  const lessons = '- Cite regulation 10(4) of the Overseas Investment Regulations, 2022 for Form APR, not regulation 9, in every US entity setup post.';
  const memory = [
    'MEMORY (what this team has learned):',
    '- [lesson, seen 7x] Cite regulation 10(4) of the Overseas Investment Regulations, 2022 for Form APR, not regulation 9, in every US entity setup post for Indian founders.',
    '- [lesson, seen 4x] Quote the 1040-NR due date with both triggers, April 15 and June 15.',
    '- [lesson, seen 3x] Give the 1040-NR due date with both triggers: April 15 and June 15.',
  ].join('\n');
  const out = dropRepeats(memory, lessons);
  assert.equal(out.split('\n').filter((l) => l.startsWith('- ')).length, 1);
  assert.match(out, /^MEMORY/);
  assert.equal(dropRepeats('MEMORY:\n- [lesson] ' + lessons.slice(2), lessons), '');
  assert.equal(dropRepeats('No bullets here, just one rule.'), 'No bullets here, just one rule.');
});

test('keyword plan: headings are reader questions, and a misnamed search stays out of headings', () => {
  const plan = {
    secondary: [
      { keyword: 'employee identification number', volume: 60500 },
      { keyword: 'irs ein', volume: 60500 },
      { keyword: 'ein lookup', volume: 47500 },
      { keyword: 'ein number lookup', volume: 40500 },
    ],
  };
  const chosen = chooseKeywords(plan, 'identification number ein');
  const place = (k: string) => chosen.placement.find((p: any) => p.keyword === k)?.place || '';
  assert.match(place('employee identification number'), /never in a heading/);
  assert.match(place('employee identification number'), /Employer Identification Number/);
  assert.match(place('irs ein'), /reader's question/);
  assert.match(place('irs ein'), /never a bare keyword label/);
  assert.doesNotMatch(planForPrompt(chosen), /\(as a natural section title\)/);
});

test('client questions: only the lines on this topic, not every approved meeting theme', async () => {
  const { clientQuestionLines } = await import('../lib/seolab/promptHygiene');
  const insights = [
    { overview: '- How do I claim foreign tax credit in the US for tax paid in India?\n- Which Delaware entity should my startup choose for investors?' },
    { overview: '- Do I need to file US taxes from India if I moved back mid-year?\n- Paying for property in installments in India' },
  ];
  const got = clientQuestionLines('filing us taxes from india', insights);
  assert.ok(got.some((l) => /foreign tax credit/i.test(l)));
  assert.ok(got.some((l) => /moved back/i.test(l)));
  assert.ok(!got.some((l) => /Delaware|property/i.test(l)));
});

test('AI Overview: lowercase site chips, doubled names and glued source names are taken out of the text', async () => {
  const { cleanAiOverview } = await import('../lib/openserp/aiOverview');
  const raw = 'AI Overview US citizens in India must file Form 1040 every year www.ustaxfiling.in+3 and may use the foreign tax credit. Golding & Golding, Golding & Golding, Residency follows the Substantial Presence Test.India For NRI+2 AI responses may include mistakes.';
  const { text, sources } = cleanAiOverview(raw);
  assert.ok(!/\+\d/.test(text), text);
  assert.ok(!/ustaxfiling|Golding|India For NRI/.test(text), text);
  assert.match(text, /Substantial Presence Test\./);
  assert.ok(sources.includes('ustaxfiling.in'));
  assert.ok(sources.includes('Golding & Golding'));
  assert.ok(sources.includes('India For NRI'));
  // Case-insensitive: the same source twice is listed once.
  const twice = cleanAiOverview('Rule one Example Site+2 rule two example site+1');
  assert.equal(twice.sources.filter((s) => s.toLowerCase() === 'example site').length, 1);
});

test('keyword plan: tidy keywords, one heading per theme, tracked keywords on the subject only', () => {
  const plan = {
    secondary: [
      { keyword: 'u.s.citizen living abroad taxes', volume: 900 },
      { keyword: 'tax expat us', volume: 800 },
      { keyword: 'taxes for expats', volume: 700 },
      { keyword: 'us tax return for nri', volume: 600 },
      { keyword: 'foreign tax credit india us', volume: 500 },
    ],
    questions: [],
    tracked: [
      { keyword: 'itin india', position: 12, volume: 300 },
      { keyword: 'ein number india', position: 8, volume: 200 },
      { keyword: 'us tax filing from india for nri', position: 15, volume: 100 },
    ],
  };
  const chosen = chooseKeywords(plan, 'filing us taxes from india');
  assert.ok(chosen.secondary.some((s) => s.keyword === 'u.s. citizen living abroad taxes'), JSON.stringify(chosen.secondary.map((s) => s.keyword)));
  const headings = chosen.placement.filter((p) => p.type === 'secondary' && /H2 or H3/.test(p.place)).map((p) => p.keyword);
  assert.equal(headings.filter((k) => /abroad|expat/i.test(k)).length, 1, JSON.stringify(headings));
  const tracked = chosen.tracked.map((t) => t.keyword);
  assert.ok(!tracked.includes('itin india') && !tracked.includes('ein number india'), JSON.stringify(tracked));
  assert.ok(tracked.includes('us tax filing from india for nri'), JSON.stringify(tracked));
});

test('refresh: the page being refreshed is found in the notes and taken out of links and "our pages"', async () => {
  const { refreshUrlFrom, dropRefreshTarget } = await import('../lib/seolab/refreshContext');
  const url = refreshUrlFrom('Refresh of https://usaindiacfo.com/insights/us-tax-filing-india/. Rank 14.');
  assert.equal(url, 'https://usaindiacfo.com/insights/us-tax-filing-india/');
  const brief: any = {
    internalLinks: [{ title: 'Old', url: 'https://www.usaindiacfo.com/insights/us-tax-filing-india' }, { title: 'ITIN', url: 'https://usaindiacfo.com/insights/itin/' }],
    ownRankings: [{ keys: ['us tax filing india', 'https://usaindiacfo.com/insights/us-tax-filing-india/'], position: 14.2, impressions: 320 }],
  };
  const row = dropRefreshTarget(brief, url);
  assert.deepEqual(brief.internalLinks.map((l) => l.title), ['ITIN']);
  assert.equal(brief.ownRankings.length, 0);
  assert.equal(row?.impressions, 320);
  assert.equal(refreshUrlFrom('Write about EINs'), '');
});

test('AI Overview: a sentence end glued to a chip is not a web address, and firm suffixes stay with the name', async () => {
  const { cleanAiOverview } = await import('../lib/openserp/aiOverview');
  const raw = 'You can register online \u2014no visit needed. S-Corps are not open to non-residents in the U.S.Wise+1 Keep the notes.Wise+2 Adopt bylaws. Braj Aggarwal, CPA, Braj Aggarwal, CPA, Get an EIN with Form SS-4. Braj Aggarwal, CPA, P.C.+3';
  const { text, sources } = cleanAiOverview(raw);
  assert.ok(!/\u2014/.test(text), text);
  assert.match(text, /online, no visit needed/);
  assert.match(text, /in the U\.S\. Keep the notes\. Adopt bylaws\./);
  assert.ok(!/Braj|Wise/.test(text), text);
  assert.ok(sources.includes('Wise'), JSON.stringify(sources));
  assert.ok(sources.includes('Braj Aggarwal, CPA'), JSON.stringify(sources));
  assert.ok(!sources.some((x) => /U\.S\.Wise|notes\.Wise|^P\.C\.$/.test(x)), JSON.stringify(sources));
});

test('AI Overview: "AI Mode reply for" opening and site addresses glued to a sentence end', async () => {
  const { cleanAiOverview } = await import('../lib/openserp/aiOverview');
  const raw = 'AI Mode reply for apr filing services india In India, APR is filed through the AD bank each year window.crossbordertaxdesk.com+2 A flat fee.www.incometaxindia.gov.in+1 Read the PDF.www.incometaxindia.gov.in+2 See incometaxindia.gov.in+3 and easyaccounting.co.in+1';
  const { text, sources } = cleanAiOverview(raw);
  assert.match(text, /^In India, APR/);
  assert.match(text, /each year window\. A flat fee\. Read the PDF\. See and/);
  assert.ok(!/\.(com|in)\b/.test(text), text);
  for (const s of ['crossbordertaxdesk.com', 'incometaxindia.gov.in', 'easyaccounting.co.in']) assert.ok(sources.includes(s), JSON.stringify(sources));
  assert.equal(sources.filter((s) => /incometaxindia/.test(s)).length, 1, JSON.stringify(sources));
});

test('keyword plan: another meaning of the keyword and off-subject questions stay out', () => {
  const apr = chooseKeywords({
    secondary: [
      { keyword: 'apr filing due date', volume: 10 }, { keyword: 'open apr file', volume: 10 }, { keyword: 'apr file format', volume: 10 },
      { keyword: 'apr file extension', volume: 10 }, { keyword: 'non mi apre i file pdf', volume: 10 },
    ],
    questions: [], tracked: [],
  }, 'apr filing');
  assert.deepEqual(apr.secondary.map((s) => s.keyword), ['apr filing due date']);
  const services = chooseKeywords({
    secondary: [],
    questions: [
      { keyword: 'Which tax filing service is best in India?', source: 'Google People also ask' },
      { keyword: 'How much does CA cost for filing an ITR?', source: 'Google People also ask' },
      { keyword: 'How to do APR filing?', source: 'Google People also ask' },
      { keyword: 'What is the due date for APR filing?', source: 'Google People also ask' },
    ],
    tracked: [{ keyword: 'cfo services with best cross-border compliance expertise', position: 1, volume: 50 }],
  }, 'apr filing services india');
  assert.deepEqual(services.questions.map((q) => q.keyword), ['How to do APR filing?', 'What is the due date for APR filing?']);
  assert.equal(services.tracked.length, 0);
});
