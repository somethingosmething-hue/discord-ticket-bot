'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const tickets = require('../src/tickets');
const ids = require('../src/ids');

test('panel payload is Components V2 with randomized values mapped to categories', () => {
  const { payload, selectCustomId, optionValues } = tickets.buildPanel();
  assert.equal(payload.flags, 32768);
  assert.deepEqual(payload.allowedMentions, { parse: ['users'] });
  assert.match(selectCustomId, /^tk:panel:\d+_[a-z0-9]{4}$/);

  const select = payload.components[1].components[0];
  assert.equal(select.type, 3);
  assert.equal(select.custom_id, selectCustomId);
  assert.equal(select.placeholder, 'Select an option');
  assert.equal(select.options.length, 4);

  const labels = select.options.map((option) => option.label);
  assert.deepEqual(labels, ['General support', 'Roles', 'Reports', 'Appeals']);

  const mapped = Object.values(optionValues).sort();
  assert.deepEqual(mapped, ['appeals', 'reports', 'roles', 'support']);
  for (const option of select.options) {
    assert.match(option.value, /^tk:opt:[a-z]+:[a-z0-9]{7}$/);
    assert.ok(optionValues[option.value]);
    assert.equal(ids.parseOptionValue(option.value), optionValues[option.value]);
    assert.ok(option.emoji.id);
  }
});

