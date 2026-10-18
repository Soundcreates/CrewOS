# CrewOS interface

CrewOS is a workspace for defining AI employee roles, evaluating them in probation, deploying approved versions, and reviewing their work. The interface puts tasks and evidence before the office visualization.

## Visual system

- Light application surfaces: white `#fff`, canvas `#f6f6f6`, ink `#111`, secondary text `#666`, borders `#dadada`. Dark mode uses near-black page and canvas surfaces, readable gray borders, and a light primary action.
- The appearance control in the workspace header switches between light and dark. CrewOS uses the operating-system preference on first visit and remembers the selected appearance in local storage.
- Instrument Sans is used for interface copy. IBM Plex Mono is used for versions, times, references, and code. Both are hosted locally; their font licenses are included beside the font files.
- Page headings are 28px, body copy 14px, controls and table copy 12–13px. Text wraps instead of forcing horizontal page overflow.
- Primary actions use black fill. Status labels combine text and symbols; failure and review states also differ by border or fill.
- Shared primitives and tokens live in `frontend/src/components/ui.jsx` and `frontend/src/styles.css`. `refresh.css` no longer overrides them.

## Pages

| Area | Views |
| --- | --- |
| Authentication | Sign in, workspace creation, invitation acceptance, email verification |
| Setup | Role, required connections, probation, deployment, optional company context |
| Overview | Reviews, work in progress, recent results, team, activity |
| Employees | Search and status filters; Role, Access, Probation, History |
| Hire / edit role | Role, Responsibilities, Access, Probation and review |
| Tasks | Searchable task list; result document, sources, actions, chronological activity, technical details |
| Probation | Employees, Scenarios, Run history |
| Knowledge | Search, Sources with extracted text preview, Notes |
| People | Directory, Relationships, Messages and delegation requests |
| Meetings | List; Agenda, Private briefs, Discussion, Decisions and actions |
| Office | Map, Team, Sessions with an in-app desktop viewer |
| Integrations | Workspace apps, Browser logins, MCP servers |
| Reports | Usage, Activity, Operations |
| Settings | Workspace, Members, Policies, API access |

Tab selections, task selection, and list filters use hash query parameters. Older task links using `?task=` still open the task. Existing endpoint permissions remain enforced on the server.

## Interaction rules

- Employee editing is a full page flow. Changes create a new role version. Unsaved role changes prompt before leaving and survive background refreshes.
- Deployment readiness comes from the same evidence gate used by the deploy endpoint. Passing evidence for an older role version is shown as historical.
- Tool choices show backend availability and the reason setup is required. Unsupported tools cannot be added through the editor.
- Scenario actions use the tool input schema. Complex inputs, initial state, and events retain an advanced JSON editor. Policy conditions have typed comparison fields and an advanced editor.
- Approvals display the pending request's actual tool and input. The request's exact approval identifier is sent back to the server.
- Form failures keep values in place and show an inline error. Error notifications remain until dismissed. Async action buttons prevent repeat clicks while pending.
- Imports and other background operations announce their progress. Durable attempts and failures remain available under Reports → Operations.
- Browser profiles are described as saved profiles, without claiming that sign-in has been verified.
- The live viewer is read only. Reconnect reopens the existing stream; it does not provision another VM. Closing releases the frame polling and noVNC connection.

## Motion and accessibility

Radix provides dialogs, tabs, tooltips, and menus. Controls have visible keyboard focus, fields have unique labels and help references, and mobile navigation uses a modal sheet. The map has a corresponding Team list and editable layout fields.

Motion is restricted to short feedback and a task-detail fade. The optional setup walkthrough uses scoped GSAP ScrollTrigger on a progress line with native scrolling. Both respect reduced motion and clean up on unmount. The office does not animate idle employees continuously.

Pages, the office scene, markdown rendering, and the walkthrough load separately. The standalone `/live` viewer and noVNC assets are proxied to the backend during Vite development.

## Local review

The production build and source checks are run with:

```sh
npm run build
npm run check:source
```

Desktop and mobile layouts were reviewed using a separate local SQLite workspace without provider credentials. Real Slack OAuth, Jira writes, Solari streams, and hosted model requests require configured services; local layout review does not establish that those external integrations work.
