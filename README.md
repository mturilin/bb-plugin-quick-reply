# Quick Reply for BB

**Give your agent quick feedback by clicking on which lines you agree and disagree with.**

![Hovering a line of an agent reply shows agree, disagree, tell-me-more and comment buttons](assets/screenshots/line-buttons.png)

Copying quotes into the message box makes reviewing a long reply feel like
work. Replying "looks good" saves typing, but leaves the agent guessing which
details you actually approved.

Quick Reply puts the buttons on the reply. Hover a line, click agree,
disagree or "tell me more", move to the next one. Press **Submit replies**,
click BB's send arrow, or press **Enter** in the composer when you're done.

The agent gets one ordinary message from you, each line you clicked quoted
with your verdict under it in plain words:

```
My replies, line by line:

> Use Postgres for the job queue
Agreed.

> Retry failed jobs 5 times with exponential backoff
Disagreed.

> Add a dead-letter queue
Please explain this in more detail.
```

The agent is never told the plugin exists. Quick Reply adds no skill,
command or tool to agent threads, and the message reads like one you wrote.

## Using it

- **Hover any line** of an agent's reply. Four buttons appear beside it:
  thumbs-up (agree), thumbs-down (disagree), question mark (ask the agent to
  explain that line in more detail) and speech bubble (comment).
- **Click a verdict.** The line gets a green, red or amber edge. A line holds
  one verdict; click another to change it, or the same one again to take it
  back.
- **Comment only when a click isn't enough.** The speech bubble opens a box;
  Enter saves, Shift+Enter starts a new line, Esc cancels. Click a comment
  shown under a line to edit it. A comment can go
  with any verdict ("Disagreed: 3 retries is enough") or stand alone.
- **Attach files to a comment.** Paste a screenshot, drop files on the box, or
  use the paperclip. Files upload right away and show under the text, with a
  thumbnail for images. A comment can be files alone. The files go out as
  ordinary message attachments and are named below their quote.
- **Send.** The bar counts the marks, and its **↑ / ↓** buttons jump between
  them. **Submit replies**, the desktop send arrow, and **Enter** in the composer
  send the marks in conversation order, followed by your general note below a
  horizontal rule. BB applies its usual send or queue behavior. With an empty
  composer, the send arrow, **Submit replies**, and **Enter** all send the saved replies. **Clear** drops all marks in the thread.

![A reviewed reply: one line marked agreed in green, one disagreed in red, a comment under another, and the Submit replies bar above the message box](assets/screenshots/marked-reply.png)

What counts as a line: each paragraph, list item, table row (not the header)
and code block. Headings and horizontal rules get no controls. A list item
with a nested list is one line for its own text; the nested items are lines
of their own.

Marks are saved in this BB window's local storage per thread, so switching
threads, scrolling and reloading BB keep them. Marks untouched for 30 days
are dropped.

## How it works

| File | Role |
| --- | --- |
| `content.ts` | Content script. Finds agent replies on the page, tags each line with `data-lr-*` attributes, and draws the floating toolbar and comment box. |
| `lib/lines.ts` | Splits a rendered reply into lines. |
| `lib/marks.ts` | The marks store, shared by the content script and the bar, kept in localStorage. |
| `lib/format.ts` | Builds the message sent to the agent. |
| `lib/send.ts` | Routes the main send controls to the combined draft and submits it through the BB SDK. |
| `lib/attachments.ts` | Uploads files on comments through the BB SDK and reads them back for thumbnails. |
| `lib/icons.ts` | The plugin's icons, from [Tabler Icons](https://tabler.io/icons) (MIT). |
| `app.tsx` | Registers the content script and the bar above the message box (a composer banner), which sends through BB's composer API. |
| `app.css` | Styles, built from BB's theme variables. |
| `server.ts` | Empty backend, required by BB. |

### Depends on BB's page layout

BB has no plugin slot inside ordinary replies, so the content script reads
the chat page directly. It relies on three things observed on bb 0.46:

- each timeline row has `data-timeline-row-id`, and agent messages contain
  `:assistant:` in it, after the thread id and a `:`;
- a reply's Markdown is inside `[data-markdown-preview]`;
- the chat scroll area is `[data-page-scroll-viewport]`.

The desktop send shortcut also uses BB's composer markup, including the send
button and editor attributes. The **Submit replies** button submits through
the BB composer API and remains available if those attributes change.

## Install

From BB's plugin store: search for **Quick Reply**. Or from a terminal:

```
bb plugin install git:https://github.com/mturilin/bb-plugin-quick-reply.git
```

Requires BB 0.46 or later. Nothing else to install, no account, no external
service: marks stay in your BB window until you send them, and the only thing
that leaves is the message you send to your own agent. Files on comments are
stored by your BB, in the project's attachments. BB's plugin API cannot delete
them, so a file removed before sending stays there unused.

## Development

```
npm install
npm test            # unit tests (node --test, happy-dom)
npm run typecheck
bb plugin build
bb plugin install . # once; afterwards: bb plugin reload quick-reply
```

## License

GPL-3.0. The toolbar icons are from [Tabler Icons](https://tabler.io/icons),
MIT License.
