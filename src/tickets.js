'use strict';

const { MessageFlags } = require('discord.js');
const config = require('./config');
const ids = require('./ids');

const COMPONENTS_V2 = MessageFlags.IsComponentsV2;
const ALLOWED_MENTIONS = { parse: ['users'] };
const ANSWER_BUDGET = 3400;

const CATEGORIES = [
  {
    key: 'support',
    name: 'General Support',
    optionLabel: 'General support',
    optionEmoji: { id: '1587999970542223360', name: 'support' },
    modalTitle: 'General Support',
    fields: [
      {
        kind: 'text',
        key: 'issue',
        title: 'Please describe what you need support with.',
        subtitle: 'Please include all possible details for full assistance.',
        style: 'long',
        placeholder: 'Ducky has gone missing...',
      },
      {
        kind: 'text',
        key: 'usernames',
        title: 'Include any associated usernames. (Optional)',
        style: 'short',
        placeholder: 'luisgamercool24...',
      },
    ],
  },
  {
    key: 'roles',
    name: 'Role Support',
    optionLabel: 'Roles',
    optionEmoji: { id: '1588000076645666997', name: 'roles' },
    modalTitle: 'Role Support',
    fields: [
      {
        kind: 'static',
        content:
          'All roles you wish to claim must come with proof. If you are unsure how to prove you meet the requirements of a role, refer back to our dashboard channel.',
      },
      {
        kind: 'checkboxGroup',
        key: 'affiliations',
        title: 'Desired roles under Roblox Affiliations:',
        subtitle: 'Select the ones you want to claim.',
        required: false,
        options: [
          'Roblox Employee',
          'Roblox Events',
          'RDC Attendee',
          'Development Studio Head',
          'Roblox Game Owner',
          'Roblox Verified',
        ],
      },
      {
        kind: 'checkboxGroup',
        key: 'visits',
        title: 'Desired roles under Roblox Visits:',
        subtitle: 'Select the ones you want to claim.',
        required: false,
        options: ['Influential', 'Prominent', 'Distinguished', 'Vetted'],
      },
      {
        kind: 'checkboxGroup',
        key: 'industry',
        title: 'Desired roles under Industry & Recognition:',
        subtitle: 'Select the ones you want to claim.',
        required: false,
        options: ['UEFN Creator', 'Lawyer', 'Music Industry', 'Discord Team'],
      },
      {
        kind: 'checkboxGroup',
        key: 'community',
        title: 'Desired roles under Community & Private:',
        subtitle: 'Select the ones you want to claim.',
        required: false,
        options: ['2M+ Networks', '1M+ Networks', '500K+ Networks', 'BEYOND', 'Acclaimed'],
      },
    ],
  },
  {
    key: 'reports',
    name: 'Reports',
    optionLabel: 'Reports',
    optionEmoji: { id: '1587999996060369089', name: 'report' },
    modalTitle: 'Reports',
    fields: [
      {
        kind: 'select',
        key: 'report_type',
        title: 'Are you reporting a user, community/guild, or other?',
        // Label titles are capped at 45 characters, so the modal shows a short
        // label and keeps the full question in the description.
        modalLabel: 'What are you reporting?',
        options: ['User', 'Community', 'Other'],
        placeholder: 'Choose one...',
      },
      {
        kind: 'text',
        key: 'report_user',
        title: 'If you are reporting a user:',
        subtitle: 'Include username, platform, and what they did.',
        placeholder: 'Deus ate my dinner...',
        style: 'long',
        required: false,
      },
      {
        kind: 'text',
        key: 'report_community',
        title: 'If you are reporting a community:',
        subtitle: 'Include name, invite link, and what they did.',
        placeholder: 'VOGUE is too tuff...',
        style: 'long',
        required: false,
      },
      {
        kind: 'text',
        key: 'report_other',
        title: 'If you are reporting something else:',
        subtitle: 'Include what it is and any details.',
        placeholder: "I'm too cool for this server...",
        style: 'long',
        required: false,
      },
    ],
  },
  {
    key: 'appeals',
    name: 'Appeals',
    optionLabel: 'Appeals',
    optionEmoji: { id: '1588000046979481662', name: 'appeal' },
    modalTitle: 'Appeals',
    fields: [
      {
        kind: 'text',
        key: 'punishment',
        title: 'What punishment are you appealing for?',
        subtitle: 'Mute, kick, ban, role loss, ...',
        placeholder: '...',
        style: 'short',
      },
      {
        kind: 'text',
        key: 'why_received',
        title: 'Why did you receive this punishment?',
        subtitle: "Recount what happened even if you're unsure.",
        placeholder: 'Broke rule #34...',
        style: 'short',
      },
      {
        kind: 'text',
        key: 'why_revoke',
        title: 'Why should this punishment be revoked?',
        subtitle: 'False punishment, misunderstanding, overpunished, ...',
        placeholder: 'Misunderstanding...',
        style: 'short',
      },
    ],
  },
];

