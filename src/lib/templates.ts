// Starter documents for the template picker. {{date}}, {{title}} and the user's
// custom tags ({{name}}) are filled when the template is used.
import { fillTemplateTags } from './placeholders';

export interface Template {
  id: string;
  name: string;
  blurb: string;
  markdown: string;
}

export const TEMPLATES: Template[] = [
  {
    id: 'meeting',
    name: 'Meeting notes',
    blurb: 'Agenda, notes, decisions and action items',
    markdown: `# Meeting notes

{{date}} · Attendees: 

## Agenda

1. 
2. 
3. 

## Notes

- 

## Decisions

> [!NOTE]
> Write down what was decided and why.

## Action items

- [ ] Owner — task, due date
- [ ] Owner — task, due date
`,
  },
  {
    id: 'journal',
    name: 'Journal entry',
    blurb: 'A daily page: gratitude, highlights, tomorrow',
    markdown: `# {{date}}

How I’m feeling: 

## Three good things

1. 
2. 
3. 

## What happened today

Write freely.

## One thing to do better

## Tomorrow

- [ ] 
- [ ] 
`,
  },
  {
    id: 'blog',
    name: 'Blog post',
    blurb: 'Title, hook, sections and a conclusion',
    markdown: `# Post title

A one or two sentence hook that makes people want to keep reading.

## The problem

Describe what you set out to solve, and why it matters.

## What I tried

Walk through the approach. Add code, images or a diagram where it helps.

## What I learned

- 
- 
- 

## Conclusion

Wrap up in a few lines and say what to do next.

---

*Draft started {{date}}.*
`,
  },
  {
    id: 'weekly',
    name: 'Weekly plan',
    blurb: 'Priorities and a day-by-day checklist',
    markdown: `# Week of {{date}}

## Top three priorities

1. 
2. 
3. 

## Monday

- [ ] 

## Tuesday

- [ ] 

## Wednesday

- [ ] 

## Thursday

- [ ] 

## Friday

- [ ] 

## Review

<details open>
<summary>What went well, what didn’t?</summary>

Fill this in on Friday.

</details>
`,
  },
  {
    id: 'brief',
    name: 'Project brief',
    blurb: 'Goal, scope, timeline and risks',
    markdown: `# Project brief

[TOC]

## Goal

One sentence on what success looks like.

## Scope

**In:** 

**Out:** 

## Timeline

| Milestone | Date | Owner |
| --- | --- | --- |
| Kick-off | {{date}} |  |
|  |  |  |

## Risks

> [!WARNING]
> List what could go wrong, and how you will notice early.

## Open questions

- 
`,
  },
  {
    id: 'decision',
    name: 'Decision record',
    blurb: 'Context, options and the call you made',
    markdown: `# Decision: 

Status: Proposed · {{date}}

## Context

What is the situation, and what forces are at play?

## Options

### Option A

### Option B

## Decision

> [!IMPORTANT]
> State the decision in one sentence.

## Consequences

- 
`,
  },
];

export function fillTemplate(t: Template): string {
  return fillTemplateTags(t.markdown);
}
