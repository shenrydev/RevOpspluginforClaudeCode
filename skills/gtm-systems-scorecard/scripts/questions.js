// The content of the scorecard: the six areas, the thirty questions, the four
// answer levels of each, what good looks like, a first step, an impact weight
// and an optional free tool. Data only. No logic lives here and nothing is loaded.
//
// Each question:
//   id      unique, lowercase letters, digits and hyphens.
//   area    the id of one of the six areas.
//   text    the question, in plain words.
//   levels  exactly four statements, weakest first. Each is something a
//           person could observe, worth 0, 1, 2 and 3 points in that order.
//   good    one or two sentences on what good looks like.
//   step    one concrete first step that fits in a week or two.
//   weight  1, 2 or 3. How much damage a gap here does to everything else:
//           3 means other systems depend on it, 2 means it costs time or
//           money every week, 1 means it is worth fixing but little else
//           waits on it. The weight never changes a score. It only breaks
//           ties when the gaps are ranked.
//   tool    optional. The id of a free tool in TOOLS that helps with this gap.
"use strict";

const AREAS = [
  { id: "crm", name: "CRM data quality", short: "CRM data" },
  { id: "routing", name: "Lead routing and speed to lead", short: "Routing" },
  { id: "pipeline", name: "Pipeline and forecasting", short: "Pipeline" },
  { id: "reporting", name: "Reporting and attribution", short: "Reporting" },
  { id: "tools", name: "Tools and automation", short: "Tools" },
  { id: "ai", name: "AI and agent readiness", short: "AI readiness" },
];

// The free tools a gap may point to. Every address is fixed here.
const TOOLS = {
  "speed-to-lead-calculator": {
    name: "Speed-to-Lead Calculator",
    url: "https://seankhenry.com/tools/speed-to-lead-calculator",
  },
  "crm-dedupe-auditor": {
    name: "CRM Dedupe Auditor",
    url: "https://seankhenry.com/tools/crm-dedupe-auditor",
  },
  "rev-share-payout-calculator": {
    name: "Rev Share and Payout Calculator",
    url: "https://seankhenry.com/tools/rev-share-payout-calculator",
  },
  "dedupe-cli": {
    name: "Dedupe CLI",
    url: "https://seankhenry.com/tools/dedupe-cli",
  },
  "gtm-agent-skills": {
    name: "GTM Agent Skills",
    url: "https://seankhenry.com/tools/gtm-agent-skills",
  },
  "gtm-mcp-server": {
    name: "GTM MCP Server",
    url: "https://seankhenry.com/tools/gtm-mcp-server",
  },
  "revops-plugin": {
    name: "RevOps Plugin",
    url: "https://seankhenry.com/tools/revops-plugin",
  },
  "awesome-gtm-engineering": {
    name: "Awesome GTM Engineering",
    url: "https://seankhenry.com/tools/awesome-gtm-engineering",
  },
  "agent-guardrail-starter": {
    name: "Agent Guardrail Starter",
    url: "https://seankhenry.com/tools/agent-guardrail-starter",
  },
};