test('panel container has the expected header and description emojis', () => {
  const { payload } = tickets.buildPanel();
  const container = payload.components[0];
  assert.equal(container.type, 17);
  const textDisplays = container.components.filter((c) => c.type === 10);
  assert.equal(textDisplays[0].content, '## <a:mailnoti:1588007604037222482> Support Center');
  const body = textDisplays[1].content;
  assert.match(body, /<:support:1587999970542223360> \*\*General Support\*\*: Get help with or ask questions\./);
  assert.match(body, /<:roles:1588000076645666997> \*\*Role Support\*\*: Apply to receive role\(s\) from <#1587978266311004180>\./);
  assert.match(body, /<:report:1587999996060369089> \*\*Reports\*\*: Report bugs, users, or issues\./);
  assert.match(body, /<:appeal:1588000046979481662> \*\*Appeals\*\*: Appeal a punishment given to you\./);
  assert.match(body, /Joke or unserious tickets may be deleted without warning\./);
});

function assertModalLimits(modal) {
  assert.ok(modal.title.length <= 45, `title too long: ${modal.title}`);
  assert.ok(modal.components.length <= 5, `${modal.title} has too many top-level components`);
  for (const component of modal.components) {
    if (component.type !== 18) continue;
    assert.ok(component.label.length <= 45, `label too long: ${component.label}`);
    if (component.description !== undefined) {
      assert.ok(component.description.length <= 100, `description too long: ${component.description}`);
    }
  }
}

test('every category modal stays within Discord limits', () => {
  for (const category of tickets.CATEGORIES) {
    assertModalLimits(tickets.buildTicketModal(category));
  }
  assertModalLimits(tickets.buildCloseModal());
});

test('general support modal fields and required flags', () => {
  const modal = tickets.buildTicketModal(tickets.getCategory('support'));
  assert.equal(modal.title, 'General Support');
  assert.equal(modal.components.length, 2);
  assert.equal(modal.components[0].label, 'Please describe what you need support with.');
  assert.equal(modal.components[0].description, 'Please include all possible details for full assistance.');
  assert.equal(modal.components[0].component.style, 2);
  assert.equal(modal.components[0].component.placeholder, 'Ducky has gone missing...');
  assert.equal(modal.components[0].component.required, true);
  assert.equal(modal.components[1].label, 'Include any associated usernames. (Optional)');
  assert.equal(modal.components[1].component.style, 1);
  assert.equal(modal.components[1].component.placeholder, 'luisgamercool24...');
  assert.equal(modal.components[1].component.required, false);
});

test('role support modal has static notice and four checkbox groups', () => {
  const modal = tickets.buildTicketModal(tickets.getCategory('roles'));
  assert.equal(modal.components.length, 5);
  assert.equal(modal.components[0].type, 10);
  assert.match(modal.components[0].content, /All roles you wish to claim must come with proof/);

  const groups = modal.components.slice(1);
  assert.deepEqual(
    groups.map((g) => g.label),
    [
      'Desired roles under Roblox Affiliations:',
      'Desired roles under Roblox Visits:',
      'Desired roles under Industry & Recognition:',
      'Desired roles under Community & Private:',
    ],
  );
  for (const group of groups) {
    assert.equal(group.type, 18);
    assert.equal(group.description, 'Select the ones you want to claim.');
    assert.equal(group.component.type, 22);
    assert.equal(group.component.required, false);
    assert.equal(group.component.min_values, 0);
    assert.ok(group.component.options.length <= 10);
  }
  assert.deepEqual(
    groups[0].component.options.map((o) => o.label),
    ['Roblox Employee', 'Roblox Events', 'RDC Attendee', 'Development Studio Head', 'Roblox Game Owner', 'Roblox Verified'],
  );
  assert.deepEqual(
    groups[1].component.options.map((o) => o.label),
    ['Influential', 'Prominent', 'Distinguished', 'Vetted'],
  );
  assert.deepEqual(
    groups[2].component.options.map((o) => o.label),
    ['UEFN Creator', 'Lawyer', 'Music Industry', 'Discord Team'],
  );
  assert.deepEqual(
    groups[3].component.options.map((o) => o.label),
    ['2M+ Networks', '1M+ Networks', '500K+ Networks', 'BEYOND', 'Acclaimed'],
  );
});

test('reports modal uses a select and optional long-answer fields', () => {
  const category = tickets.getCategory('reports');
  const modal = tickets.buildTicketModal(category);
  assert.equal(modal.components.length, 4);
  assert.equal(modal.components[0].component.type, 3);
  assert.equal(modal.components[0].component.required, true);
  assert.equal(modal.components[0].component.placeholder, 'Choose one...');
  assert.deepEqual(
    modal.components[0].component.options.map((o) => o.label),
    ['User', 'Community', 'Other'],
  );
  assert.equal(modal.components[1].component.style, 2);
  assert.equal(modal.components[1].component.required, false);
  assert.equal(modal.components[1].description, 'Include username, platform, and what they did.');
  assert.equal(modal.components[2].description, 'Include name, invite link, and what they did.');
  assert.equal(modal.components[3].description, 'Include what it is and any details.');
  assert.equal(modal.components[3].component.value, "I'm too cool for this server...");
  assert.equal(modal.components[3].component.placeholder, undefined);
  assert.equal(category.fields[0].title, 'Are you reporting a user, community/guild, or other?');
});

test('appeals modal has three required short inputs with subtitles', () => {
  const modal = tickets.buildTicketModal(tickets.getCategory('appeals'));
  assert.equal(modal.components.length, 3);
  assert.deepEqual(
    modal.components.map((c) => c.description),
    [
      'Mute, kick, ban, role loss, ...',
      "Recount what happened even if you're unsure.",
      'False punishment, misunderstanding, overpunished, ...',
    ],
  );
  for (const component of modal.components) {
    assert.equal(component.component.type, 4);
    assert.equal(component.component.style, 1);
    assert.equal(component.component.required, true);
  }
  assert.equal(modal.components[0].label, 'What punishment are you appealing for?');
  assert.equal(modal.components[0].component.placeholder, '...');
  assert.equal(modal.components[1].component.placeholder, 'Broke rule #34...');
});

test('! prefix on a placeholder becomes a prefilled value', () => {
  assert.deepEqual(tickets.resolvePlaceholder({ placeholder: '!hello' }), { value: 'hello' });
  assert.deepEqual(tickets.resolvePlaceholder({ placeholder: 'hello' }), { placeholder: 'hello' });
  assert.deepEqual(tickets.resolvePlaceholder({}), {});
});

test('extractAnswers returns every question in order with N/A fallback', () => {
  const category = tickets.getCategory('reports');
  const fields = new Map([
    [
      ids.ticketFieldCustomId('report_type'),
      { type: 3, customId: ids.ticketFieldCustomId('report_type'), values: ['User'] },
    ],
    [
      ids.ticketFieldCustomId('report_user'),
      { type: 4, customId: ids.ticketFieldCustomId('report_user'), value: 'someuser on Discord did a thing' },
    ],
    [
      ids.ticketFieldCustomId('report_community'),
      { type: 4, customId: ids.ticketFieldCustomId('report_community'), value: '   ' },
    ],
  ]);

  const answers = tickets.extractAnswers(category, fields);
  assert.equal(answers.length, 4);
  assert.equal(answers[0].answer, 'User');
  assert.equal(answers[0].title, 'Are you reporting a user, community/guild, or other?');
  assert.equal(answers[1].answer, 'someuser on Discord did a thing');
  assert.equal(answers[2].answer, '');
  assert.equal(answers[3].answer, '');

  const text = tickets.formatQuestionAnswers(answers);
  assert.match(text, /\*\*If you are reporting a community:\*\*\n`N\/A`/);
  assert.match(text, /\*\*If you are reporting something else:\*\*\n`N\/A`/);
});

test('checkbox answers join with commas and stay within the text budget', () => {
  const category = tickets.getCategory('roles');
  const fields = new Map();
  for (const [key, values] of Object.entries({
    affiliations: ['Roblox Employee', 'RDC Attendee'],
    visits: ['Vetted'],
    industry: ['Lawyer'],
    community: ['BEYOND', 'Acclaimed'],
  })) {
    const customId = ids.ticketFieldCustomId(key);
    fields.set(customId, { type: 22, customId, values });
  }
  const answers = tickets.extractAnswers(category, fields);
  assert.equal(answers.length, 4);
  assert.equal(answers[0].answer, 'Roblox Employee, RDC Attendee');
  assert.equal(answers[3].answer, 'BEYOND, Acclaimed');

  const longAnswers = answers.map((entry, index) => ({
    ...entry,
    answer: index === 0 ? 'x'.repeat(5000) : entry.answer,
  }));
  const rendered = tickets.formatQuestionAnswers(longAnswers);
  assert.ok(rendered.length <= tickets.ANSWER_BUDGET);
  assert.match(rendered, /truncated/);
});

test('ticket payload supports unclaimed, claimed and closed states', () => {
  const base = {
    category: 'reports',
    openerId: '111',
    questionText: '**Q**\n`A`',
    claimCustomId: 'tk:claim:abc',
    closeCustomId: null,
    claimedBy: null,
    closed: false,
  };

  const unclaimed = tickets.buildTicketPayload(base);
  assert.equal(unclaimed.flags, 32768);
  assert.deepEqual(unclaimed.allowedMentions, { parse: ['users'], roles: ['1587997730192761083'] });
  assert.equal(unclaimed.components[0].content, '<@111> <@&1587997730192761083>');
  assert.equal(unclaimed.components[1].components[0].content, '## <a:mailnoti:1588007604037222482> Reports');
  assert.equal(unclaimed.components[2].components[0].content, '## <a:candleswhite:1588020414758522920> Ticket Questions');
  assert.equal(unclaimed.components[2].components[2].content, '**Q**\n`A`');
  const unclaimedRow = unclaimed.components[unclaimed.components.length - 1];
  assert.deepEqual(unclaimedRow.components, [
    { type: 2, style: 2, label: 'Claim', custom_id: 'tk:claim:abc', disabled: false },
  ]);

  const claimed = tickets.buildTicketPayload({
    ...base,
    claimedBy: '222',
    closeCustomId: 'tk:close:xyz',
  });
  assert.ok(
    claimed.components.some((c) => c.type === 10 && c.content === 'Claimed by <@222>'),
  );
  const claimedRow = claimed.components[claimed.components.length - 1];
  assert.deepEqual(claimedRow.components, [
    { type: 2, style: 2, label: 'Claimed by', custom_id: 'tk:claim:abc', disabled: true },
    { type: 2, style: 4, label: 'Close ticket', custom_id: 'tk:close:xyz', disabled: false },
  ]);

  const closed = tickets.buildTicketPayload({
    ...base,
    claimedBy: '222',
    closeCustomId: 'tk:close:xyz',
    closed: true,
  });
  const closedRow = closed.components[closed.components.length - 1];
  assert.equal(closedRow.components.every((button) => button.disabled), true);
});

test('closed and auto-closed payloads match the expected copy', () => {
  const manual = tickets.buildClosedPayload('999', 'Resolved the issue');
  assert.equal(manual.flags, 32768);
  assert.deepEqual(manual.allowedMentions, { parse: ['users'] });
  assert.equal(
    manual.components[0].components[0].content,
    '<:greencheck:1588022334827008010> Ticket closed by <@999>.\n**Reason:** Resolved the issue',
  );

  const auto = tickets.buildAutoClosedPayload();
  assert.equal(
    auto.components[0].components[0].content,
    '<:greencheck:1588022334827008010> Ticket closed automatically.\n**Reason:** 72 hour(s) has gone without a reply.',
  );
});

test('close modal asks for the outcome as a required paragraph', () => {
  const modal = tickets.buildCloseModal();
  assert.equal(modal.title, 'Close Ticket');
  assert.equal(modal.components.length, 1);
  assert.equal(modal.components[0].label, 'What was the outcome of this ticket?');
  assert.equal(modal.components[0].component.type, 4);
  assert.equal(modal.components[0].component.style, 2);
  assert.equal(modal.components[0].component.required, true);
  assert.equal(ids.isOutcomeFieldCustomId(modal.components[0].component.custom_id), true);
});