const CATEGORY_MAP = new Map(CATEGORIES.map((category) => [category.key, category]));

function getCategory(key) {
  return CATEGORY_MAP.get(key) ?? null;
}

// All role names offered in the Role Support ticket modal's checkbox groups,
// across Affiliations, Visits, Industry & Recognition, and Community & Private.
function roleSupportRoleNames() {
  const rolesCategory = CATEGORIES.find((category) => category.key === 'roles');
  if (!rolesCategory) return [];
  return rolesCategory.fields.flatMap((field) => field.options);
}

function isRequired(field) {
  if (typeof field.required === 'boolean') return field.required;
  return !/optional/i.test(field.title ?? '');
}

// A leading "!" on a placeholder marks it as a pre-filled value instead.
function resolvePlaceholder(field) {
  if (typeof field.placeholder !== 'string' || field.placeholder.length === 0) return {};
  if (field.placeholder.startsWith('!')) return { value: field.placeholder.slice(1) };
  return { placeholder: field.placeholder };
}

function buildModalInput(field) {
  const customId = ids.ticketFieldCustomId(field.key);
  const required = isRequired(field);

  switch (field.kind) {
    case 'text': {
      return {
        type: 4,
        custom_id: customId,
        style: field.style === 'long' ? 2 : 1,
        required,
        ...resolvePlaceholder(field),
      };
    }
    case 'select': {
      const component = {
        type: 3,
        custom_id: customId,
        options: field.options.map((option) => ({ label: option, value: option })),
        required,
      };
      if (field.placeholder) component.placeholder = field.placeholder;
      if (!required) component.min_values = 0;
      return component;
    }
    case 'checkboxGroup': {
      const component = {
        type: 22,
        custom_id: customId,
        options: field.options.map((option) => ({ label: option, value: option })),
        required,
      };
      if (!required) {
        component.min_values = 0;
        component.max_values = field.options.length;
      }
      return component;
    }
    case 'radioGroup': {
      return {
        type: 21,
        custom_id: customId,
        options: field.options.map((option) => ({ label: option, value: option })),
        required,
      };
    }
    case 'checkbox': {
      return {
        type: 23,
        custom_id: customId,
        default: Boolean(field.default),
      };
    }
    default:
      throw new Error(`Unknown ticket field kind: ${field.kind}`);
  }
}

function buildModalField(field) {
  if (field.kind === 'static') {
    return { type: 10, content: field.content };
  }

  const label = field.modalLabel ?? field.title;
  const description = field.subtitle ?? (field.modalLabel ? field.title : undefined);
  const built = { type: 18, label };
  if (description) built.description = description;
  built.component = buildModalInput(field);
  return built;
}

function buildTicketModal(category) {
  return {
    custom_id: ids.ticketModalCustomId(category.key),
    title: category.modalTitle,
    components: category.fields.map(buildModalField),
  };
}