const QUESTIONS = [
  // 1. CRM data quality
  {
    id: "crm-duplicates",
    area: "crm",
    text: "How are duplicate accounts, contacts and leads handled?",
    levels: [
      "Nobody checks for duplicates.",
      "Duplicates are cleaned up by hand when someone complains.",
      "Duplicates are checked for on a schedule.",
      "Duplicates are blocked at entry and at import, and checked for on a schedule.",
    ],
    good: "A new record is matched against what is already there before it is saved, and a scheduled check catches what slips through. Someone owns the merge rules.",
    step: "Export your accounts and contacts, run a duplicate check on the file, and count the pairs. That count is your baseline.",
    weight: 3,
    tool: "crm-dedupe-auditor",
  },
  {
    id: "crm-required-fields",
    area: "crm",
    text: "Which fields must be filled in before a record can move forward?",
    levels: [
      "No fields are required.",
      "A few fields are required, and people type filler to get past them.",
      "Required fields are set for each stage, and filler is rare.",
      "Required fields are set for each stage, use pick lists or validation, and their fill rates are reviewed.",
    ],
    good: "Each stage asks only for the fields the next team needs, in a form that cannot hold filler, and someone looks at the fill rates.",
    step: "Pick the five fields your reports depend on most and measure how often each one is blank or holds filler.",
    weight: 2,
  },
  {
    id: "crm-ownership",
    area: "crm",
    text: "Does every open lead, account and deal have an owner who still works here?",
    levels: [
      "Nobody knows how many records have no owner or belong to someone who left.",
      "Records are reassigned when someone notices.",
      "A report of records with no active owner is worked on a schedule.",
      "Records are reassigned by rule when someone leaves or a territory changes, and exceptions are reported.",
    ],
    good: "No open record sits with a person who has left. Reassignment is part of offboarding and of every territory change.",
    step: "Run one report of open leads, accounts and deals owned by inactive users, and reassign them this week.",
    weight: 2,
  },
  {
    id: "crm-definitions",
    area: "crm",
    text: "Are your key fields and stages defined in writing?",
    levels: [
      "There are no written definitions.",
      "Definitions live in one person's head or an old slide deck.",
      "Definitions are written down where reps can find them, but are not kept current.",
      "Definitions are written, linked from the CRM, have a named owner, and are updated when the process changes.",
    ],
    good: "Anyone can look up what a qualified lead, each deal stage and each key field means, and two people asked the same question give the same answer.",
    step: "Write one page that defines your lead statuses and deal stages, and get sales and marketing to agree to it.",
    weight: 2,
  },
  {
    id: "crm-stale-records",
    area: "crm",
    text: "What happens to records nobody has touched in a long time?",
    levels: [
      "They pile up.",
      "They are cleared out in a one-off cleanup every few years.",
      "A scheduled report flags stale records and someone works through it.",
      "Stale records are flagged, closed or archived by a written rule that runs on its own.",
    ],
    good: "A written rule says how long a lead or a deal may sit untouched before it is closed, recycled or archived, and the rule runs without anyone remembering it.",
    step: "Count the open leads and deals with no activity in the last 180 days, and decide what should happen to them.",
    weight: 1,
  },

  // 2. Lead routing and speed to lead
  {
    id: "routing-assignment",
    area: "routing",
    text: "How does a new inbound lead get to a rep?",
    levels: [
      "A person reads a shared inbox or list and hands leads out.",
      "Rules exist, but someone fixes assignments by hand most days.",
      "Leads are assigned automatically by written rules, and exceptions go to a named queue.",
      "Leads are assigned automatically, the rules are written and versioned, and each assignment records the rule that made it.",
    ],
    good: "Every lead reaches the right rep without a person in the middle, and you can say why any one lead went where it did.",
    step: "Write down the rules you actually use today, in order, including the ones people apply by hand.",
    weight: 3,
  },
  {
    id: "routing-response-time",
    area: "routing",
    text: "Do you know how long a new lead waits for a first response?",
    levels: [
      "It has never been measured.",
      "It was measured once, or is estimated from memory.",
      "It is reported each month as one average.",
      "It is worked out for each lead from timestamps, with the median and the slowest tenth, and reviewed every week.",
    ],
    good: "Response time is measured lead by lead from when the lead arrived to the first real reply, and the slow tail is looked at, not just the average.",
    step: "Export last month's leads with the created time and the first response time, and work out the median wait.",
    weight: 3,
    tool: "speed-to-lead-calculator",
  },
  {
    id: "routing-target",
    area: "routing",
    text: "Is there a response time target, and what happens when a lead misses it?",
    levels: [
      "There is no target.",
      "There is a target, but nobody checks it.",
      "Leads that missed the target are reported after the fact.",
      "A lead that passes the target raises an alert or is reassigned automatically.",
    ],
    good: "The team has one stated target, and a lead that is about to miss it gets attention while it can still be saved.",
    step: "Agree one target in minutes for inbound leads, write it down, and list last week's leads that missed it.",
    weight: 2,
    tool: "speed-to-lead-calculator",
  },
  {
    id: "routing-after-hours",
    area: "routing",
    text: "What happens to leads that arrive outside working hours?",
    levels: [
      "They wait until someone logs in.",
      "They get an automatic reply, but no person or queue picks them up first.",
      "A named person or queue covers them, and their response time is measured on its own.",
      "They are covered by a schedule or an automated first step with a handoff, measured on their own, and reviewed.",
    ],
    good: "You know what share of leads arrive after hours, who or what answers them, and how long they wait compared with daytime leads.",
    step: "Split last month's leads into business hours and after hours, and compare the two response times.",
    weight: 2,
    tool: "speed-to-lead-calculator",
  },
  {
    id: "routing-existing-accounts",
    area: "routing",
    text: "What happens when a lead comes from a company you already have as an account or an open deal?",
    levels: [
      "It goes to whoever is next, with no check.",
      "Reps sort it out among themselves after they collide.",
      "Someone checks for an existing account by hand before assigning.",
      "The lead is matched to the existing account automatically and sent to its owner.",
    ],
    good: "A lead from a known company lands with the person who already owns that relationship, so the buyer never hears from two reps.",
    step: "Take last month's inbound leads and count how many came from a company that already had an owner.",
    weight: 2,
  },

  // 3. Pipeline and forecasting
  {
    id: "pipeline-stage-criteria",
    area: "pipeline",
    text: "What moves a deal from one stage to the next?",
    levels: [
      "The rep's feel for the deal.",
      "Stages have loose descriptions that reps read differently.",
      "Each stage has written exit criteria based on something the buyer did.",
      "Exit criteria are written, enforced with required fields, and spot checked in deal reviews.",
    ],
    good: "A deal's stage tells you what the buyer has done, not how the rep feels, and two reps would put the same deal in the same stage.",
    step: "For each stage, write the one buyer action that must have happened before a deal can enter it.",
    weight: 3,
  },
  {
    id: "pipeline-close-dates",
    area: "pipeline",
    text: "How far can you trust the close dates and next steps on open deals?",
    levels: [
      "Many open deals have a close date in the past.",
      "They are cleaned up before a big meeting.",
      "Deals with a past close date or no next step are reported every week and fixed.",
      "A deal cannot stay open with a past close date, and changes to the date and the amount are tracked.",
    ],
    good: "Every open deal has a close date in the future and a dated next step, and you can see how often and how far a date has been pushed.",
    step: "Count the open deals with a close date in the past or no next step, and send the list to their owners.",
    weight: 2,
  },
  {
    id: "pipeline-forecast-method",
    area: "pipeline",
    text: "How is the forecast built?",
    levels: [
      "It is one number from a leader's judgment.",
      "Reps' numbers are added up in a spreadsheet.",
      "It comes from the CRM by stage or category, with the same method each period.",
      "It uses the same method each period and is compared with what actually closed, so its accuracy is known.",
    ],
    good: "The forecast is built the same way every period from data in the CRM, and you know how far off it was last time.",
    step: "Write down last quarter's forecast as it stood at the start of the quarter next to what actually closed.",
    weight: 3,
  },
  {
    id: "pipeline-loss-reasons",
    area: "pipeline",
    text: "What is recorded when a deal is lost?",
    levels: [
      "No reason is recorded.",
      "The reason is free text.",
      "A reason from a pick list is required.",
      "A reason from a pick list is required, reviewed every quarter, and has led to a change.",
    ],
    good: "Losses are sorted into a short list of reasons that someone reads, and at least one decision has been made because of them.",
    step: "Read the last 30 lost deals and sort them into no more than eight reasons. That is your pick list.",
    weight: 1,
  },
  {
    id: "pipeline-handoff",
    area: "pipeline",
    text: "What happens between a deal being won and the customer being looked after?",
    levels: [
      "The rep sends a message when they remember.",
      "There is a handoff meeting, but nothing is written down.",
      "A handoff record with standard fields is filled in for every won deal.",
      "The handoff record is required to close the deal, and the receiving team confirms it is complete.",
    ],
    good: "The team that takes over never has to ask the customer what they bought or why. What was promised is written down before the deal closes.",
    step: "Ask the team that receives won deals for the five things they most often have to chase, and make those the handoff fields.",
    weight: 2,
  },

  // 4. Reporting and attribution
  {
    id: "reporting-one-source",
    area: "reporting",
    text: "Where do leadership's numbers come from?",
    levels: [
      "Each team keeps its own spreadsheet, and the numbers disagree.",
      "CRM reports exist, but leaders trust exports and spreadsheets more.",
      "A set of agreed reports in one system is what gets used in meetings.",
      "Agreed reports are used in meetings, each metric has a written definition, and each has a named owner.",
    ],
    good: "One set of reports is used in every meeting, each number has one written definition, and nobody brings a competing spreadsheet.",
    step: "List the numbers that came up in your last leadership meeting, and note where each one came from.",
    weight: 3,
  },
  {
    id: "reporting-lead-source",
    area: "reporting",
    text: "How does the lead source get onto a record?",
    levels: [
      "It is often blank or set to other.",
      "Reps fill it in by hand.",
      "It is set automatically from the form or campaign when the record is created.",
      "It is set automatically, cannot be overwritten by hand, and the first source and the latest source are both kept.",
    ],
    good: "Source is captured by the system at the moment a lead is created, from a short fixed list, and it survives conversion to a contact and a deal.",
    step: "Count last quarter's new leads by source, and see what share are blank, other or unknown.",
    weight: 2,
  },
  {
    id: "reporting-attribution",
    area: "reporting",
    text: "How do you decide which channel or campaign gets credit for a deal?",
    levels: [
      "It is argued case by case.",
      "One person applies their own rule in a spreadsheet.",
      "A written rule is applied in the CRM.",
      "A written rule is applied in the CRM, its known limits are stated, and sales and marketing review it together.",
    ],
    good: "One simple, written rule gives credit the same way every time, and both sales and marketing accept its results even when they do not like them.",
    step: "Write your credit rule in two sentences and test it by hand on ten closed deals.",
    weight: 2,
  },
  {
    id: "reporting-funnel",
    area: "reporting",
    text: "Do you know your conversion rate from each step of the funnel to the next?",
    levels: [
      "It is not known.",
      "It is worked out by hand when someone asks.",
      "It is reported on a schedule for the funnel as a whole.",
      "It is reported by source and by segment, with the time spent in each step.",
    ],
    good: "You can see where leads stall and for how long, for each source and segment, without building a spreadsheet first.",
    step: "For last quarter, count leads, first meetings, opportunities and wins, and work out the three rates between them.",
    weight: 2,
  },
  {
    id: "reporting-partner-payouts",
    area: "reporting",
    text: "If you pay partners, affiliates or referrers, how are their payouts worked out?",
    levels: [
      "By hand, from emails and memory.",
      "In a spreadsheet that one person understands.",
      "In a spreadsheet with written rules and a second person checking it.",
      "By a repeatable calculation from one file with written rules, and each partner gets a statement.",
    ],
    good: "Anyone can rerun the payout from the same file and get the same answer, and a partner can see how their number was reached.",
    step: "Write the payout rules on one page, then rerun last month's payouts from them and compare with what was paid.",
    weight: 2,
    tool: "rev-share-payout-calculator",
  },

  // 5. Tools and automation
  {
    id: "tools-inventory",
    area: "tools",
    text: "Is there a list of every sales and marketing tool you pay for?",
    levels: [
      "There is no list.",
      "Finance has the invoices, and that is the list.",
      "There is a list with an owner and a renewal date for each tool.",
      "The list has an owner, a renewal date and the data each tool reads and writes, and it is checked before each renewal.",
    ],
    good: "One list shows every tool, who owns it, when it renews and what data it touches, so a renewal is a decision and not a surprise.",
    step: "List every tool with a login to your CRM or your email, and put a name next to each one.",
    weight: 1,
  },
  {
    id: "tools-sync-failures",
    area: "tools",
    text: "How do you find out that a sync between two systems has broken?",
    levels: [
      "A rep complains that something is missing.",
      "Someone looks at it now and then.",
      "Errors go to a log that someone reads on a schedule.",
      "Errors alert a named owner, and there is a written way to fix and replay what failed.",
    ],
    good: "A failed sync is noticed within a day by someone whose job it is, and records that failed can be sent again.",
    step: "For your most important integration, find where its errors show up and who has looked there in the last month.",
    weight: 3,
  },
  {
    id: "tools-manual-work",
    area: "tools",
    text: "Do you know which manual jobs take the most time, such as copying data between systems?",
    levels: [
      "Nobody has listed them.",
      "People know the worst ones, but nothing is planned.",
      "There is a list with hours for each job, and the worst are being automated.",
      "The list is reviewed every quarter, and each automation has an owner who checks that it still runs.",
    ],
    good: "The repeated manual jobs are listed with the hours they take, the biggest are automated first, and each automation has someone watching it.",
    step: "Ask each team for the three jobs they repeat every week by hand, with a rough number of hours for each.",
    weight: 2,
    tool: "awesome-gtm-engineering",
  },
  {
    id: "tools-change-control",
    area: "tools",
    text: "How are changes made to the CRM, such as new fields, rules and automation?",
    levels: [
      "Anyone with admin rights changes the live system directly.",
      "One admin makes the changes, with no record of what changed.",
      "Changes are requested and logged, and tested before release.",
      "Changes are logged, tested in a sandbox, announced to the people affected, and can be rolled back.",
    ],
    good: "You can say what changed in the CRM last month, who asked for it, and how to undo it.",
    step: "Start a change log today: one line for each change with the date, what changed, who asked and who did it.",
    weight: 3,
  },
  {
    id: "tools-access",
    area: "tools",
    text: "Who has admin rights and API keys to your systems?",
    levels: [
      "Nobody knows.",
      "It is roughly known, and access is removed when someone remembers.",
      "Access is reviewed on a schedule and removed when someone leaves.",
      "Each role has the least access it needs, every key has a named purpose and is rotated, and access is reviewed on a schedule.",
    ],
    good: "Every admin and every key is on a short list with a reason, and both are removed the day they are no longer needed.",
    step: "List every admin user and every API key or connected app in your CRM, and remove the ones nobody can explain.",
    weight: 2,
  },

  // 6. AI and agent readiness
  {
    id: "ai-written-rules",
    area: "ai",
    text: "Is there a written rule for what an AI agent or an automation may read and change?",
    levels: [
      "There is no rule.",
      "There is a verbal understanding.",
      "There is a written list of what an agent may and may not change.",
      "The written rule is enforced by permissions in the system, not only by instructions to the agent, and it is reviewed.",
    ],
    good: "A written rule names the fields an agent may change, the ones it never may, and how much it may touch at once, and the system enforces it.",
    step: "Write one page with three lists: fields an agent may change, fields it must never change, and the most records one run may touch.",
    weight: 3,
    tool: "agent-guardrail-starter",
  },
  {
    id: "ai-undo",
    area: "ai",
    text: "Can a change made by an agent or a bulk automation be undone?",
    levels: [
      "No. A change overwrites the old value.",
      "Only by restoring a backup, which nobody has tested.",
      "Every change is logged with the value before and the value after.",
      "Every change is logged with before and after values, the undo has been tested, and bulk changes are tried as a dry run first.",
    ],
    good: "Any bulk change leaves a record of the old and new value of every field it touched, and you have undone one on purpose to prove it works.",
    step: "Before the next bulk update, export the records it will touch, and practice putting one field back.",
    weight: 3,
    tool: "agent-guardrail-starter",
  },
  {
    id: "ai-data-readiness",
    area: "ai",
    text: "Is your data clean enough to hand to an agent?",
    levels: [
      "Nobody has looked.",
      "There are known problems, such as duplicates and blank fields, that have not been fixed.",
      "The fields an agent would use have been audited, and their fill rates are known.",
      "Those fields are audited and checked on a schedule, and the agent is told which fields not to trust.",
    ],
    good: "You know which fields are reliable enough for an agent to act on, which are not, and a scheduled check tells you when that changes.",
    step: "Name the ten fields an agent would read first, and measure the blank rate and the duplicate rate on an export.",
    weight: 2,
    tool: "dedupe-cli",
  },
  {
    id: "ai-approval",
    area: "ai",
    text: "Does a person approve what an agent does before it reaches a customer or changes a deal?",
    levels: [
      "Agents and automations send messages and change records with no review.",
      "Their work is looked at after the fact, when something seems wrong.",
      "A person approves anything that goes to a customer or changes an amount, a stage or an owner.",
      "Written limits say what runs on its own and what waits for a named approver, and the split is reviewed.",
    ],
    good: "Low risk work runs on its own, anything a customer sees or that moves money waits for a named person, and the line between the two is written down.",
    step: "List what your agents and automations do today, and mark each as runs alone or needs approval.",
    weight: 3,
    tool: "agent-guardrail-starter",
  },
  {
    id: "ai-written-jobs",
    area: "ai",
    text: "Are your repeatable jobs written down as steps that an agent or a new hire could follow?",
    levels: [
      "They live in people's heads.",
      "There are some documents, and they are out of date.",
      "The most common jobs are written as steps, with the inputs and the expected result.",
      "The steps are written, versioned, and tried on sample data before they run on real records.",
    ],
    good: "The jobs you repeat are written as clear steps with a known input and a known result, so a person or an agent does them the same way each time.",
    step: "Pick the job you do most often, such as a weekly pipeline cleanup, and write it as numbered steps with an example.",
    weight: 2,
    tool: "gtm-agent-skills",
  },
];

module.exports = { AREAS, TOOLS, QUESTIONS };
