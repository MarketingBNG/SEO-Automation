// Website revenue: which Zoho Lead Source is which website channel, and which deal stage is money.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelOf, monthsOf, stageKind } from '../lib/websiteRevenue';

test('Zoho lead sources map to website channels', () => {
  assert.equal(channelOf('Calendly'), 'calendly');
  assert.equal(channelOf('Call'), 'phone');
  assert.equal(channelOf('Email'), 'email');
  assert.equal(channelOf('Whatsapp'), 'whatsapp');
  assert.equal(channelOf('WhatsApp - USAINDIACFO-+917232075551'), 'whatsapp');
  assert.equal(channelOf('USAIndiaCFO Site'), 'form');
  assert.equal(channelOf('Website'), 'form');
  assert.equal(channelOf('Google Landing Page'), 'form');
  assert.equal(channelOf('Landing Page'), 'check');
  for (const s of ['ig', 'fb', 'Meta - Landing Page', 'Canada Meta Ads', 'Incorporation LinkdIn', 'Ref by NG', 'Reference', '', null]) assert.equal(channelOf(s as any), null, String(s));
});

test("this account's deal stages: won, open or lost", () => {
  for (const s of ['Project In Progress', 'Deal Complete', 'Project Completed', 'Commercials Accepted', 'Closed Won']) assert.equal(stageKind(s), 'won', s);
  for (const s of ['Open Deal Flow', 'Qualified Deal', '']) assert.equal(stageKind(s), 'open', s);
  for (const s of ['Deal Lost', 'Closed Lost']) assert.equal(stageKind(s), 'lost', s);
});

test('the months a 3-month window touches', () => {
  assert.deepEqual(monthsOf(new Date('2026-09-11T00:00:00Z'), new Date('2026-12-11T10:00:00Z')), ['2026-09', '2026-10', '2026-11', '2026-12']);
});