function buildCloseModal() {
  return {
    custom_id: ids.closeModalCustomId(),
    title: 'Close Ticket',
    components: [
      {
        type: 18,
        label: 'What was the outcome of this ticket?',
        component: {
          type: 4,
          custom_id: ids.outcomeFieldCustomId(),
          style: 2,
          required: true,
        },
      },
    ],
  };
}

function extractAnswers(category, submittedFields) {
  const byKey = new Map();
  for (const component of submittedFields.values()) {
    const key = ids.parseTicketFieldCustomId(component.customId);
    if (key) byKey.set(key, component);
  }

  const answers = [];
  for (const field of category.fields) {
    if (field.kind === 'static') continue;
    const component = byKey.get(field.key);
    let answer = '';

    if (component) {
      if (field.kind === 'text') {
        answer = typeof component.value === 'string' ? component.value : '';
      } else if (field.kind === 'select' || field.kind === 'checkboxGroup') {
        answer = Array.isArray(component.values) ? component.values.join(', ') : '';
      } else if (field.kind === 'radioGroup') {
        answer = typeof component.value === 'string' ? component.value : '';
      } else if (field.kind === 'checkbox') {
        answer = component.value ? 'Yes' : 'No';
      }
    }

    answers.push({ key: field.key, title: field.title, answer: String(answer).trim() });
  }

  return answers;
}

function extractOutcome(interaction) {
  const fields = interaction.fields?.fields;
  if (!fields) return '';
  const outcome = fields.find(
    (field) => ids.isOutcomeFieldCustomId(field.customId) && typeof field.value === 'string',
  );
  if (outcome) return outcome.value;
  const textInput = fields.find((field) => field.type === 4 && typeof field.value === 'string');
  return textInput?.value ?? '';
}

function sanitizeAnswer(answer) {
  return String(answer ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/`/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncateText(text, maxLength) {
  const suffix = '… (truncated)';
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - suffix.length)).trimEnd()}${suffix}`;
}

// Keeps the whole Ticket Questions display under Discord's 4000 character
// total across all Text Displays in a message.
function formatQuestionAnswers(answers, maxChars = ANSWER_BUDGET) {
  const items = answers.map((entry) => ({
    title: entry.title,
    answer: sanitizeAnswer(entry.answer),
  }));

  const render = (limitPerAnswer) =>
    items
      .map(({ title, answer }) => {
        const shown = answer ? truncateText(answer, limitPerAnswer) : 'N/A';
        return `**${title}**\n\`${shown}\``;
      })
      .join('\n\n');

  let limitPerAnswer = 1200;
  let text = render(limitPerAnswer);
  while (text.length > maxChars && limitPerAnswer > 120) {
    limitPerAnswer = Math.max(120, Math.floor(limitPerAnswer * 0.75));
    text = render(limitPerAnswer);
  }
  if (text.length > maxChars) {
    text = truncateText(text, maxChars);
  }
  return text;
}

function panelDescription() {
  return [
    'If you need any assistance, select an option below. ',
    'Joke or unserious tickets may be deleted without warning.',
    '',
    `${config.emojis.support} **General Support**: Get help with or ask questions.`,
    `${config.emojis.roles} **Role Support**: Apply to receive role(s) from <#${config.dashboardChannelId}>.`,
    '',
    `${config.emojis.report} **Reports**: Report bugs, users, or issues.`,
    `${config.emojis.appeal} **Appeals**: Appeal a punishment given to you.`,
  ].join('\n');
}

function buildPanel() {
  const selectCustomId = ids.panelSelectCustomId();
  const optionValues = {};
  const options = CATEGORIES.map((category) => {
    const value = ids.optionValue(category.key);
    optionValues[value] = category.key;
    return {
      label: category.optionLabel,
      value,
      emoji: { ...category.optionEmoji },
    };
  });

  const payload = {
    flags: COMPONENTS_V2,
    allowedMentions: { ...ALLOWED_MENTIONS },
    components: [
      {
        type: 17,
        components: [
          { type: 14, spacing: 1, divider: false },
          { type: 10, content: `## ${config.emojis.mail} Support Center` },
          { type: 14, spacing: 2, divider: true },
          { type: 10, content: panelDescription() },
          { type: 14, spacing: 2, divider: true },
          { type: 14, spacing: 1, divider: false },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: selectCustomId,
            placeholder: 'Select an option',
            options,
          },
        ],
      },
    ],
  };

  return { payload, selectCustomId, optionValues };
}

function buildTicketPayload(ticket) {
  const category = getCategory(ticket.category);
  const categoryName = category ? category.name : ticket.category;
  const opener = `<@${ticket.openerId}>`;

  const components = [
    { type: 10, content: `${opener} ${config.staffMention}` },
    {
      type: 17,
      spoiler: false,
      components: [
        { type: 10, content: `## ${config.emojis.mail} ${categoryName}` },
        { type: 14, spacing: 2, divider: true },
        {
          type: 10,
          content:
            `${opener}, you have successfully opened a ticket!\n` +
            "Please be patient for a team member's response.\n" +
            'Do not ping any staff while waiting.',
        },
        { type: 14, spacing: 2, divider: true },
      ],
    },
    {
      type: 17,
      spoiler: false,
      components: [
        { type: 10, content: `## ${config.emojis.candles} Ticket Questions` },
        { type: 14, spacing: 2, divider: true },
        { type: 10, content: ticket.questionText || 'N/A' },
        { type: 14, spacing: 2, divider: true },
      ],
    },
  ];

  if (ticket.claimedBy) {
    components.push({ type: 10, content: `Claimed by <@${ticket.claimedBy}>` });
    const buttons = [
      {
        type: 2,
        style: 2,
        label: 'Claimed by',
        custom_id: ticket.claimCustomId,
        disabled: true,
      },
    ];
    if (ticket.closeCustomId) {
      buttons.push({
        type: 2,
        style: 4,
        label: 'Close ticket',
        custom_id: ticket.closeCustomId,
        disabled: Boolean(ticket.closed),
      });
    }
    components.push({ type: 1, components: buttons });
  } else {
    components.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: 'Claim',
          custom_id: ticket.claimCustomId,
          disabled: Boolean(ticket.closed),
        },
      ],
    });
  }

  return {
    flags: COMPONENTS_V2,
    allowedMentions: {
      parse: ['users'],
      roles: [config.staffRoleId],
    },
    components,
  };
}

function buildClosedPayload(closerId, reason) {
  const shownReason = String(reason ?? '').trim() || 'No reason provided.';
  return {
    flags: COMPONENTS_V2,
    allowedMentions: { ...ALLOWED_MENTIONS },
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content: `${config.emojis.greenCheck} Ticket closed by <@${closerId}>.\n**Reason:** ${shownReason}`,
          },
        ],
      },
    ],
  };
}

function buildAutoClosedPayload() {
  return {
    flags: COMPONENTS_V2,
    allowedMentions: { ...ALLOWED_MENTIONS },
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content: `${config.emojis.greenCheck} Ticket closed automatically.\n**Reason:** 72 hour(s) has gone without a reply.`,
          },
        ],
      },
    ],
  };
}

module.exports = {
  CATEGORIES,
  ANSWER_BUDGET,
  getCategory,
  roleSupportRoleNames,
  isRequired,
  resolvePlaceholder,
  buildTicketModal,
  buildCloseModal,
  extractAnswers,
  extractOutcome,
  sanitizeAnswer,
  formatQuestionAnswers,
  panelDescription,
  buildPanel,
  buildTicketPayload,
  buildClosedPayload,
  buildAutoClosedPayload,
};
